import { getUnsyncedAppointments } from "@/features/calendar/appointments";
import { describeEnding, NEEDS_A_LOOK } from "@/features/calls/call-state";
import { findCalls } from "@/features/calls/queries";
import type { BusinessIdentity, BusinessInfo } from "@/features/settings/queries";
import { formatNearby, formatPhone } from "@/lib/format";

const RECENT_DAYS = 7;
const MAX_CALLS = 3;

export interface LookItem {
  key: string;
  title: string;
  detail: string;
  href: string;
  serious: boolean;
}

/** Everything a person should act on: missing setup, then bookings at risk, then calls that went wrong. */
export async function getNeedsALook(
  tenantId: number,
  { info, identity, today, timeZone, isAdmin }: { info: BusinessInfo | null; identity: BusinessIdentity | null; today: string; timeZone: string; isAdmin: boolean }
): Promise<{ items: LookItem[]; moreCalls: boolean }> {
  const [{ calls, hasMore }, unsynced] = await Promise.all([
    findCalls(tenantId, { states: NEEDS_A_LOOK, withinDays: RECENT_DAYS, perPage: MAX_CALLS }),
    getUnsyncedAppointments(tenantId),
  ]);
  const items: LookItem[] = [];

  if (!identity?.answered_phone) {
    items.push({
      key: "phone", serious: true, title: "Sarah has no phone number", href: isAdmin ? "/admin" : "/settings",
      detail: isAdmin ? "Callers cannot reach her until you add one." : "Callers cannot reach her until an administrator adds one.",
    });
  }
  if (!info?.weekly_hours) {
    items.push({ key: "hours", serious: false, title: "Opening hours are not set", detail: "Sarah will book at any time of day or night.", href: "/settings#hours" });
  }
  if (!info || info.time_zone === "UTC") {
    items.push({ key: "zone", serious: false, title: "The time zone is still UTC", detail: "If that is wrong, bookings are being made for the wrong hour.", href: "/settings#business" });
  }
  for (const appointment of unsynced) {
    items.push({
      key: `appointment-${appointment.id}`, serious: false, href: "/settings#google-calendar",
      title: `${appointment.caller_name} is not in Google Calendar`,
      detail: `Booked for ${formatNearby(appointment.scheduled_at, today, timeZone)}. Reconnect the calendar to add it.`,
    });
  }
  for (const call of calls) {
    const who = call.caller_name && call.caller_name !== "Unknown" ? call.caller_name : call.caller_phone ? formatPhone(call.caller_phone) : "A withheld number";
    const hungUp = call.state === "hung_up";
    items.push({
      key: `call-${call.id}`, serious: !hungUp, href: `/calls/${call.id}`,
      title: hungUp ? `${who} hung up` : `The call with ${who} went wrong`,
      detail: `${formatNearby(call.created_at, today, timeZone)}. ${hungUp ? "Nothing was booked and Sarah saved no summary" : describeEnding(call)}.`,
    });
  }
  return { items, moreCalls: hasMore };
}
