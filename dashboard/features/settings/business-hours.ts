/** Same format the voice server enforces: see server/src/domain/business-hours.js. */
export const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type Day = (typeof DAYS)[number];
export type WeeklyHours = Record<Day, [open: string, close: string][]>;

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export const capitalize = (day: string) => day[0].toUpperCase() + day.slice(1);

/** Returns the hours, or a message saying what is wrong with them. */
export function parseWeeklyHours(value: unknown): WeeklyHours | string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "Opening hours are malformed.";
  const input = value as Record<string, unknown>;
  const result = {} as WeeklyHours;
  for (const day of DAYS) {
    const intervals = input[day] ?? [];
    if (!Array.isArray(intervals)) return "Opening hours are malformed.";
    let previousClose = "";
    result[day] = [];
    for (const interval of intervals) {
      const [open, close] = Array.isArray(interval) ? interval : [];
      if (typeof open !== "string" || typeof close !== "string" || !TIME.test(open) || !(TIME.test(close) || close === "24:00")) {
        return `Enter an opening and closing time for ${capitalize(day)}.`;
      }
      if (open >= close) return `On ${capitalize(day)}, closing time must be after opening time.`;
      if (open < previousClose) return `On ${capitalize(day)}, opening periods overlap or are out of order.`;
      previousClose = close;
      result[day].push([open, close]);
    }
  }
  return result;
}
