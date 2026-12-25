/** Times are always shown in the business's zone, whatever the server or browser uses. */

type When = Date | string;

const format = (date: When, options: Intl.DateTimeFormatOptions) => new Date(date).toLocaleString("en-US", options);

/** Dec 25, 2026, 2:15 PM */
export const formatDateTime = (date: When, timeZone: string) => format(date, { dateStyle: "medium", timeStyle: "short", timeZone });

/** 2:15 PM */
export const formatTime = (date: When, timeZone: string) => format(date, { hour: "numeric", minute: "2-digit", timeZone });

/** YYYY-MM-DD in the given zone. */
export const dayKey = (date: When, timeZone: string) => new Date(date).toLocaleDateString("en-CA", { timeZone });

/** Moves a YYYY-MM-DD day. */
export const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** "Tuesday, January 5" from YYYY-MM-DD. */
export const formatDay = (day: string, options: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric" }) =>
  format(`${day}T00:00:00Z`, { ...options, timeZone: "UTC" });

/** "Today", "Tomorrow", or the day's name. */
export function relativeDay(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  if (day === addDays(today, -1)) return "Yesterday";
  return formatDay(day);
}

/** "Yesterday, 9:45 PM", or "Dec 18, 4:37 PM" further away. */
export function formatNearby(date: When, today: string, timeZone: string): string {
  const day = dayKey(date, timeZone);
  const name = relativeDay(day, today);
  return `${name === formatDay(day) ? formatDay(day, { month: "short", day: "numeric" }) : name}, ${formatTime(date, timeZone)}`;
}

/** 3 min 13 s */
export function formatLength(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** 3:13, for positions in a call. */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export const formatSeconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** (555) 010-0001 for North American numbers; others are left as they are. */
export function formatPhone(phone: string): string {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : phone;
}
