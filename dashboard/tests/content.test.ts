import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWeeklyHours } from "../features/settings/business-hours.ts";
import { dayKey, formatDuration, formatTime } from "../lib/format.ts";
import { parseWeeklyHours as serverParse } from "../../server/src/domain/business-hours.ts";

test("the dashboard and the voice server agree on which opening hours are valid", () => {
  const cases: unknown[] = [
    { monday: [["09:00", "12:00"], ["13:00", "24:00"]] }, {},
    { monday: [["18:00", "09:00"]] }, { monday: [["09:00", "12:00"], ["11:00", "13:00"]] }, { monday: [["", "12:00"]] },
  ];
  for (const value of cases) {
    const parsed = parseWeeklyHours(value);
    if (typeof parsed === "string") assert.throws(() => serverParse(value), TypeError, JSON.stringify(value));
    else assert.deepEqual(serverParse(value), parsed);
  }
  for (const bad of [null, [], "9-5", { monday: "9-5" }]) assert.equal(typeof parseWeeklyHours(bad), "string");
});

test("times are shown in the business's zone", () => {
  const evening = "2026-12-11T01:30:00Z";
  assert.equal(dayKey(evening, "America/Chicago"), "2026-12-10");
  assert.match(formatTime(evening, "America/Chicago"), /^7:30\sPM$/);
  assert.equal(formatDuration(65_400), "1:05");
});
