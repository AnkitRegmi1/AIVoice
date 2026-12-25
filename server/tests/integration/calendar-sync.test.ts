import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createAppointmentStore } from "../../src/data/appointments.ts";
import type { GoogleCredentials } from "../../src/data/businesses.ts";
import { createDatabase, type Database } from "../../src/data/database.ts";
import { createGoogleCalendar, type CalendarClient } from "../../src/integrations/google-calendar.ts";
import { createCalendarSyncWorker } from "../../src/workers/calendar-sync.ts";
import { DEFAULT_BOOKING } from "../support/business.ts";
import { createTestDatabase, needsDatabase, type TestDatabase } from "../support/database.ts";
import { must } from "../support/helpers.ts";

function failWith(status: number): never { throw Object.assign(new Error(`HTTP ${status}`), { response: { status } });
}

type GoogleEvent = Parameters<CalendarClient["events"]["insert"]>[0]["requestBody"];

/** Google Calendar's event API, in memory. */
class FakeGoogle {
  events = new Map<string, GoogleEvent>();
  requests: string[] = [];
  beforeRequest: (name: string) => Promise<unknown> = async () => {};
  client: CalendarClient = { events: {
    list: async () => ({ data: {} }),
    insert: (p) => this.#handle("insert", () => { const id = must(p.requestBody.id); if (this.events.has(id)) failWith(409); this.events.set(id, p.requestBody); }),
    update: (p) => this.#handle("update", () => { if (!this.events.has(p.eventId)) failWith(404); this.events.set(p.eventId, p.requestBody); }),
    delete: (p) => this.#handle("delete", () => { if (!this.events.delete(p.eventId)) failWith(404); }),
  } };
  startOf(id: string) { return this.events.get(id)?.start?.dateTime; }
  async #handle(name: string, action: () => void) {
    this.requests.push(name);
    await this.beforeRequest(name);
    action();
    return { data: {} };
  }
}

let database: TestDatabase | undefined;
let db: Database;
let appointments: ReturnType<typeof createAppointmentStore>;
let google: FakeGoogle;
let credentials: GoogleCredentials | null;
const errors: { giveUp?: boolean }[] = [];
const log = { error: (details: { giveUp?: boolean }) => { errors.push(details); } };
const worker = () => createCalendarSyncWorker({
  appointments, log,
  calendar: createGoogleCalendar({ clientId: "id", clientSecret: "secret", timeoutMs: 1000 }, {
    loadCredentials: async () => credentials, makeClient: () => google.client,
  }),
});
const book = (hour = 15) => appointments.create({ tenantId: 1, callerName: "Dana", callSid: "CA1", scheduledAt: new Date(Date.UTC(2030, 0, 3, hour)), ...DEFAULT_BOOKING });
const row = async (id: number) => (await db.query("SELECT * FROM appointments WHERE id = $1", [id])).rows[0];
const mine = { tenantId: 1, callSid: "CA1", now: new Date("2030-01-01T00:00Z") };

before(async () => {
  if (needsDatabase.skip) return;
  database = await createTestDatabase();
  db = createDatabase({ url: database.url });
  appointments = createAppointmentStore(db);
});
beforeEach(async () => {
  google = new FakeGoogle();
  credentials = { refreshToken: "r", calendarId: "primary" };
  errors.length = 0;
  await db?.query("TRUNCATE appointments CASCADE");
});
after(async () => {
  await db?.close();
  await database?.drop();
});

test("a booking reaches Google, follows changes, and disappears when cancelled", needsDatabase, async () => {
  const { id, calendarEventId } = await book();
  await worker().runOnce();
  assert.equal((await row(id)).sync_state, "synced");
  assert.equal(google.startOf(calendarEventId), "2030-01-03T15:00:00.000Z");

  await appointments.rescheduleForCaller({ ...mine, appointmentId: id, scheduledAt: new Date("2030-01-03T18:00Z"), staffId: 1 });
  await worker().runOnce();
  assert.equal(google.startOf(calendarEventId), "2030-01-03T18:00:00.000Z");
  assert.equal(google.events.size, 1, "moved, not duplicated");

  await appointments.cancelForCaller({ ...mine, appointmentId: id });
  await worker().runOnce();
  assert.equal(google.events.size, 0);
  assert.equal((await row(id)).sync_state, "synced");
});

test("a Google outage is retried later instead of losing the booking", needsDatabase, async () => {
  const { id } = await book();
  google.beforeRequest = async () => failWith(503);
  await worker().runOnce();
  const failed = await row(id);
  assert.deepEqual([failed.sync_state, failed.sync_attempts, failed.sync_error], ["pending", 1, "HTTP 503"]);
  assert.ok(failed.sync_after > new Date(), "waits before retrying");

  google.beforeRequest = async () => {};
  await worker().runOnce();
  assert.equal(google.events.size, 0, "not due yet");
  await db.query("UPDATE appointments SET sync_after = NOW()");
  await worker().runOnce();
  assert.equal((await row(id)).sync_state, "synced");
});

test("it gives up after repeated failures and leaves a visible error", needsDatabase, async () => {
  const { id } = await book();
  await db.query("UPDATE appointments SET sync_attempts = 7");
  google.beforeRequest = async () => failWith(403);
  await worker().runOnce();
  assert.equal((await row(id)).sync_state, "failed");
  assert.equal(errors[0]?.giveUp, true);
});

test("a crash after Google accepted the event does not create a second one", needsDatabase, async () => {
  const { id } = await book();
  await worker().runOnce();
  await db.query("UPDATE appointments SET sync_state = 'pending', sync_after = NOW()"); // as if the result was never recorded
  await worker().runOnce();
  assert.equal(google.events.size, 1);
  assert.deepEqual(google.requests, ["insert", "insert", "update"]);
  assert.equal((await row(id)).sync_state, "synced");
});

test("cancelling while the booking is being sent still removes it from Google", needsDatabase, async () => {
  const { id } = await book();
  google.beforeRequest = async (name) => {
    if (name === "insert") await appointments.cancelForCaller({ ...mine, appointmentId: id });
  };
  await worker().runOnce();
  assert.equal(google.events.size, 1, "the first sync did not know");
  assert.equal((await row(id)).sync_state, "pending", "so it is queued again");
  await worker().runOnce();
  assert.equal(google.events.size, 0);
});

test("several servers share the queue without repeating work", needsDatabase, async () => {
  await Promise.all(Array.from({ length: 20 }, (_, i) => book(i)));
  await Promise.all([worker().runOnce(), worker().runOnce(), worker().runOnce()]);
  assert.equal(google.requests.length, 20);
  assert.equal(google.events.size, 20);
});

test("without a connected calendar, bookings are marked rather than retried forever", needsDatabase, async () => {
  credentials = null;
  const { id } = await book();
  await worker().runOnce();
  assert.equal((await row(id)).sync_state, "not_connected");
});
