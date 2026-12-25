import { weekday, zonedInstant } from "./time.ts";

/**
 * Weekly hours are stored as JSON, e.g. {"monday": [["09:00","12:00"],["13:00","18:00"]], "sunday": []}.
 * A missing day is closed. A null schedule means "not configured", and hours are not enforced.
 */
export const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type Day = (typeof DAYS)[number];
export type WeeklyHours = Record<Day, [open: string, close: string][]>;

/** A stretch of time between two instants. */
export interface Period {
  start: Date;
  end: Date;
}

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function parseWeeklyHours(value: unknown): WeeklyHours | null {
  if (value == null) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new TypeError("Weekly hours must be an object");
  const input = value as Record<string, unknown>;
  const unknown = Object.keys(input).filter((day) => !(DAYS as readonly string[]).includes(day));
  if (unknown.length) throw new TypeError(`Unknown day: ${unknown[0]}`);

  return Object.fromEntries(DAYS.map((day) => {
    let previousClose = "";
    const periods = input[day] ?? [];
    if (!Array.isArray(periods)) throw new TypeError(`Invalid hours for ${day}`);
    const intervals = periods.map((period: unknown): [string, string] => {
      const [open, close]: unknown[] = Array.isArray(period) ? period : [];
      if (typeof open !== "string" || typeof close !== "string" ||
          !TIME.test(open) || !(TIME.test(close) || close === "24:00") || open >= close || open < previousClose) {
        throw new TypeError(`Invalid hours for ${day}`);
      }
      previousClose = close;
      return [open, close];
    });
    return [day, intervals];
  })) as WeeklyHours;
}

/** Open periods on a local date, as instants. */
export function openIntervals(weeklyHours: WeeklyHours | null, date: string, timeZone: string): Period[] {
  const intervals = weeklyHours ? weeklyHours[weekday(date).toLowerCase() as Day] ?? [] : [["00:00", "24:00"] as const];
  return intervals.map(([open, close]) => ({
    start: zonedInstant(date, open, timeZone),
    end: zonedInstant(date, close, timeZone),
  }));
}

export function describeWeeklyHours(weeklyHours: WeeklyHours): string {
  return DAYS.map((day) => {
    const intervals = weeklyHours[day] ?? [];
    const label = day.charAt(0).toUpperCase() + day.slice(1);
    return `${label} ${intervals.length ? intervals.map(([open, close]) => `${open}-${close}`).join(" and ") : "closed"}`;
  }).join(", ");
}
