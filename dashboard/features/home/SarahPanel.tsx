import { ArrowUpRight, CircleAlert, Search, TriangleAlert } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/Button";
import { Mascot } from "@/components/Mascot";
import { AskForm, AskThread } from "@/features/ask/AskSarah";
import { isAskConfigured } from "@/features/ask/openai";
import type { Appointment } from "@/features/calendar/appointments";
import { HandledButton } from "@/features/calls/HandledButton";
import type { LineStatus } from "@/features/home/line-status";
import type { LookItem } from "@/features/home/needs-a-look";
import { dayKey, formatTime, relativeDay } from "@/lib/format";

function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-line bg-surface p-3">{children}</div>;
}

/** What Sarah has to tell the owner: today in a sentence, what needs a person, who is coming next, and answers to questions. */
export function SarahPanel({ line, today, summary, look, upcoming, timeZone }: {
  line: LineStatus;
  today: string;
  summary: ReactNode;
  look: { items: LookItem[]; moreCalls: boolean };
  upcoming: Appointment[];
  timeZone: string;
}) {
  const canAsk = isAskConfigured();
  return (
    <aside aria-label="From Sarah" className="flex flex-col rounded-panel border border-line bg-canvas xl:sticky xl:top-14 xl:h-[calc(100dvh-3.5rem)] xl:rounded-none xl:border-y-0 xl:border-r-0">
      <header className="flex items-center gap-3 px-4 pb-3 pt-4">
        <Mascot mood={line.mood} className="h-14 shrink-0" />
        <div className="min-w-0">
          <h2 className="text-section">Sarah</h2>
          <p className="text-small text-muted">{line.mood === "calm" ? `Last call: ${line.detail}` : `${line.title}. ${line.detail}`}</p>
        </div>
      </header>

      <div tabIndex={0} role="region" aria-label="Messages from Sarah" className="space-y-3 px-4 pb-4 -outline-offset-2 xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
        <p className="leading-5 text-muted">{summary}</p>

        {look.items.length ? (
          <>
            <h3 className="pt-1 font-medium">Needs a look</h3>
            <ul className="space-y-2">
              {look.items.map(({ key, title, detail, href, serious, callId }) => {
                const Icon = serious ? TriangleAlert : CircleAlert;
                return (
                  <li key={key}>
                    <Card>
                      <div className="flex gap-2.5">
                        <Icon aria-hidden size={15} className={`mt-0.5 shrink-0 ${serious ? "text-danger" : "text-warn"}`} />
                        <div className="min-w-0"><p className="font-medium">{title}</p><p className="mt-0.5 break-words text-small text-muted">{detail}</p></div>
                      </div>
                      <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2">
                        <Link href={href} aria-label={`Open: ${title}`} className={buttonClass("quiet")}>Open <ArrowUpRight aria-hidden size={14} /></Link>
                        {callId ? <HandledButton id={callId} name={title} /> : null}
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
            {look.moreCalls ? <Link href="/calls?show=attention" className="inline-block text-small font-medium underline underline-offset-2">All of these calls</Link> : null}
          </>
        ) : <p className="text-muted"><strong className="font-medium text-ink">Nothing needs you right now.</strong> I will list it here when something does.</p>}

        <h3 className="pt-1 font-medium">Next appointments</h3>
        <Card>
          {upcoming.length ? (
            <ul className="-my-1">
              {upcoming.map((appointment) => {
                const day = dayKey(appointment.scheduled_at, timeZone);
                return (
                  <li key={appointment.id}>
                    <Link href={`/calendar?day=${day}`} className="-mx-1.5 flex min-h-10 items-center justify-between gap-3 rounded-control px-1.5 py-1 hover:bg-canvas">
                      <span className="truncate font-medium">{appointment.caller_name}</span>
                      <span className="shrink-0 text-right text-small text-muted"><span className="block">{relativeDay(day, today)}</span><span className="block tabular-nums">{formatTime(appointment.scheduled_at, timeZone)}</span></span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-muted">Nothing booked yet. Appointments I make appear here.</p>}
        </Card>
        {canAsk ? <AskThread /> : null}
      </div>

      {canAsk ? <AskForm /> : <Form action="/calls" role="search" className="m-3 mt-0 flex items-center gap-2 rounded-panel border border-control bg-surface p-1.5 pl-3 focus-within:border-ink xl:mt-3">
        <Search aria-hidden size={15} className="shrink-0 text-muted" />
        <input type="search" name="q" aria-label="Search calls" placeholder="Search calls" className="min-h-9 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted sm:text-body" />
        <button type="submit" aria-label="Search" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink text-white transition-colors hover:bg-ink/85">
          <ArrowUpRight aria-hidden size={16} />
        </button>
      </Form>}
    </aside>
  );
}
