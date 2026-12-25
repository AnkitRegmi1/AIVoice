import { NextResponse } from "next/server";
import { parseWeeklyHours } from "@/features/settings/business-hours";
import { withUser } from "@/lib/auth/current-user";
import { saveBusinessInfo, type BusinessInfo } from "@/features/settings/queries";

const TEXT_FIELDS = [
  "business_name", "business_hours", "services", "address", "phone", "extra_notes", "custom_instructions",
] as const;
const MAX_LENGTH = 5_000;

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
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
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

  return NextResponse.json(await saveBusinessInfo(tenantId, { ...text, time_zone: body.time_zone, weekly_hours: weeklyHours }));
});
