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

export function isOpen(date: Date, hours: WeeklyHours, timeZone: string): boolean {
  const weekday = formatDay(dayKey(date, timeZone), { weekday: "long" }).toLowerCase() as keyof WeeklyHours;
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
  return (hours[weekday] ?? []).some(([open, close]) => open <= time && time < close);
}
