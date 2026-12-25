import assert from "node:assert/strict";
import { test } from "node:test";
import { describeWeeklyHours, openIntervals, parseWeeklyHours } from "../../src/domain/business-hours.ts";
import { openStartWindows, suggestStarts } from "../../src/domain/availability.ts";
import { must } from "../support/helpers.ts";
import { localTime, parseBusinessDateTime, validDate, validTimeZone, zonedInstant } from "../../src/domain/time.ts";

const CHICAGO = "America/Chicago";
const parse = (value: string) => parseBusinessDateTime(value, CHICAGO)?.toISOString() ?? null;

test("local times become instants in the business's zone, summer and winter", () => {
  assert.equal(parse("2026-12-10T14:00:00"), "2026-12-10T20:00:00.000Z");
  assert.equal(parse("2026-07-10T14:00"), "2026-07-10T19:00:00.000Z");
  assert.equal(localTime("2026-12-11T01:00:00Z", CHICAGO), "19:00");
});

test("times skipped or repeated by a clock change are not guessed", () => {
  assert.equal(parse("2026-03-08T02:30:00"), null, "does not exist");
  assert.equal(parse("2026-11-01T01:30:00"), null, "happens twice");
  assert.equal(parse("2026-11-01T01:30:00-05:00"), "2026-11-01T06:30:00.000Z", "an offset settles it");
});

test("an offset that disagrees with the business's zone is refused", () => {
  assert.equal(parse("2026-12-10T14:00:00-06:00"), "2026-12-10T20:00:00.000Z");
  assert.equal(parse("2026-12-10T14:00:00Z"), null);
});

test("malformed dates, times and zones are refused", () => {
  for (const value of ["2026-02-30T14:00:00", "2026-12-10T25:00", "tomorrow at 2", ""]) assert.equal(parse(value), null, value);
  assert.equal(validDate("2026-02-30"), false);
  assert.equal(validTimeZone("Made/Up"), false);
  assert.equal(validTimeZone(CHICAGO), true);
});

test("opening hours resolve even on clock-change days", () => {
  assert.equal(zonedInstant("2026-03-08", "02:30", CHICAGO).toISOString(), "2026-03-08T08:30:00.000Z");
  assert.equal(zonedInstant("2026-03-08", "24:00", CHICAGO).toISOString(), "2026-03-09T05:00:00.000Z");
});

test("weekly hours are validated and described", () => {
  const hours = must(parseWeeklyHours({ monday: [["09:00", "12:00"], ["13:00", "18:00"]] }));
  assert.deepEqual(hours.sunday, [], "a day left out is closed");
  assert.match(describeWeeklyHours(hours), /^Monday 09:00-12:00 and 13:00-18:00, Tuesday closed/);
  assert.equal(parseWeeklyHours(null), null);
  for (const bad of [
    { funday: [] }, { monday: [["18:00", "09:00"]] }, { monday: [["9", "10"]] },
    { monday: [["09:00", "12:00"], ["11:00", "13:00"]] }, [], "9 to 5",
  ]) assert.throws(() => parseWeeklyHours(bad), TypeError, JSON.stringify(bad));
});

test("start windows leave room for the appointment around breaks, bookings and the present", () => {
  const at = (time: string) => zonedInstant("2026-12-10", time, CHICAGO); // a Thursday
  const windows = (busy: [start: string, end: string][], now = "00:00") => openStartWindows({
    open: openIntervals(parseWeeklyHours({ thursday: [["09:00", "12:00"], ["13:00", "15:00"]] }), "2026-12-10", CHICAGO),
    busy: busy.map(([start, end]) => ({ start: at(start), end: at(end) })),
    durationMs: 45 * 60_000,
    notBefore: at(now),
  }).map(({ from, to }) => `${localTime(from, CHICAGO)}-${localTime(to, CHICAGO)}`);

  assert.deepEqual(windows([]), ["09:00-11:15", "13:00-14:15"]);
  assert.deepEqual(windows([["10:00", "10:45"]]), ["09:00-09:15", "10:45-11:15", "13:00-14:15"]);
  assert.deepEqual(windows([["09:30", "14:00"], ["09:45", "10:00"]]), ["14:00-14:15"], "nested blocks, 30-minute gap too short");
  assert.deepEqual(windows([["08:00", "20:00"]]), []);
  assert.deepEqual(windows([], "11:20"), ["13:00-14:15"], "too late to finish before noon");
});

test("suggestions are round times spread across the day", () => {
  const windows = [{ from: new Date("2026-12-10T15:05:00Z"), to: new Date("2026-12-10T20:00:00Z") }];
  assert.deepEqual(suggestStarts(windows).map((d) => d.toISOString().slice(11, 16)), ["15:30", "17:00", "18:30", "20:00"]);
  assert.deepEqual(suggestStarts([]), []);
});
