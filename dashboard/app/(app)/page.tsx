import { ArrowRight, CalendarCheck2, Clock, Moon, Phone, type LucideIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLink } from "@/components/ArrowLink";
import { AutoRefresh } from "@/components/AutoRefresh";
import { buttonClass } from "@/components/Button";
import { IconTile } from "@/components/IconTile";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState, Panel } from "@/components/Panel";
import { getUpcomingAppointments } from "@/features/calendar/appointments";
import { CallList } from "@/features/calls/CallList";
import { CallVolume } from "@/features/calls/CallVolume";
import { findCalls, getRecentOutcomes } from "@/features/calls/queries";
import { countPerDay, isOpen } from "@/features/calls/statistics";
import { getLineStatus } from "@/features/home/line-status";
import { getNeedsALook } from "@/features/home/needs-a-look";
import { RangePicker } from "@/features/home/RangePicker";
import { SarahPanel } from "@/features/home/SarahPanel";
import { getBusinessIdentity, getBusinessInfo } from "@/features/settings/queries";
import { requireUser } from "@/lib/auth/current-user";
import { dayKey, formatPhone } from "@/lib/format";

export const metadata: Metadata = { title: "Dashboard" };

const RANGES = [7, 30, 90] as const;
const RECENT_CALLS = 6;
const UPCOMING = 5;

const number = (value: number) => value.toLocaleString("en-US");

function Statistic({ icon, label, value, href, link }: { icon: LucideIcon; label: string; value: string; href: string; link: string }) {
  return (
    <section className="panel flex flex-col overflow-hidden">
      <div className="flex flex-1 items-start justify-between gap-2 p-3 pb-2.5">
        <div className="min-w-0"><h3 className="font-medium">{label}</h3><p className="mt-1.5 text-stat">{value}</p></div>
        <IconTile icon={icon} />
      </div>
      <Link href={href} className="flex min-h-10 items-center justify-between gap-2 border-t border-line bg-canvas px-3 text-small text-muted -outline-offset-2 transition-colors hover:text-ink sm:min-h-8">
        <span className="truncate">{link}</span><ArrowRight aria-hidden size={14} className="shrink-0" />
      </Link>
    </section>
  );
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ days?: string | string[] }> }) {
  const requested = Number((await searchParams).days);
  const range = RANGES.find((days) => days === requested) ?? RANGES[0];
  const { tenantId, isAdmin } = await requireUser(range === RANGES[0] ? "/" : `/?days=${range}`);
  const [info, identity] = await Promise.all([getBusinessInfo(tenantId), getBusinessIdentity(tenantId)]);
  const timeZone = info?.time_zone ?? "UTC";
  const today = dayKey(new Date(), timeZone);
  const [look, upcoming, outcomes, line, { calls: latest }] = await Promise.all([
    getNeedsALook(tenantId, { info, identity, today, timeZone, isAdmin }),
    getUpcomingAppointments(tenantId, UPCOMING),
    // One extra day, because the first local day may begin before range x 24 hours ago.
    getRecentOutcomes(tenantId, range + 1),
    getLineStatus(tenantId),
    findCalls(tenantId, { perPage: RECENT_CALLS }),
  ]);

  const days = countPerDay(outcomes, today, range, timeZone);
  const recent = outcomes.filter(({ created_at: at }) => dayKey(at, timeZone) >= days[0].day);
  const hours = info?.weekly_hours;
  const whileClosed = hours ? recent.filter(({ created_at: at }) => !isOpen(at, hours, timeZone)) : null;
  const closedPerDay = whileClosed && countPerDay(whileClosed, today, range, timeZone);
  const booked = recent.filter((call) => call.booked).length;
  const minutes = Math.round(recent.reduce((sum, { duration_ms: ms }) => sum + (ms ?? 0), 0) / 60_000);
  const { calls: callsToday, booked: bookedToday } = days[days.length - 1];
  const answered = identity?.answered_phone;

  return (
    <>
      <AutoRefresh />
      <PageHeader title="Dashboard" />
      <div className="grid gap-5 xl:-mb-12 xl:-mr-6 xl:-mt-5 xl:grid-cols-[minmax(0,1fr)_19.5rem] xl:gap-6">
        <div className="min-w-0 space-y-4 max-xl:order-last xl:pb-12 xl:pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-title">Overview</h2>
            <div className="flex gap-2">
              <RangePicker value={range} ranges={RANGES} />
              {answered ? <a href={`tel:${answered}`} className={buttonClass("primary")}><Phone aria-hidden size={14} /> Call Sarah</a> : null}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Statistic icon={Phone} label="Calls answered" value={number(recent.length)} href="/calls" link="View all calls" />
            <Statistic icon={Clock} label="Minutes" value={number(minutes)} href="/flow" link="How calls ended" />
            <Statistic icon={CalendarCheck2} label="Booked" value={number(booked)} href="/calls?show=booked" link="View booked calls" />
            <Statistic icon={Moon} label="While closed" value={whileClosed ? number(whileClosed.length) : "–"} href="/settings#hours" link={whileClosed ? "Opening hours" : "Set opening hours"} />
          </div>

          <Panel title="Call volume" action={<ArrowLink href="/flow">Call flow</ArrowLink>}>
            {recent.length ? (
              <div className="px-4 pb-4 pt-5 sm:px-5">
                <CallVolume days={days.map((day, index) => ({ ...day, closed: closedPerDay ? closedPerDay[index].calls : null }))} />
              </div>
            ) : (
              <EmptyState mood="asleep">
                No calls in the last {range} days.{answered ? ` To hear Sarah for yourself, ring ${formatPhone(answered)}.` : ""}
              </EmptyState>
            )}
          </Panel>

          <Panel title="Recent calls" action={<ArrowLink href="/calls">View all</ArrowLink>}>
            {latest.length
              ? <div className="pb-1 pt-1.5"><CallList calls={latest} today={today} timeZone={timeZone} /></div>
              : <EmptyState>No calls yet. They appear here as soon as someone rings the number Sarah answers.</EmptyState>}
          </Panel>
        </div>

        <SarahPanel
          line={line}
          today={today}
          look={look}
          upcoming={upcoming}
          timeZone={timeZone}
          summary={callsToday === 0 ? "No calls yet today." : (
            <>I took <strong className="font-medium text-ink">{number(callsToday)} {callsToday === 1 ? "call" : "calls"}</strong> today and booked <strong className="font-medium text-ink">{bookedToday || "none"}</strong>.</>
          )}
        />
      </div>
    </>
  );
}
