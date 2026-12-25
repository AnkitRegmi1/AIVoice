import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { createAppointmentStore } from "../../src/data/appointments.ts";
import { createBusinessStore } from "../../src/data/businesses.ts";
import { createDatabase } from "../../src/data/database.ts";
import { migrate } from "../../src/data/migrate.ts";
import { SlotTakenError } from "../../src/domain/booking-service.ts";
import { DEFAULT_BOOKING } from "../support/business.ts";
import { createTestDatabase, needsDatabase } from "../support/database.ts";
import { must } from "../support/helpers.ts";

async function openDatabase(t: TestContext, options?: { migrated?: boolean }) {
  const database = await createTestDatabase(options);
  const db = createDatabase({ url: database.url });
  t.after(async () => { await db.close(); await database.drop(); });
  return { db, url: database.url };
}

test("a database from before migration tracking upgrades without losing rows", needsDatabase, async (t) => {
  const { db, url } = await openDatabase(t, { migrated: false });
  const directory = new URL("../../migrations/", import.meta.url);
  for (const name of (await readdir(directory)).sort().filter((file) => file < "008")) {
    await db.query(await readFile(new URL(name, directory), "utf8"));
  }
  await db.query("INSERT INTO appointments (tenant_id, caller_name, scheduled_at) VALUES (1, 'Old', '2030-01-03T15:00Z')");
  await db.query("INSERT INTO calls (tenant_id, call_sid, summary) VALUES (1, 'CA1', 'first'), (1, 'CA1', 'second'), (1, NULL, 'none')");

  const applied = await migrate({ url });
  assert.ok(applied.includes("009_appointment_lifecycle.sql"));
  assert.deepEqual(await migrate({ url }), [], "running again does nothing");

  const { rows: calls } = await db.query("SELECT call_sid, summary, status FROM calls ORDER BY id");
  assert.equal(calls.length, 3);
  assert.deepEqual([calls[0].call_sid, calls[1].call_sid, calls[2].call_sid], ["CA1:duplicate:1", "CA1", null]);
  const { rows: [old] } = await db.query("SELECT status, sync_state, minutes, service_id, staff_id FROM appointments");
  assert.deepEqual(old, { status: "booked", sync_state: "synced", minutes: 45, service_id: 1, staff_id: 1 }, "old bookings are not re-sent to Google");
  assert.equal((await db.query("SELECT 1 FROM text_messages")).rowCount, 0, "nobody is texted about an old booking");
  const { rows: [info] } = await db.query("SELECT transcript_days FROM business_info WHERE tenant_id = 1");
  assert.equal(info.transcript_days, null, "a business with calls keeps its transcripts until it chooses");
  const { rows: [tenant] } = await db.query("INSERT INTO tenants (name) VALUES ('Second') RETURNING id");
  assert.equal(tenant.id, 2, "the seeded tenant does not break the ID sequence");
});

test("two deploys migrating at once do not collide", needsDatabase, async (t) => {
  const { url } = await openDatabase(t, { migrated: false });
  const [a, b] = await Promise.all([migrate({ url }), migrate({ url })]);
  assert.equal(Math.min(a.length, b.length), 0);
  assert.ok(Math.max(a.length, b.length) >= 12);
});

test("Postgres refuses overlaps per business, but allows back-to-back and cancelled slots", needsDatabase, async (t) => {
  const { db } = await openDatabase(t);
  const store = createAppointmentStore(db);
  await db.query("INSERT INTO tenants (id, name) VALUES (27, 'Other')");
  const { rows: [other] } = await db.query("SELECT s.id AS service, p.id AS staff FROM services s JOIN staff p USING (tenant_id) WHERE tenant_id = 27");
  const book = (time: string, tenantId = 1) => store.create({
    tenantId, callerName: "T", callSid: "CA1", scheduledAt: new Date(`2030-01-03T${time}Z`), ...DEFAULT_BOOKING,
    ...(tenantId === 27 && { serviceId: other.service, staffId: other.staff }),
  });

  const race = await Promise.allSettled([book("20:00"), book("20:15"), book("19:30")]);
  const lost = race.filter((result) => result.status === "rejected");
  assert.ok(lost.length >= 1 && lost.every(({ reason }) => reason instanceof SlotTakenError));
  await db.query("TRUNCATE appointments CASCADE");

  const first = await book("20:00");
  await book("20:45");
  await book("20:00", 27);
  await assert.rejects(book("20:44"), SlotTakenError);
  await store.cancelForCaller({ tenantId: 1, appointmentId: first.id, callSid: "CA1", now: new Date(0) });
  await book("20:00");
  assert.equal((await store.busyIntervals(1, new Date("2030-01-03T20:30Z"), new Date("2030-01-03T20:31Z"))).length, 1);
});

test("a booking that races the calendar sync is told the slot is taken, not that something broke", needsDatabase, async (t) => {
  const { db, url } = await openDatabase(t);
  const store = createAppointmentStore(db);
  const slot = { tenantId: 1, scheduledAt: new Date("2030-01-03T20:00Z"), ...DEFAULT_BOOKING };
  await store.create({ ...slot, callerName: "First", callSid: "CA1" });

  const sync = new pg.Client({ connectionString: url });
  await sync.connect();
  sync.on("error", () => {}); // If the test fails, its database is dropped with this still open.
  const claim = () => sync.query("UPDATE appointments SET sync_after = sync_after + INTERVAL '1 minute'");
  await sync.query("BEGIN");
  await claim();
  const second = assert.rejects(store.create({ ...slot, callerName: "Second", callSid: "CA2" }), SlotTakenError);
  const waiting = "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
  while (!(await db.query(waiting)).rows.length) await sleep(5);
  // Rewriting the row makes Postgres check it against the waiting booking, which used to be a deadlock.
  await claim();
  await sync.query("COMMIT");
  await second;
  await sync.end();
});

test("a business loads with or without a profile; unknown tenants are errors", needsDatabase, async (t) => {
  const { db } = await openDatabase(t);
  const { load } = createBusinessStore(db);
  await db.query("INSERT INTO tenants (id, name) VALUES (27, 'Bare Tenant')");
  assert.deepEqual((({ name, timeZone, weeklyHours, servicesText }) => ({ name, timeZone, weeklyHours, servicesText }))(await load(27)),
    { name: "Bare Tenant", timeZone: "UTC", weeklyHours: null, servicesText: null });
  assert.deepEqual(must((await load(1)).weeklyHours).saturday, [["10:00", "16:00"]], "seeded hours were made machine-readable");
  await assert.rejects(load(999), /Unknown tenant/);
});

test("other database roles, such as Supabase's anon key, can read nothing", needsDatabase, async (t) => {
  const { db, url } = await openDatabase(t);
  await db.query("DO $$ BEGIN CREATE ROLE aivoice_test_anon LOGIN PASSWORD 'x'; EXCEPTION WHEN duplicate_object THEN NULL; END $$");
  await db.query("GRANT SELECT ON ALL TABLES IN SCHEMA public TO aivoice_test_anon"); // what Supabase does by default
  await db.query("INSERT INTO tenant_google_tokens (tenant_id, refresh_token) VALUES (1, 'secret')");
  const anonUrl = new URL(url);
  Object.assign(anonUrl, { username: "aivoice_test_anon", password: "x" });
  const anon = new pg.Client({ connectionString: anonUrl.toString() });
  await anon.connect();
  const { rows: leaked } = await anon.query("SELECT * FROM tenant_google_tokens").finally(() => anon.end());
  assert.deepEqual(leaked, []);
  // Also catches a table added later without protection.
  const { rows: open } = await db.query(
    "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity");
  assert.deepEqual(open, []);
  assert.ok((await db.query("SELECT * FROM tenants")).rows.length > 0);
});
