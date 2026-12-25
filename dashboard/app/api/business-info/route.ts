import { NextResponse } from "next/server";
import { parseWeeklyHours } from "@/features/settings/business-hours";
import { parseBookingOptions } from "@/features/settings/booking-options";
import { withUser } from "@/lib/auth/current-user";
import { parsePhone, PHONE_HELP } from "@/lib/phone";
import { saveSettings, SettingsError, type BusinessInfo } from "@/features/settings/queries";

const TEXT_FIELDS = [
  "business_name", "business_hours", "services", "address", "phone", "extra_notes", "custom_instructions",
] as const;
const MAX_LENGTH = 5_000;
const MAX_TRANSCRIPT_DAYS = 3650;

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const PUT = withUser(async (request, { tenantId }) => {
  const sent = (await request.json().catch(() => null)) as { info?: Record<string, unknown>; booking?: unknown } | null;
  const body = sent?.info;
  if (!body || typeof body !== "object") return badRequest("Invalid JSON");

  const text = {} as Pick<BusinessInfo, (typeof TEXT_FIELDS)[number]>;
  for (const field of TEXT_FIELDS) {
    const value = body[field] ?? "";
    if (typeof value !== "string" || value.length > MAX_LENGTH) return badRequest(`${field} is too long or not text.`);
    text[field] = value.trim() || null;
  }
  if (!isTimeZone(body.time_zone)) return badRequest("Choose a valid time zone.");
  const weeklyHours = body.weekly_hours === null ? null : parseWeeklyHours(body.weekly_hours);
  if (typeof weeklyHours === "string") return badRequest(weeklyHours);

  const typedPhone = typeof body.alert_phone === "string" ? body.alert_phone.trim() : "";
  const alertPhone = parsePhone(typedPhone);
  if (typedPhone && !alertPhone) return badRequest(PHONE_HELP);
  if (typeof body.text_customers !== "boolean") return badRequest("Choose whether customers are texted.");
  const days = body.transcript_days;
  if (days !== null && !(typeof days === "number" && Number.isInteger(days) && days >= 1 && days <= MAX_TRANSCRIPT_DAYS)) {
    return badRequest("Choose how long transcripts are kept.");
  }
  const booking = parseBookingOptions(sent.booking);
  if (typeof booking === "string") return badRequest(booking);

  try {
    return NextResponse.json(await saveSettings(tenantId, {
      info: { ...text, time_zone: body.time_zone, weekly_hours: weeklyHours, alert_phone: alertPhone, text_customers: body.text_customers, transcript_days: days },
      booking,
    }));
  } catch (err) {
    if (err instanceof SettingsError) return NextResponse.json({ error: err.message }, { status: 409 });
    throw err;
  }
});
