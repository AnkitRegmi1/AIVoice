import type { Metadata } from "next";
import { ArrowLink } from "@/components/ArrowLink";
import { AutoRefresh } from "@/components/AutoRefresh";
import { PageHeader } from "@/components/PageHeader";
import { getCalendarConnection } from "@/features/calendar/google-connection";
import { getRecentOutcomes, getReplyTimes } from "@/features/calls/queries";
import { countOutcomes, isOpen } from "@/features/calls/statistics";
import { getDocuments } from "@/features/documents/queries";
import { CallFlow, FLOW_ICONS, type FlowNode } from "@/features/home/CallFlow";
import { getLineStatus } from "@/features/home/line-status";
import { getBusinessIdentity, getBusinessInfo } from "@/features/settings/queries";
import { requireUser } from "@/lib/auth/current-user";
import { addDays, dayKey, formatPhone, formatSeconds } from "@/lib/format";

export const metadata: Metadata = { title: "Call flow" };

const DAYS = 30;

export default async function FlowPage() {
  const { tenantId, isAdmin } = await requireUser("/flow");
  const [info, identity, latest, replies, line, documents, connection] = await Promise.all([
    getBusinessInfo(tenantId), getBusinessIdentity(tenantId), getRecentOutcomes(tenantId, DAYS + 1), getReplyTimes(tenantId),
    getLineStatus(tenantId), getDocuments(tenantId), getCalendarConnection(tenantId),
  ]);
  // Whole days at the business, so the totals match the dashboard.
  const timeZone = info?.time_zone ?? "UTC";
  const firstDay = addDays(dayKey(new Date(), timeZone), 1 - DAYS);
  const outcomes = latest.filter(({ created_at: at }) => dayKey(at, timeZone) >= firstDay);
  const total = outcomes.length;
  const ended = countOutcomes(outcomes);
  const hours = info?.weekly_hours;
  const answered = identity?.answered_phone;
  const unusable = documents.filter(({ status }) => status === "failed").length;
  const share = (count: number) => (total ? `${Math.round((count / total) * 100)}% of calls` : "None yet");

  const inputs: FlowNode[] = [
    { title: "Phone line", icon: FLOW_ICONS.phone, href: isAdmin ? "/admin" : "/settings", detail: answered ? `Callers ring ${formatPhone(answered)}` : "Nobody can ring yet", issue: answered ? undefined : "No phone number" },
    { title: "Opening hours", icon: FLOW_ICONS.hours, href: "/settings#hours", detail: hours ? (isOpen(new Date(), hours, timeZone) ? "Open now" : "Closed now") : "Sarah books at any time", issue: hours ? undefined : "Hours not set" },
    {
      title: "Documents", icon: FLOW_ICONS.knowledge, href: "/settings#documents",
      detail: documents.length ? `${documents.length} added for questions` : "None added yet",
      issue: unusable ? `${unusable} could not be read` : undefined,
    },
    { title: "Google Calendar", icon: FLOW_ICONS.calendar, href: "/settings#google-calendar", detail: connection ? "Connected" : "Not connected, optional" },
  ];
  const results: FlowNode[] = [
    { title: "Booked", icon: FLOW_ICONS.booked, href: "/calls?show=booked", count: ended.booked, detail: share(ended.booked) },
    { title: "Moved or cancelled", icon: FLOW_ICONS.changed, href: "/calls?show=changed", count: ended.changed, detail: share(ended.changed) },
    { title: "No booking", icon: FLOW_ICONS.noBooking, href: "/calls", count: ended.noBooking, detail: share(ended.noBooking) },
    { title: "Cut short", icon: FLOW_ICONS.cutShort, href: "/calls?show=attention", count: ended.cutShort, detail: "Hung up or failed" },
  ];

  return (
    <>
      <AutoRefresh />
      <PageHeader title="Call flow" action={<ArrowLink href="/settings">Change how Sarah works</ArrowLink>}>
        What Sarah works with, and how her calls ended in the last {DAYS} days.
        {replies.median_ms === null ? "" : ` She usually replies in ${formatSeconds(replies.median_ms)}.`}
        {replies.p95_ms === null ? "" : ` 1 reply in 20 takes over ${formatSeconds(replies.p95_ms)}.`}
      </PageHeader>
      <div className="panel overflow-hidden"><CallFlow inputs={inputs} outcomes={results} total={total} mood={line.mood} /></div>
    </>
  );
}
