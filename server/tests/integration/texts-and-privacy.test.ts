import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createAppointmentStore } from "../../src/data/appointments.ts";
import { createBusinessStore } from "../../src/data/businesses.ts";
import { createCallStore } from "../../src/data/calls.ts";
import { createDatabase, type Database } from "../../src/data/database.ts";
import { createTextStore } from "../../src/data/texts.ts";
import { RepeatedBookingError, SlotTakenError } from "../../src/domain/booking-service.ts";
import { DEFAULT_BOOKING } from "../support/business.ts";
import { createTestDatabase, needsDatabase, type TestDatabase } from "../support/database.ts";
import { must } from "../support/helpers.ts";

const PHONE = "+15550100001";
const mine = { tenantId: 1, callSid: "CA1", callerPhone: PHONE, now: new Date("2030-01-01T00:00Z") };

let database: TestDatabase | undefined;
let db: Database;
let appointments: ReturnType<typeof createAppointmentStore>;
let calls: ReturnType<typeof createCallStore>;
let texts: ReturnType<typeof createTextStore>;

before(async () => {
  if (needsDatabase.skip) return;
  database = await createTestDatabase();
  db = createDatabase({ url: database.url });
  [appointments, calls, texts] = [createAppointmentStore(db), createCallStore(db), createTextStore(db)];
  await db.query("INSERT INTO staff (tenant_id, name) VALUES (1, 'Ben')"); // Becomes number 2.
});
beforeEach(async () => {
  await db?.query("TRUNCATE appointments, calls CASCADE");
  await db?.query("UPDATE business_info SET text_customers = TRUE, alert_phone = NULL, transcript_days = 90 WHERE tenant_id = 1");
});
after(async () => {
  await db?.close();
  await database?.drop();
});

const book = (hour: number, changes: Partial<Parameters<typeof appointments.create>[0]> = {}) => appointments.create({
  ...DEFAULT_BOOKING, tenantId: 1, callerName: "Dana", callSid: "CA1", callerPhone: PHONE, scheduledAt: new Date(Date.UTC(2030, 0, 3, hour)), ...changes,
});
const queued = async () => (await db.query("SELECT kind, to_phone, state, error FROM text_messages ORDER BY id")).rows;
const kinds = async () => (await queued()).map(({ kind }) => kind);
const claim = () => texts.claimForSending({ limit: 10, leaseMs: 60_000 });

test("overlaps are refused per person, using the real length of each booking", needsDatabase, async () => {
  await book(15, { minutes: 90 });
  await assert.rejects(book(16, { callerName: "Lee" }), SlotTakenError, "the first still has half an hour to go");
  await book(16, { callerName: "Lee", staffId: 2 });
  await assert.rejects(book(16, { callerName: "LEE", staffId: 1, scheduledAt: new Date("2030-01-03T16:00Z") }), (err) => err instanceof SlotTakenError || err instanceof RepeatedBookingError);
  await assert.rejects(book(15, { staffId: 2, minutes: 30, callerName: "dana" }), RepeatedBookingError, "same call, name and time");
  const busy = await appointments.busyIntervals(1, new Date("2030-01-03T16:20Z"), new Date("2030-01-03T16:40Z"));
  assert.deepEqual(busy.map(({ staffId, end }) => [staffId, end.toISOString().slice(11, 16)]), [[1, "16:30"], [2, "16:45"]]);
});

test("an appointment cannot use another business's staff or services", needsDatabase, async () => {
  await db.query("INSERT INTO tenants (name) VALUES ('Other')");
  const { rows: [other] } = await db.query("SELECT id FROM staff WHERE tenant_id <> 1 LIMIT 1");
  await assert.rejects(book(15, { staffId: other.id }), /foreign key/);
});

test("a new business can be booked at once, and removed staff disappear", needsDatabase, async () => {
  const { rows: [{ id }] } = await db.query("INSERT INTO tenants (name) VALUES ('Brand New') RETURNING id");
  const business = await createBusinessStore(db).load(id);
  assert.deepEqual([business.services.map(({ minutes }) => minutes), business.staff.length, business.transcriptDays], [[45], 1, 90]);
  await db.query("UPDATE staff SET active = FALSE WHERE name = 'Ben'");
  assert.deepEqual((await createBusinessStore(db).load(1)).staff.map(({ name }) => name), ["Staff"]);
  await db.query("UPDATE staff SET active = TRUE WHERE name = 'Ben'");
});

test("booking, moving and cancelling each queue one text", needsDatabase, async () => {
  const { id } = await book(15);
  await appointments.rescheduleForCaller({ ...mine, appointmentId: id, scheduledAt: new Date("2030-01-03T17:00Z"), staffId: 1 });
  await db.query("UPDATE appointments SET sync_state = 'synced', caller_name = 'Dana R'");
  await db.query("UPDATE appointments SET status = 'cancelled' WHERE id = $1", [id]); // as the dashboard does
  assert.deepEqual(await kinds(), ["booked", "moved", "cancelled"]);

  const claimed = await claim();
  assert.deepEqual(claimed.map(({ superseded }) => superseded), [true, true, false], "only the latest is worth sending");
  assert.deepEqual(must(claimed[2]).scheduledAt, new Date("2030-01-03T17:00Z"));
  assert.equal((await claim()).length, 0, "nobody else can claim them meanwhile");
});

test("nobody is texted who should not be", needsDatabase, async () => {
  await book(15, { callerPhone: null });
  const past = await book(16, { scheduledAt: new Date("2020-01-03T16:00Z") });
  await db.query("UPDATE appointments SET status = 'cancelled' WHERE id = $1", [past.id]);
  await db.query("UPDATE business_info SET text_customers = FALSE WHERE tenant_id = 1");
  await book(18);
  assert.deepEqual(await kinds(), []);
});

test("a text's fate is recorded, whichever report comes first", needsDatabase, async () => {
  await book(15);
  await book(17);
  const [first, second] = (await claim()).map(({ id }) => id);
  await texts.recordResult(must(first), { state: "sent" });
  await texts.recordDelivery(must(first), { state: "failed", error: "landline" });
  await texts.recordDelivery(must(second), { state: "delivered" });
  await texts.recordResult(must(second), { state: "sent" }); // Twilio's report overtook its own answer.
  assert.deepEqual((await queued()).map(({ state, error }) => [state, error]), [["failed", "landline"], ["delivered", null]]);
});

test("a request for a person is saved on the call and alerts staff if they gave a number", needsDatabase, async () => {
  const request = { tenantId: 1, callSid: "CA1", callerPhone: PHONE, callerName: "Ian", request: "Wants a refund.", callbackPhone: PHONE };
  await calls.start(request);
  await calls.saveRequest(request);
  assert.deepEqual(await kinds(), [], "no alert number yet");

  await db.query("UPDATE business_info SET alert_phone = '+15550109999' WHERE tenant_id = 1");
  await db.query("UPDATE calls SET handled_at = NOW(), handled_by = 'owner@clinic.test'");
  await calls.saveRequest({ ...request, callerName: null, request: "Wants a refund today." });
  await calls.saveSummary({ tenantId: 1, callSid: "CA1", callerName: "Unknown", summary: "Refund." });
  const { rows: [call] } = await db.query("SELECT caller_name, staff_request, handled_at, handled_by FROM calls");
  assert.deepEqual(call, { caller_name: "Ian", staff_request: "Wants a refund today.", handled_at: null, handled_by: null }, "a new request reopens the call");
  const [alert] = await claim();
  assert.deepEqual([alert?.kind, alert?.toPhone, alert?.callbackPhone, alert?.request], ["staff_request", "+15550109999", PHONE, "Wants a refund today."]);
});

test("old transcripts are deleted, and everything else is kept", needsDatabase, async () => {
  const events = [
    { atMs: 1, type: "caller_said", data: { text: "my secret" } },
    { atMs: 2, type: "tool_call", data: { name: "book_appointment", status: "booked", durationMs: 5, args: { full_name: "my secret" }, output: { name: "my secret" } } },
    { atMs: 3, type: "call_ended", data: { reason: "completed" } },
  ];
  for (const callSid of ["OLD", "NEW"]) {
    await calls.saveSummary({ tenantId: 1, callSid, callerName: "Dana", summary: "Booked." });
    await calls.finish({ tenantId: 1, callSid, endReason: "completed", outcome: "booked", durationMs: 9, transcript: "Caller: my secret", events });
  }
  await db.query("UPDATE calls SET created_at = NOW() - INTERVAL '91 days' WHERE call_sid = 'OLD'");
  await db.query("UPDATE business_info SET transcript_days = NULL WHERE tenant_id = 1");
  assert.equal(await calls.deleteOldTranscripts({ limit: 10 }), 0, "kept forever if the business says so");

  await db.query("UPDATE business_info SET transcript_days = 90 WHERE tenant_id = 1");
  assert.equal(await calls.deleteOldTranscripts({ limit: 10 }), 1);
  assert.equal(await calls.deleteOldTranscripts({ limit: 10 }), 0, "once is enough");
  const read = async (callSid: string) => (await db.query(
    `SELECT c.transcript, c.summary, c.outcome, c.transcript_deleted_at IS NOT NULL AS deleted,
            (SELECT json_agg(e.type ORDER BY e.seq) FROM call_events e WHERE e.call_id = c.id) AS types,
            (SELECT json_agg(e.data)::text FROM call_events e WHERE e.call_id = c.id) AS data
     FROM calls c WHERE call_sid = $1`, [callSid])).rows[0];
  const old = await read("OLD");
  assert.deepEqual([old.transcript, old.summary, old.outcome, old.deleted, old.types], [null, "Booked.", "booked", true, ["tool_call", "call_ended"]]);
  assert.doesNotMatch(old.data, /secret/);
  assert.match((await read("NEW")).data, /secret/);
});
