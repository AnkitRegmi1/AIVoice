/** Months are { year, month } with month 0-11. Days are YYYY-MM-DD. */
export interface Month {
  year: number;
  month: number;
}

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function isDay(value: unknown): value is string {
  return typeof value === "string" && DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
}

export function monthOf(day: string): Month {
  const [year, month] = day.split("-").map(Number);
  return { year, month: month - 1 };
}

/** The first day of a month, `offset` months away. */
export const firstDay = ({ year, month }: Month, offset = 0) => new Date(Date.UTC(year, month + offset, 1)).toISOString().slice(0, 10);

/** Whole weeks, Sunday first, with nulls for days outside the month. */
export function monthCells({ year, month }: Month): (string | null)[] {
  const first = new Date(Date.UTC(year, month, 1));
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const prefix = first.toISOString().slice(0, 8);
  const blanks = first.getUTCDay();
  return [
    ...Array<null>(blanks).fill(null),
    ...Array.from({ length }, (_, index) => prefix + String(index + 1).padStart(2, "0")),
    ...Array<null>((7 - ((blanks + length) % 7)) % 7).fill(null),
  ];
}

/** The days an all-day event covers. `endDay` is exclusive, as Google sends it. */
export function daysCovered(start: string, endDay: string | null): string[] {
  const days = [start];
  const next = new Date(`${start}T00:00:00Z`);
  for (;;) {
    next.setUTCDate(next.getUTCDate() + 1);
    const day = next.toISOString().slice(0, 10);
    // The limit only guards against a malformed event: a month view never needs more.
    if (!endDay || day >= endDay || days.length >= 400) return days;
    days.push(day);
  }
}
