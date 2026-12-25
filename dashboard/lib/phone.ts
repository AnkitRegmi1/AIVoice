const E164 = /^\+[1-9]\d{6,14}$/;

export const PHONE_HELP = "Enter the phone number with its country code, like +15551234567.";

/** Removes the spaces and brackets people type. Null when what is left is not a full international number. */
export function parsePhone(value: string): string | null {
  const phone = value.replace(/[\s().-]/g, "");
  return E164.test(phone) ? phone : null;
}
