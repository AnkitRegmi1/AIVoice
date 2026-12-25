import assert from "node:assert/strict";
import { test } from "node:test";
import { daysCovered, firstDay, isDay, monthCells, monthOf } from "../features/calendar/month.ts";
import { describeAction } from "../features/calls/describe-action.ts";
import { countPerDay, isOpen } from "../features/calls/statistics.ts";
import { formatPhone, relativeDay } from "../lib/format.ts";

const ZONE = "America/Chicago";

test("what Sarah did is described in plain words", () => {
  const describe = (data: Record<string, unknown>) => describeAction(data).text;
  assert.equal(
    describe({ name: "book_appointment", status: "booked", output: { name: "Maya Chen", date: "2027-01-05", time: "14:00" } }),
    "Booked Maya Chen for Tuesday, January 5 at 2:00 PM"
  );
  assert.equal(
    describe({ name: "book_appointment", status: "rejected", reason: "slot_taken", args: { starts_at: "2027-01-05T14:15" } }),
    "Could not book for Tuesday, January 5 at 2:15 PM: that time was taken"
  );
  assert.equal(
    describe({ name: "check_availability", status: "ok", output: { date: "2027-01-05", start_windows: [{ from: "09:00", to: "13:15" }, { from: "17:15", to: "17:15" }] } }),
    "Checked Tuesday, January 5. Free to start 9:00 AM to 1:15 PM, 5:15 PM"
  );
  assert.equal(describe({ name: "check_availability", status: "ok", output: { date: "2027-01-03", start_windows: [] } }), "Checked Sunday, January 3. Nothing free");
  assert.equal(describeAction({ name: "book_appointment", status: "error" }).kind, "failed");
});

test("actions still make sense when transcripts are off and details were not stored", () => {
  for (const name of ["check_availability", "book_appointment", "find_my_appointments", "cancel_appointment", "reschedule_appointment", "search_knowledge", "end_call", "new_tool"]) {
    for (const data of [{ name, status: "ok" }, { name, status: "error" }, { name, status: "rejected", reason: "in_past" }]) {
      assert.doesNotMatch(describeAction(data).text, /undefined|null|NaN|Invalid/, JSON.stringify(data));
    }
  }
});

test("calls are counted on the business's day, and quiet days are zero", () => {
  const calls = [
    { created_at: new Date("2026-12-25T03:00:00Z"), booked: true }, // The evening of the 24th in Chicago
    { created_at: new Date("2026-12-25T18:00:00Z"), booked: false },
    { created_at: new Date("2026-11-01T18:00:00Z"), booked: true }, // Too old
  ];
  assert.deepEqual(countPerDay(calls, "2026-12-25", 3, ZONE), [
    { day: "2026-12-23", calls: 0, booked: 0 },
    { day: "2026-12-24", calls: 1, booked: 1 },
    { day: "2026-12-25", calls: 1, booked: 0 },
  ]);
});

test("opening hours are read in the business's zone, and closing time is closed", () => {
  const hours = { monday: [], tuesday: [], wednesday: [], thursday: [["09:00", "12:00"], ["13:00", "24:00"]], friday: [], saturday: [], sunday: [] } as Parameters<typeof isOpen>[1];
  const chicago = (time: string) => new Date(`2026-12-24T${time}:00-06:00`); // A Thursday
  assert.equal(isOpen(chicago("09:00"), hours, ZONE), true);
  assert.equal(isOpen(chicago("12:00"), hours, ZONE), false);
  assert.equal(isOpen(chicago("23:59"), hours, ZONE), true);
  assert.equal(isOpen(new Date("2026-12-25T00:00:00-06:00"), hours, ZONE), false);
});

test("the month grid starts on the right weekday and moves across years", () => {
  const cells = monthCells(monthOf("2027-01-15"));
  assert.equal(cells.indexOf("2027-01-01"), 5); // A Friday
  assert.equal(cells.indexOf("2027-01-31"), 35);
  assert.equal(cells.length, 42);
  assert.equal(monthCells(monthOf("2026-02-01")).length, 28); // Exactly four weeks
  assert.equal(firstDay(monthOf("2027-01-15"), -1), "2026-12-01");
  for (const bad of ["2026-02-31", "2026-13-01", "today", undefined, ["2026-01-01"]]) assert.equal(isDay(bad), false, String(bad));
  assert.equal(isDay("2028-02-29"), true);
});

test("an all-day event covers every day up to its exclusive end", () => {
  assert.deepEqual(daysCovered("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01"]);
  assert.deepEqual(daysCovered("2026-12-30", null), ["2026-12-30"]);
});

test("phone numbers and nearby days are easy to read", () => {
  assert.equal(formatPhone("+15550100001"), "(555) 010-0001");
  assert.equal(formatPhone("+442079460000"), "+442079460000");
  assert.equal(relativeDay("2027-01-01", "2026-12-31"), "Tomorrow");
  assert.equal(relativeDay("2027-01-05", "2026-12-31"), "Tuesday, January 5");
});
