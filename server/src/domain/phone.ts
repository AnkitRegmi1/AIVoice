/** Withheld caller IDs arrive as words, or as the word spelled on a keypad ("ANONYMOUS", "RESTRICTED"...). */
const WITHHELD = new Set(["+266696687", "+7378742833", "+2562533", "+8566696687", "+86282452253"]);

/** A caller ID usable to look up someone's own bookings, or null when it identifies nobody. */
export function normalizeCallerPhone(from: string | null | undefined): string | null {
  const value = from?.trim() ?? "";
  return /^\+[1-9]\d{6,14}$/.test(value) && !WITHHELD.has(value) ? value : null;
}

/** (555) 010-0001 for North American numbers; others are left as they are. */
export function formatPhone(phone: string): string {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : phone;
}

/** A number someone said aloud, tidied for staff to dial. Null if it is too short to be one. */
export function parseSpokenPhone(spoken: string): string | null {
  const digits = spoken.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return spoken.trim().startsWith("+") ? `+${digits}` : digits.length === 11 && digits.startsWith("1") ? `+${digits}` : digits.length === 10 ? `+1${digits}` : digits;
}
