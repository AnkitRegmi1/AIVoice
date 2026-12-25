import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { cancelAppointment, getAppointmentsBetween, getAppointmentsFromCall, getUnsyncedAppointments, getUpcomingAppointments } from "@/features/calendar/appointments";
import { deleteGoogleTokens, getCalendarConnection, saveGoogleTokens } from "@/features/calendar/google-connection";
import { setHandled } from "@/features/calls/queries";
import { getNeedsALook } from "@/features/home/needs-a-look";
import { getBusinessIdentity, getBusinessInfo } from "@/features/settings/queries";
import { query } from "@/lib/database";
import { needsDatabase, setUpTestDatabase } from "../support/database.ts";

setUpTestDatabase();

/** `at` is a Postgres interval from now. */
async function book(name: string, at: string, { minutes = 45, phone = "+15550100001" as string | null, sid = null as string | null } = {}): Promise<number> {
  const [{ id }] = await query<{ id: number }>(
    `INSERT INTO appointments (tenant_id, caller_name, caller_phone, call_sid, scheduled_at, minutes, service_id, staff_id)
     VALUES (1, $1, $2, $3, NOW() + $4::interval, $5, 1, 1) RETURNING id`,
    [name, phone, sid, at, minutes]
  );
  return id;
}
const names = (rows: { caller_name: string }[]) => rows.map(({ caller_name: name }) => name);

beforeEach(async () => {
  if (needsDatabase.skip) return;
  await query("TRUNCATE appointments, calls CASCADE");
  await query("DELETE FROM staff WHERE id <> 1");
  await query("DELETE FROM tenant_google_tokens");
  await query("UPDATE tenants SET twilio_phone = '+15559990000' WHERE id = 1");
  await query("UPDATE business_info SET time_zone = 'America/Chicago', alert_phone = '+15550109999', text_customers = TRUE WHERE tenant_id = 1");
});

test("upcoming includes the one under way, by its real length, and skips cancelled ones", needsDatabase, async () => {
  await book("Long, under way", "-60 minutes", { minutes: 90 });
  await book("Over", "-3 hours");
  await book("Later", "2 days");
  assert.equal(await cancelAppointment(1, await book("Cancelled", "1 day")), true);
  assert.deepEqual(names(await getUpcomingAppointments(1, 6)), ["Long, under way", "Later"]);
  assert.deepEqual(names(await getUpcomingAppointments(1, 1)), ["Long, under way"]);
  const day = 86_400_000;
  assert.deepEqual(names(await getAppointmentsBetween(1, new Date(Date.now()), new Date(Date.now() + 1.5 * day))), ["Cancelled"], "the calendar still shows cancelled ones");
});

test("cancelling works once, only for your own business, and tells Google and the customer", needsDatabase, async () => {
  const id = await book("Maya", "1 day");
  await query("UPDATE appointments SET sync_state = 'synced'");
  assert.equal(await cancelAppointment(27, id), false);
  assert.equal(await cancelAppointment(1, id), true);
  assert.equal(await cancelAppointment(1, id), false);
  const [row] = await query("SELECT status, sync_state FROM appointments WHERE id = $1", [id]);
  assert.deepEqual({ ...row }, { status: "cancelled", sync_state: "pending" });
  assert.deepEqual((await query<{ kind: string }>("SELECT kind FROM text_messages ORDER BY id")).map(({ kind }) => kind), ["booked", "cancelled"]);
});

test("an appointment shows its call, service, person and latest text", needsDatabase, async () => {
  const [{ id: callId }] = await query<{ id: number }>("INSERT INTO calls (tenant_id, call_sid) VALUES (1, 'CA1') RETURNING id");
  await book("Maya", "1 day", { sid: "CA1" });
  await book("Withheld", "2 days", { phone: null });
  const [alone] = await getAppointmentsFromCall(1, callId);
  assert.deepEqual([alone.service_name, alone.minutes, alone.staff_name, alone.text_state, alone.can_text], ["Appointment", 45, null, "pending", true]);

  await query("INSERT INTO staff (tenant_id, name) VALUES (1, 'Ben')");
  await query("UPDATE text_messages SET state = 'failed', error = 'landline'");
  const [maya, withheld] = await getUpcomingAppointments(1, 6);
  assert.deepEqual([maya.call_id, maya.staff_name, maya.text_state, maya.text_error], [callId, "Staff", "failed", "landline"]);
  assert.deepEqual([withheld.call_id, withheld.text_state, withheld.can_text], [null, null, false]);
});

test("connecting Google again queues the bookings it missed", needsDatabase, async () => {
  await book("Missed", "1 day");
  await query("UPDATE appointments SET sync_state = 'failed'");
  assert.deepEqual(names(await getUnsyncedAppointments(1)), ["Missed"]);
  await saveGoogleTokens(1, "first");
  await saveGoogleTokens(1, "second");
  assert.equal((await getCalendarConnection(1))?.refresh_token, "second");
  assert.deepEqual(await getUnsyncedAppointments(1), []);
  await deleteGoogleTokens(1);
  assert.equal(await getCalendarConnection(1), null);
});

test("the dashboard shows requests until they are dealt with, and problems for a week", needsDatabase, async () => {
  const look = async () => {
    const [info, identity] = await Promise.all([getBusinessInfo(1), getBusinessIdentity(1)]);
    const { items } = await getNeedsALook(1, { info, identity, today: "2026-12-25", timeZone: "America/Chicago", isAdmin: true });
    return items;
  };
  assert.deepEqual(await look(), [], "nothing to do");

  const [{ id }] = await query<{ id: number }>(
    `INSERT INTO calls (tenant_id, caller_name, staff_request, callback_phone, end_reason, outcome, created_at)
     VALUES (1, 'Ian Cole', 'Wants a refund', '+15550107788', 'completed', 'no_action', NOW() - INTERVAL '30 days') RETURNING id`);
  await query(
    `INSERT INTO calls (tenant_id, caller_name, end_reason, outcome, created_at)
     VALUES (1, 'Recent', 'model_failed', 'no_action', NOW() - INTERVAL '1 day'), (1, 'Old', 'model_failed', 'no_action', NOW() - INTERVAL '8 days')`);
  const items = await look();
  assert.deepEqual(items.map(({ title }) => title), ["Ian Cole asked for a person", "The call with Recent went wrong"]);
  assert.match(items[0].detail, /Call \(555\) 010-7788\. Wants a refund$/);
  await setHandled(1, id, "owner@clinic.test");
  assert.deepEqual((await look()).map(({ title }) => title), ["The call with Recent went wrong"]);
});

test("the dashboard points out missing setup, and texts when none get through or the owner's alert failed", needsDatabase, async () => {
  await query("UPDATE tenants SET twilio_phone = NULL WHERE id = 1");
  await query("UPDATE business_info SET alert_phone = NULL, time_zone = 'UTC' WHERE tenant_id = 1");
  await book("Landline", "1 day");
  await query("UPDATE text_messages SET state = 'failed', error = 'Register this number'");
  const keys = async () => {
    const [info, identity] = await Promise.all([getBusinessInfo(1), getBusinessIdentity(1)]);
    return (await getNeedsALook(1, { info, identity, today: "2026-12-25", timeZone: "UTC", isAdmin: false })).items.map(({ key }) => key);
  };
  assert.deepEqual(await keys(), ["phone", "zone", "alerts", "texts"]);
  await book("Mobile", "2 days");
  await query("UPDATE text_messages SET state = 'delivered' WHERE state = 'pending'");
  assert.deepEqual(await keys(), ["phone", "zone", "alerts"], "one landline is not a broken setup");

  const alert = (state: string) => query(
    `WITH call AS (INSERT INTO calls (tenant_id, outcome) VALUES (1, 'booked') RETURNING id)
     INSERT INTO text_messages (tenant_id, call_id, kind, to_phone, state) SELECT 1, id, 'staff_request', '+15550109999', $1 FROM call`, [state]);
  await alert("failed");
  assert.deepEqual(await keys(), ["phone", "zone", "alerts", "texts"], "a missed alert matters even when customers get theirs");
  await alert("delivered");
  assert.deepEqual(await keys(), ["phone", "zone", "alerts"], "the next one arrived");
});
