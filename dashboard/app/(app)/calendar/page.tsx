import type { Metadata } from "next";
import { PageHeader } from "@/components/PageHeader";
import { getAppointmentsBetween } from "@/features/calendar/appointments";
import { getGoogleCalendarMonth, monthRange } from "@/features/calendar/google-events";
import { isDay, monthOf } from "@/features/calendar/month";
import { MonthCalendar } from "@/features/calendar/MonthCalendar";
import { getTimeZone } from "@/features/settings/queries";
import { requireUser } from "@/lib/auth/current-user";
import { dayKey } from "@/lib/format";

export const metadata: Metadata = { title: "Calendar" };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ day?: string | string[] }> }) {
  const { day: requested } = await searchParams;
  const { tenantId } = await requireUser(isDay(requested) ? `/calendar?day=${requested}` : "/calendar");
  const timeZone = await getTimeZone(tenantId);
  const now = new Date();
  const today = dayKey(now, timeZone);
  const day = isDay(requested) ? requested : today;
  const { year, month } = monthOf(day);

  const googleMonth = getGoogleCalendarMonth(tenantId, year, month);
  googleMonth.catch(() => {}); // MonthCalendar reports it; this only stops Node treating it as unhandled.
  const { from, to } = monthRange(year, month);
  const appointments = await getAppointmentsBetween(tenantId, from, to);

  return (
    <>
      <PageHeader title="Calendar">Times are in {timeZone.replaceAll("_", " ")}.</PageHeader>
      <MonthCalendar key={day} day={day} appointments={appointments} googleMonth={googleMonth} today={today} now={now} timeZone={timeZone} />
    </>
  );
}
