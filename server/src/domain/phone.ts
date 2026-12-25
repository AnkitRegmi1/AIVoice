/** Withheld caller IDs arrive as words, or as the word spelled on a keypad ("ANONYMOUS", "RESTRICTED"...). */
const WITHHELD = new Set(["+266696687", "+7378742833", "+2562533", "+8566696687", "+86282452253"]);

/** A caller ID usable to look up someone's own bookings, or null when it identifies nobody. */
export function normalizeCallerPhone(from: string | null | undefined): string | null {
  const value = from?.trim() ?? "";
  return /^\+[1-9]\d{6,14}$/.test(value) && !WITHHELD.has(value) ? value : null;
}
