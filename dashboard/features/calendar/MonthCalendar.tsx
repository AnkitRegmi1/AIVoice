"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { buttonClass } from "@/components/Button";
import type { Appointment } from "@/features/calendar/appointments";
import { CancelAppointmentButton } from "@/features/calendar/CancelAppointmentButton";
import { describeBooking } from "@/features/calendar/describe-booking";
import type { GoogleCalendarMonth } from "@/features/calendar/google-events";
import { daysCovered, firstDay, monthCells, monthOf } from "@/features/calendar/month";
import { dayKey, formatDay, formatPhone, formatTime, relativeDay } from "@/lib/format";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const VISIBLE = 3;

type Entry =
  | { kind: "booking"; key: string; time: string; sortBy: number; title: string; appointment: Appointment }
  | { kind: "google"; key: string; time: string; sortBy: number; title: string };

function entriesByDay(appointments: Appointment[], google: GoogleCalendarMonth | null, timeZone: string): Map<string, Entry[]> {
  const days = new Map<string, Entry[]>();
  const add = (day: string, entry: Entry) => days.set(day, [...(days.get(day) ?? []), entry]);

  for (const appointment of appointments) {
    add(dayKey(appointment.scheduled_at, timeZone), {
      kind: "booking", key: `booking-${appointment.id}`, title: appointment.caller_name, appointment,
      time: formatTime(appointment.scheduled_at, timeZone), sortBy: new Date(appointment.scheduled_at).getTime(),
    });
  }
  for (const event of google?.events ?? []) {
    const entry = { kind: "google" as const, key: `google-${event.id}`, title: event.summary };
    // All-day events are already plain dates; converting them would shift them to the day before.
    if (event.allDay) for (const day of daysCovered(event.start, event.endDay)) add(day, { ...entry, time: "All day", sortBy: 0 });
    else add(dayKey(event.start, timeZone), { ...entry, time: formatTime(event.start, timeZone), sortBy: Date.parse(event.start) });
  }
  for (const entries of days.values()) entries.sort((a, b) => a.sortBy - b.sortBy);
  return days;
}

/** "10:30 AM" to "10:30a", which leaves room for a name in a month cell. */
const shortTime = (time: string) => time.replace(":00", "").replace(/\s([AP])M$/, (_, half: string) => half.toLowerCase());

function DayEntry({ entry, isPast }: { entry: Entry; isPast: boolean }) {
  if (entry.kind === "google") {
    return (
      <li className="px-4 py-3 sm:px-5">
        <p className="text-small tabular-nums text-muted">{entry.time}</p>
        <p className="font-medium">{entry.title}</p>
        <p className="mt-1"><Badge tone="google">Google Calendar</Badge></p>
      </li>
    );
  }
  const { appointment } = entry;
  const cancelled = appointment.status === "cancelled";
  return (
    <li className="px-4 py-3 sm:px-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-small tabular-nums text-muted">{entry.time}</p>
          <p className={`font-medium ${cancelled ? "text-muted line-through" : ""}`}>{appointment.caller_name}</p>
          <p className="text-small text-muted">{describeBooking(appointment)}</p>
          {appointment.caller_phone ? <p className="text-small tabular-nums text-muted">{formatPhone(appointment.caller_phone)}</p> : null}
        </div>
        {cancelled ? <Badge>Cancelled</Badge> : isPast ? null : (
          <CancelAppointmentButton id={appointment.id} name={appointment.caller_name} when={entry.time} canText={appointment.can_text} />
        )}
      </div>
      {!cancelled && appointment.sync_state === "failed" ? (
        <p className="mt-1 text-small text-warn">Not in Google Calendar. <Link href="/settings#google-calendar" className="underline underline-offset-2">Reconnect it</Link></p>
      ) : null}
      {appointment.text_state === "failed" ? <p className="mt-1 text-small text-warn">The customer did not get the text. {appointment.text_error}</p> : null}
      {appointment.call_id ? (
        <Link href={`/calls/${appointment.call_id}`} className="mt-1 inline-block text-small font-medium underline underline-offset-2">See the call</Link>
      ) : null}
    </li>
  );
}

export function MonthCalendar({ day: initialDay, appointments, googleMonth, today, now, timeZone }: {
  /** The day to open, which also decides the month. */
  day: string;
  appointments: Appointment[];
  /** Not awaited by the page, so bookings show at once even when Google is slow. */
  googleMonth: Promise<GoogleCalendarMonth>;
  today: string;
  now: Date;
  timeZone: string;
}) {
  const [day, setDay] = useState(initialDay);
  const [google, setGoogle] = useState<GoogleCalendarMonth | null>(null);
  useEffect(() => {
    let current = true;
    // Promises streamed from the server have only then(), so wrap it before chaining.
    Promise.resolve(googleMonth)
      .catch(() => ({ events: [], unavailable: true }))
      .then((result) => { if (current) setGoogle(result); });
    return () => { current = false; };
  }, [googleMonth]);

  const month = monthOf(initialDay);
  const days = entriesByDay(appointments, google, timeZone);
  const selected = days.get(day) ?? [];

  function select(next: string) {
    setDay(next);
    window.history.replaceState(null, "", `/calendar?day=${next}`);
  }

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <section className="panel overflow-hidden">
        <header className="flex min-h-14 flex-wrap items-center gap-2 border-b border-line px-4 py-2 sm:px-5">
          <h2 className="mr-auto text-section">{formatDay(initialDay, { month: "long", year: "numeric" })}</h2>
          <Link href={`/calendar?day=${today}`} className={buttonClass()}>Today</Link>
          <Link href={`/calendar?day=${firstDay(month, -1)}`} aria-label="Previous month" className={buttonClass("quiet", true)}><ChevronLeft aria-hidden size={18} /></Link>
          <Link href={`/calendar?day=${firstDay(month, 1)}`} aria-label="Next month" className={buttonClass("quiet", true)}><ChevronRight aria-hidden size={18} /></Link>
        </header>

        <div className="grid grid-cols-7 border-b border-line text-center text-small text-muted" aria-hidden>
          {WEEKDAYS.map((weekday) => <span key={weekday} className="py-2">{weekday}</span>)}
        </div>
        <div className="-mb-px -mr-px grid grid-cols-7">
          {monthCells(month).map((cell, index) => {
            if (!cell) return <div key={`blank-${index}`} className="border-b border-r border-line bg-canvas" />;
            const entries = (days.get(cell) ?? []).filter((entry) => entry.kind === "google" || entry.appointment.status === "booked");
            const isSelected = cell === day;
            return (
              <button
                key={cell}
                type="button"
                onClick={() => select(cell)}
                aria-pressed={isSelected}
                aria-label={`${formatDay(cell)}${cell === today ? ", today" : ""}: ${entries.length || "no"} ${entries.length === 1 ? "entry" : "entries"}`}
                className={`flex min-h-14 min-w-0 flex-col gap-1 border-b border-r border-line p-1.5 text-left -outline-offset-2 transition-colors sm:min-h-[6.75rem] ${isSelected ? "bg-ink/[0.06]" : "hover:bg-canvas"}`}
              >
                <span className={`flex h-6 w-6 items-center justify-center rounded-full text-small tabular-nums ${cell === today ? "bg-ink font-semibold text-white" : cell < today ? "text-muted" : ""}`}>
                  {Number(cell.slice(8))}
                </span>
                {entries.slice(0, VISIBLE).map((entry) => (
                  <span key={entry.key} className={`hidden w-full truncate rounded px-1.5 py-0.5 text-xs sm:block ${entry.kind === "booking" ? "bg-accent-soft text-accent-dark" : "bg-google-soft text-google"}`}>
                    {entry.time === "All day" ? "" : `${shortTime(entry.time)} `}<span className="font-medium">{entry.title}</span>
                  </span>
                ))}
                {entries.length > VISIBLE ? <span className="hidden px-1.5 text-xs text-muted sm:block">+{entries.length - VISIBLE} more</span> : null}
                {entries.length ? <span className="ml-0.5 rounded bg-accent-soft px-1.5 text-xs font-medium text-accent-dark sm:hidden">{entries.length}</span> : null}
              </button>
            );
          })}
        </div>

        <footer className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-3 text-small text-muted sm:px-5">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-accent" />Booked by Sarah</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-google" />Google Calendar</span>
          <span role="status" className={`ml-auto ${google?.unavailable ? "font-medium text-warn" : ""}`}>
            {!google ? "Loading Google Calendar…" : google.unavailable ? "Google Calendar could not be read. Only Sarah's bookings are shown." : ""}
          </span>
        </footer>
      </section>

      <section className="panel overflow-hidden" aria-live="polite">
        <header className="border-b border-line px-4 py-3 sm:px-5">
          <h2 className="text-section">{relativeDay(day, today)}</h2>
          {relativeDay(day, today) !== formatDay(day) ? <p className="text-small text-muted">{formatDay(day)}</p> : null}
        </header>
        {selected.length ? (
          <ul className="divide-y divide-line">
            {selected.map((entry) => <DayEntry key={entry.key} entry={entry} isPast={entry.sortBy < new Date(now).getTime()} />)}
          </ul>
        ) : (
          <p className="px-4 py-6 text-muted sm:px-5">Nothing booked.</p>
        )}
      </section>
    </div>
  );
}
