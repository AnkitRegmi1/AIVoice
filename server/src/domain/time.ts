/** Wall-clock <-> instant conversion in a business's IANA time zone, independent of the host's zone. */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    formatters.set(timeZone, format);
  }
  return format;
}

export function validDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(`${date}T00:00:00Z`)) &&
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
}

export function validTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return Boolean(timeZone);
  } catch {
    return false;
  }
}

type Instant = Date | number | string;

/** "YYYY-MM-DDTHH:MM:SS" as a clock on the wall in `timeZone` would show it. */
export function localDateTime(date: Instant, timeZone: string): string {
  const p = Object.fromEntries(formatter(timeZone).formatToParts(new Date(date)).map((part) => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

export const localDate = (date: Instant, timeZone: string) => localDateTime(date, timeZone).slice(0, 10);
export const localTime = (date: Instant, timeZone: string) => localDateTime(date, timeZone).slice(11, 16);

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function weekday(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
}

function offsetAt(instant: number, timeZone: string): number {
  return Date.parse(`${localDateTime(instant, timeZone)}Z`) - instant;
}

/** Every instant that shows `wall` on the clock: none in a DST gap, two when clocks fall back. */
function instantsForWallTime(wall: string, timeZone: string): number[] {
  const naive = Date.parse(`${wall}Z`);
  const found = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 6) {
    const candidate = naive - offsetAt(naive + hours * 3_600_000, timeZone);
    if (localDateTime(candidate, timeZone) === wall) found.add(candidate);
  }
  return [...found].sort((a, b) => a - b);
}

/**
 * Parse the date-time the model passes for a booking. Returns null instead of guessing when:
 * - the local time is skipped or repeated by a DST change and no offset was given
 * - an offset was given that disagrees with the business's zone. Models often append "Z" to a
 *   local time; honouring it would silently book "2 PM" at 8 AM in Chicago.
 */
export function parseBusinessDateTime(value: string, timeZone: string): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  if (!match) return null;
  const [, date = "", time = "", seconds = "00", offset] = match;
  if (!validDate(date)) return null;
  const wall = `${date}T${time}:${seconds}`;
  const naive = Date.parse(`${wall}Z`);
  if (!Number.isFinite(naive) || new Date(naive).toISOString().slice(0, 19) !== wall) return null;

  if (offset) {
    const instant = new Date(`${wall}${offset}`);
    return Number.isFinite(instant.getTime()) && localDateTime(instant, timeZone) === wall ? instant : null;
  }
  const instants = instantsForWallTime(wall, timeZone);
  const [only] = instants;
  return only !== undefined && instants.length === 1 ? new Date(only) : null;
}

/** Like parseBusinessDateTime but always resolves; for opening hours and day boundaries. Accepts "24:00". */
export function zonedInstant(date: string, time: string, timeZone: string): Date {
  if (time === "24:00") return zonedInstant(addDays(date, 1), "00:00", timeZone);
  const wall = `${date}T${time}:00`;
  const [first] = instantsForWallTime(wall, timeZone);
  if (first !== undefined) return new Date(first);
  const naive = Date.parse(`${wall}Z`);
  return new Date(naive - offsetAt(naive - 86_400_000, timeZone));
}
