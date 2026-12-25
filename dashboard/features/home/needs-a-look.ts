import { getUnsyncedAppointments } from "@/features/calendar/appointments";
import { describeEnding } from "@/features/calls/call-state";
import { findCalls, type Call } from "@/features/calls/queries";
import type { BusinessIdentity, BusinessInfo } from "@/features/settings/queries";
import { getTextProblem } from "@/features/settings/texts";
import { formatNearby, formatPhone } from "@/lib/format";

const RECENT_DAYS = 7;
const MAX_CALLS = 3;
const MAX_REQUESTS = 10;

export interface LookItem {
  key: string;
  title: string;
  detail: string;
  href: string;
  serious: boolean;
  /** Set when it can be marked as dealt with. */
  callId?: number;
}

const whoCalled = ({ caller_name: name, caller_phone: phone }: Call) =>
  name && name !== "Unknown" ? name : phone ? formatPhone(phone) : "A withheld number";

/**
 * Everything a person should act on: callers waiting to hear back, missing setup, bookings at risk, then
 * calls that went wrong. Requests stay until someone deals with them; calls that went wrong fade after a week.
 */
export async function getNeedsALook(
  tenantId: number,
  { info, identity, today, timeZone, isAdmin }: { info: BusinessInfo | null; identity: BusinessIdentity | null; today: string; timeZone: string; isAdmin: boolean }
): Promise<{ items: LookItem[]; moreCalls: boolean }> {
  const [requests, problems, unsynced, textProblem] = await Promise.all([
    findCalls(tenantId, { attention: "requests", perPage: MAX_REQUESTS }),
    findCalls(tenantId, { attention: "problems", withinDays: RECENT_DAYS, perPage: MAX_CALLS }),
    getUnsyncedAppointments(tenantId),
    getTextProblem(tenantId),
  ]);
  const items: LookItem[] = requests.calls.map((call) => ({
    key: `request-${call.id}`, callId: call.id, serious: true, href: `/calls/${call.id}`,
    title: `${whoCalled(call)} asked for a person`,
    detail: `${formatNearby(call.created_at, today, timeZone)}. ${call.callback_phone ? `Call ${formatPhone(call.callback_phone)}. ` : ""}${call.staff_request}`,
  }));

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
  if (!info?.alert_phone) {
    items.push({ key: "alerts", serious: false, title: "Nobody is alerted when a caller asks for a person", detail: "Add your mobile number to get a text.", href: "/settings#texts" });
  }
  if (textProblem) {
    items.push({ key: "texts", serious: true, title: textProblem.kind === "all" ? "No texts have gone out this week" : "The last alert to your mobile did not arrive", detail: textProblem.reason, href: "/settings#texts" });
  }
  for (const appointment of unsynced) {
    items.push({
      key: `appointment-${appointment.id}`, serious: false, href: "/settings#google-calendar",
      title: `${appointment.caller_name} is not in Google Calendar`,
      detail: `Booked for ${formatNearby(appointment.scheduled_at, today, timeZone)}. Reconnect the calendar to add it.`,
    });
  }
  for (const call of problems.calls) {
    const who = whoCalled(call);
    const hungUp = call.state === "hung_up";
    items.push({
      key: `call-${call.id}`, callId: call.id, serious: !hungUp, href: `/calls/${call.id}`,
      title: hungUp ? `${who} hung up` : `The call with ${who} went wrong`,
      detail: `${formatNearby(call.created_at, today, timeZone)}. ${hungUp ? "Nothing was booked and Sarah saved no summary" : describeEnding(call)}.`,
    });
  }
  return { items, moreCalls: requests.hasMore || problems.hasMore };
}
