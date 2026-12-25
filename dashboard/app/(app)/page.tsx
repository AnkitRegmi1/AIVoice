import { ChevronRight, CircleAlert, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState, Panel } from "@/components/Panel";
import { getUpcomingAppointments } from "@/features/calendar/appointments";
import { CallsPerDay } from "@/features/calls/CallsPerDay";
import { getRecentOutcomes, getReplyTimes } from "@/features/calls/queries";
import { countPerDay, isOpen } from "@/features/calls/statistics";
import { getNeedsALook } from "@/features/home/needs-a-look";
import { getBusinessIdentity, getBusinessInfo } from "@/features/settings/queries";
import { requireUser } from "@/lib/auth/current-user";
import { dayKey, formatDay, formatPhone, formatSeconds, formatTime, relativeDay } from "@/lib/format";

export const metadata: Metadata = { title: "Home" };

const DAYS = 30;
const link = "text-small font-medium text-muted underline-offset-2 hover:text-ink hover:underline";

function Statistic({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div>
      <dt className="text-small text-muted">{label}</dt>
      <dd className="mt-0.5 text-stat">{value}</dd>
      {detail ? <dd className="text-small text-muted">{detail}</dd> : null}
    </div>
  );
}

export default async function HomePage() {
  const { tenantId, isAdmin } = await requireUser("/");
  const [info, identity] = await Promise.all([getBusinessInfo(tenantId), getBusinessIdentity(tenantId)]);
  const timeZone = info?.time_zone ?? "UTC";
  const today = dayKey(new Date(), timeZone);
  const [look, upcoming, outcomes, replies] = await Promise.all([
    getNeedsALook(tenantId, { info, identity, today, timeZone, isAdmin }),
    getUpcomingAppointments(tenantId, 6),
    // One extra day, because the first local day may begin before 30 x 24 hours ago.
    getRecentOutcomes(tenantId, DAYS + 1),
    getReplyTimes(tenantId),
  ]);

  const days = countPerDay(outcomes, today, DAYS, timeZone);
  const total = days.reduce((sum, { calls }) => sum + calls, 0);
  const booked = days.reduce((sum, day) => sum + day.booked, 0);
  const hours = info?.weekly_hours;
  const outside = hours
    ? outcomes.filter(({ created_at: at }) => dayKey(at, timeZone) >= days[0].day && !isOpen(at, hours, timeZone)).length
    : null;
  const { calls: callsToday, booked: bookedToday } = days[days.length - 1];
  const byDay = Map.groupBy(upcoming, (appointment) => dayKey(appointment.scheduled_at, timeZone));

  return (
    <>
      <AutoRefresh />
      <PageHeader title={formatDay(today)}>
        {callsToday === 0 ? "No calls yet today." : `${callsToday} ${callsToday === 1 ? "call" : "calls"} today, ${bookedToday || "none"} booked.`}
      </PageHeader>

      <div className="space-y-5">
        {look.items.length ? (
          <Panel title="Needs a look" action={look.moreCalls ? <Link href="/calls?show=attention" className={link}>All of these calls</Link> : null}>
            <ul className="divide-y divide-line">
              {look.items.map(({ key, title, detail, href, serious }) => {
                const Icon = serious ? TriangleAlert : CircleAlert;
                return (
                  <li key={key}>
                    <Link href={href} className="flex items-center gap-3 px-4 py-3 -outline-offset-2 transition-colors hover:bg-canvas sm:px-5">
                      <Icon aria-hidden size={18} className={`shrink-0 ${serious ? "text-danger" : "text-warn"}`} />
                      <span className="min-w-0 flex-1"><span className="block font-medium">{title}</span><span className="block text-muted">{detail}</span></span>
                      <ChevronRight aria-hidden size={16} className="shrink-0 text-muted" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Panel>
        ) : null}

        <div className="grid items-start gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
          <Panel title="Next appointments" action={<Link href="/calendar" className={link}>Calendar</Link>}>
            {upcoming.length ? (
              <div className="py-2">
                {[...byDay].map(([day, appointments]) => (
                  <section key={day} className="px-4 py-2 sm:px-5">
                    <h3 className="text-small text-muted">{relativeDay(day, today)}</h3>
                    <ul>
                      {appointments.map((appointment) => (
                        <li key={appointment.id}>
                          <Link href={`/calendar?day=${day}`} className="-mx-2 flex min-h-10 items-center gap-3 rounded-control px-2 hover:bg-canvas">
                            <span className="w-[4.5rem] shrink-0 tabular-nums">{formatTime(appointment.scheduled_at, timeZone)}</span>
                            <span className="truncate font-medium">{appointment.caller_name}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            ) : <EmptyState>Nothing booked yet. Appointments Sarah makes appear here.</EmptyState>}
          </Panel>

          <Panel title="Last 30 days">
            {total ? (
              <div className="p-4 sm:p-5">
                <dl className="mb-6 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
                  <Statistic label="Calls answered" value={total.toLocaleString("en-US")} />
                  <Statistic label="Calls that booked" value={booked.toLocaleString("en-US")} detail={`${Math.round((booked / total) * 100)}% of calls`} />
                  {outside === null ? null : <Statistic label="Outside opening hours" value={outside.toLocaleString("en-US")} detail="While you were closed" />}
                  <Statistic
                    label="Usual reply time"
                    value={replies.median_ms === null ? "–" : formatSeconds(replies.median_ms)}
                    detail={replies.p95_ms === null ? "No real calls measured" : `1 in 20 takes over ${formatSeconds(replies.p95_ms)}`}
                  />
                </dl>
                <CallsPerDay days={days} />
              </div>
            ) : (
              <EmptyState>
                No calls in the last 30 days.{identity?.answered_phone ? ` To hear Sarah for yourself, ring ${formatPhone(identity.answered_phone)}.` : ""}
              </EmptyState>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
