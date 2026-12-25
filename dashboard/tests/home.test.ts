import assert from "node:assert/strict";
import { test } from "node:test";
import { countOutcomes } from "../features/calls/statistics.ts";

test("every finished call lands in exactly one outcome, and live calls in none", () => {
  const states = ["booked", "rescheduled", "cancelled", "no_booking", "not_recorded", "hung_up", "problem", "unfinished", "live"] as const;
  assert.deepEqual(
    countOutcomes(states.map((state) => ({ state, booked: state === "booked" }))),
    { booked: 1, changed: 2, noBooking: 2, cutShort: 3 }
  );
});

test("a call that broke after booking still counts as booked", () => {
  assert.deepEqual(countOutcomes([{ state: "problem", booked: true }]), { booked: 1, changed: 0, noBooking: 0, cutShort: 0 });
});
