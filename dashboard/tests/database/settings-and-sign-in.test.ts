import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createTenant, getTenants } from "@/features/businesses/queries";
import { deleteDocument, getDocuments, saveDocument } from "@/features/documents/queries";
import { parseBookingOptions, type BookingOptions } from "@/features/settings/booking-options";
import { EMPTY_BUSINESS, getBookingOptions, getBusinessIdentity, getBusinessInfo, saveSettings, SettingsError } from "@/features/settings/queries";
import { clientAddress, LIMITS, startAttempt } from "@/lib/auth/sign-in-limit";
import { query } from "@/lib/database";
import { needsDatabase, setUpTestDatabase } from "../support/database.ts";

setUpTestDatabase();

beforeEach(async () => {
  if (needsDatabase.skip) return;
  await query("TRUNCATE appointments, sign_in_attempts CASCADE");
});

const HOURS = { monday: [["09:00", "17:00"]], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] } as NonNullable<typeof EMPTY_BUSINESS.weekly_hours>;

test("everything on the settings form survives being saved and read back", needsDatabase, async () => {
  const info = { ...EMPTY_BUSINESS, business_name: "Tranquil Touch", weekly_hours: HOURS, time_zone: "America/Chicago", services: "Massage", alert_phone: "+15550109999", text_customers: false, transcript_days: 30 };
  const { booking: before } = await saveSettings(1, { info, booking: await getBookingOptions(1) });
  assert.deepEqual({ ...(await getBusinessInfo(1)) }, info);
  assert.equal((await getBusinessIdentity(1))?.name, "Tranquil Touch");

  const wanted: BookingOptions = {
    services: [{ ...before.services[0], name: "Haircut", minutes: 30 }, { key: "new-color", name: "Color", minutes: 120 }],
    staff: [{ ...before.staff[0], name: "Ana" }, { key: "new-ben", name: "Ben", weekly_hours: HOURS, services: ["new-color"] }],
  };
  const { booking } = await saveSettings(1, { info, booking: wanted });
  assert.deepEqual(booking, await getBookingOptions(1));
  assert.deepEqual(booking.services.map(({ name, minutes }) => [name, minutes]), [["Haircut", 30], ["Color", 120]]);
  assert.equal(booking.services[0].key, before.services[0].key, "renamed, not replaced");
  assert.deepEqual(booking.staff.map(({ name, weekly_hours: hours, services }) => ({ name, hours, services })), [
    { name: "Ana", hours: null, services: null }, { name: "Ben", hours: HOURS, services: [booking.services[1].key] },
  ]);

  const smaller = await saveSettings(1, { info, booking: { services: [booking.services[0]], staff: [booking.staff[0]] } });
  assert.deepEqual([smaller.booking.services.length, smaller.booking.staff.length], [1, 1]);
});

test("someone with bookings cannot be removed, and nothing else is saved either", needsDatabase, async () => {
  const booking = await getBookingOptions(1);
  await query(
    `INSERT INTO appointments (tenant_id, caller_name, scheduled_at, minutes, service_id, staff_id) VALUES (1, 'Maya', NOW() + INTERVAL '1 day', 30, $1, $2)`,
    [booking.services[0].key, booking.staff[0].key]
  );
  const replaced = { ...booking, staff: [{ key: "new", name: "Zed", weekly_hours: null, services: null }] };
  const info = { ...EMPTY_BUSINESS, business_name: "Should not be saved" };
  await assert.rejects(saveSettings(1, { info, booking: replaced }), (err) => err instanceof SettingsError && /Ana still has 1 upcoming booking\./.test(err.message));
  assert.notEqual((await getBusinessInfo(1))?.business_name, "Should not be saved");
  assert.deepEqual(await getBookingOptions(1), booking);
});

test("another business's staff cannot be edited by guessing an ID", needsDatabase, async () => {
  const other = await createTenant("Other", "+15558880000");
  assert.ok(other);
  assert.equal(await createTenant("Same number", "+15558880000"), null);
  assert.ok((await getTenants()).some(({ id }) => id === other.id));
  const theirs = await getBookingOptions(other.id);
  const mine = await getBookingOptions(1);
  await assert.rejects(saveSettings(1, { info: EMPTY_BUSINESS, booking: { ...mine, staff: [...mine.staff, { ...theirs.staff[0], name: "Stolen" }] } }), SettingsError);
  assert.deepEqual(await getBookingOptions(other.id), theirs);
});

test("a document with the same name replaces the old one and is prepared again", needsDatabase, async () => {
  const first = await saveDocument(1, { filename: "prices.txt", mimeType: null, text: "old" });
  await query("UPDATE documents SET index_state = 'ready'");
  const second = await saveDocument(1, { filename: "prices.txt", mimeType: null, text: "new" });
  assert.deepEqual([second.id, second.status, (await getDocuments(1)).length], [first.id, "pending", 1]);
  assert.equal(await deleteDocument(27, first.id), false);
  assert.equal(await deleteDocument(1, first.id), true);
});

test("booking options that make no sense are explained", () => {
  const service = { key: "1", name: "Cut", minutes: 30 };
  const ana = { key: "1", name: "Ana", weekly_hours: null, services: null };
  const problem = (services: unknown, staff: unknown) => { const result = parseBookingOptions({ services, staff }); return typeof result === "string" ? result : "fine"; };
  assert.equal(problem([service], [ana]), "fine");
  assert.match(problem([], [ana]), /at least one service/);
  assert.match(problem([service], []), /at least one staff member/);
  assert.match(problem([{ ...service, minutes: 2 }], [ana]), /between 5 and 480/);
  assert.match(problem([{ ...service, name: " " }], [ana]), /a name/);
  assert.match(problem([service, { ...service, key: "2", name: "CUT" }], [ana]), /two called CUT/);
  assert.match(problem([service], [{ ...ana, services: [] }]), /at least one service for Ana/);
  assert.match(problem([service, { ...service, key: "2", name: "Color" }], [{ ...ana, services: ["1"] }]), /Nobody does Color/);
  assert.match(problem([service], [{ ...ana, services: ["9"] }]), /malformed/);
  assert.match(problem([service], [{ ...ana, weekly_hours: { monday: [["18:00", "09:00"]] } }]), /^Ana: On Monday/);
  for (const bad of [null, "x", {}, { services: "x" }]) assert.equal(typeof parseBookingOptions(bad), "string");
});

const guess = async (email: string, address: string) => (await startAttempt(email, address)).allowed;

test("password guesses run out, for one address and across many", needsDatabase, async () => {
  for (let i = 0; i < LIMITS.emailAtAddress; i++) assert.equal(await guess("Owner@clinic.test", "1.1.1.1"), true);
  assert.equal(await guess("owner@CLINIC.test ", "1.1.1.1"), false, "however the email is typed");
  assert.equal(await guess("owner@clinic.test", "2.2.2.2"), true, "the owner can still get in from elsewhere");

  for (let i = 0; i < LIMITS.email; i++) await guess("owner@clinic.test", `10.0.0.${i}`);
  assert.equal(await guess("owner@clinic.test", "9.9.9.9"), false, "spreading guesses over addresses does not help");
  for (let i = 0; i < LIMITS.address; i++) await guess(`user${i}@clinic.test`, "3.3.3.3");
  assert.equal(await guess("new@clinic.test", "3.3.3.3"), false);

  await query("UPDATE sign_in_attempts SET attempted_at = attempted_at - INTERVAL '16 minutes'");
  assert.equal(await guess("owner@clinic.test", "1.1.1.1"), true, "and it wears off");
});

test("a burst sent at once gets no extra guesses, and signing in clears the count", needsDatabase, async () => {
  const burst = await Promise.all(Array.from({ length: 40 }, () => guess("a@clinic.test", "1.1.1.1")));
  assert.ok(burst.filter(Boolean).length <= LIMITS.emailAtAddress, `${burst.filter(Boolean).length} got through`);

  await query("TRUNCATE sign_in_attempts");
  for (let i = 1; i < LIMITS.emailAtAddress; i++) await guess("a@clinic.test", "1.1.1.1");
  const last = await startAttempt("a@clinic.test", "1.1.1.1");
  assert.ok(last.allowed);
  await last.succeeded();
  assert.equal((await query("SELECT 1 FROM sign_in_attempts")).length, 0);
});

test("only the address added by the nearest proxy is believed", () => {
  assert.equal(clientAddress("6.6.6.6, 203.0.113.7"), "203.0.113.7");
  assert.equal(clientAddress(undefined), "unknown");
});
