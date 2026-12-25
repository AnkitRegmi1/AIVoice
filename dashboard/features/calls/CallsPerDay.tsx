"use client";

import { useState } from "react";
import type { DayCount } from "@/features/calls/statistics";
import { formatDay } from "@/lib/format";

const short = (day: string) => formatDay(day, { month: "short", day: "numeric" });

/** A round number at or above the busiest day, that halves cleanly for the middle gridline. */
function axisTop(max: number): number {
  const step = [2, 4, 6, 8, 10, 20, 30, 40, 60, 80, 100, 200, 400, 1000].find((top) => top >= max);
  return step ?? Math.ceil(max / 1000) * 1000;
}

/** Columns of calls per day, with the calls that booked in green. */
export function CallsPerDay({ days }: { days: DayCount[] }) {
  const [active, setActive] = useState<number | null>(null);
  const top = axisTop(Math.max(...days.map(({ calls }) => calls)));
  const shown = active === null ? null : days[active];

  return (
    <figure>
      <figcaption className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-muted">
        <span className="mr-auto font-medium text-ink">Calls per day</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-accent" />Booked</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#a9b5af]" />Other calls</span>
      </figcaption>

      <div className="relative ml-7 h-36" onPointerLeave={() => setActive(null)}>
        {[1, 0.5, 0].map((share) => (
          <div key={share} className="absolute inset-x-0 border-t border-line" style={{ bottom: `${share * 100}%` }}>
            <span className="absolute -left-7 -top-2 w-5 text-right text-xs tabular-nums text-muted">{top * share}</span>
          </div>
        ))}
        <div className="absolute inset-0 flex">
          {days.map(({ day, calls, booked }, index) => (
            <div
              key={day}
              tabIndex={0}
              role="img"
              aria-label={`${formatDay(day)}: ${calls} calls, ${booked} booked`}
              onPointerEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
              className={`flex h-full flex-1 flex-col items-center justify-end gap-0.5 rounded-sm ${active === index ? "bg-ink/[0.06]" : ""}`}
            >
              {calls > booked ? <span className="w-3/5 max-w-6 rounded-t bg-[#a9b5af]" style={{ height: `${((calls - booked) / top) * 100}%` }} /> : null}
              {booked ? <span className={`w-3/5 max-w-6 bg-accent ${calls > booked ? "" : "rounded-t"}`} style={{ height: `${(booked / top) * 100}%` }} /> : null}
            </div>
          ))}
        </div>
        {shown && active !== null ? (
          <div
            aria-hidden
            className="pointer-events-none absolute -top-3 z-10 whitespace-nowrap rounded-control bg-surface px-3 py-2 text-small shadow-float"
            style={active < days.length / 2 ? { left: `${((active + 1.2) / days.length) * 100}%` } : { right: `${((days.length - active + 0.2) / days.length) * 100}%` }}
          >
            <p className="text-muted">{formatDay(shown.day)}</p>
            <p><strong className="font-semibold">{shown.calls}</strong> {shown.calls === 1 ? "call" : "calls"}</p>
            <p><strong className="font-semibold">{shown.booked}</strong> booked</p>
          </div>
        ) : null}
      </div>
      <div className="ml-7 mt-1.5 flex justify-between text-xs text-muted">
        <span>{short(days[0].day)}</span>
        <span>{short(days[Math.floor(days.length / 2)].day)}</span>
        <span>Today</span>
      </div>

      <details className="mt-3 text-small text-muted">
        <summary className="inline-block cursor-pointer underline underline-offset-2">Show as a table</summary>
        <div className="mt-2 max-h-56 overflow-y-auto">
          <table className="w-full max-w-sm text-left tabular-nums">
            <thead><tr><th className="py-1 font-medium">Day</th><th className="py-1 text-right font-medium">Calls</th><th className="py-1 text-right font-medium">Booked</th></tr></thead>
            <tbody>
              {days.toReversed().map(({ day, calls, booked }) => (
                <tr key={day} className="border-t border-line"><td className="py-1">{formatDay(day)}</td><td className="text-right">{calls}</td><td className="text-right">{booked}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
