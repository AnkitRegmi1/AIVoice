import type { CallState } from "./call-state.ts";
import type { WeeklyHours } from "../settings/business-hours.ts";
import { addDays, dayKey, formatDay } from "../../lib/format.ts";

export interface DayCount {
  /** YYYY-MM-DD at the business */
  day: string;
  calls: number;
  booked: number;
}

/** One entry per day up to and including today, with zeroes for quiet days. */
export function countPerDay(calls: { created_at: Date; booked: boolean }[], today: string, days: number, timeZone: string): DayCount[] {
  const counts = new Map<string, DayCount>();
  for (let offset = days - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    counts.set(day, { day, calls: 0, booked: 0 });
  }
  for (const call of calls) {
    const count = counts.get(dayKey(call.created_at, timeZone));
    if (!count) continue;
    count.calls += 1;
    if (call.booked) count.booked += 1;
  }
  return [...counts.values()];
}

export interface OutcomeCounts {
  booked: number;
  changed: number;
  noBooking: number;
  /** Hung up, broke or never finished */
  cutShort: number;
}

/** Calls still under way are left out. A call that booked counts as booked even if it broke afterwards, as in `countPerDay`. */
export function countOutcomes(calls: { state: CallState; booked: boolean }[]): OutcomeCounts {
  const counts: OutcomeCounts = { booked: 0, changed: 0, noBooking: 0, cutShort: 0 };
  for (const { state, booked } of calls) {
    if (booked) counts.booked += 1;
    else if (state === "rescheduled" || state === "cancelled") counts.changed += 1;
    else if (state === "problem" || state === "unfinished" || state === "hung_up") counts.cutShort += 1;
    else if (state !== "live") counts.noBooking += 1;
  }
  return counts;
}

export function isOpen(date: Date, hours: WeeklyHours, timeZone: string): boolean {
  const weekday = formatDay(dayKey(date, timeZone), { weekday: "long" }).toLowerCase() as keyof WeeklyHours;
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
  return (hours[weekday] ?? []).some(([open, close]) => open <= time && time < close);
}
