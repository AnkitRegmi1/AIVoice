"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatDay } from "@/lib/format";

export interface VolumeDay {
  /** YYYY-MM-DD at the business */
  day: string;
  calls: number;
  booked: number;
  /** Calls outside opening hours. Null when no hours are set. */
  closed: number | null;
}

const short = (day: string) => formatDay(day, { month: "short", day: "numeric" });
const TARGET_BARS = 90;
const LABELS = 8;

/** A round number at or above the busiest day, that halves cleanly for the middle gridline. */
function axisTop(max: number): number {
  const step = [2, 4, 6, 8, 10, 20, 30, 40, 60, 80, 100, 200, 400, 1000].find((top) => top >= max);
  return step ?? Math.ceil(max / 1000) * 1000;
}

/** Thin bars as tall as the day's calls, with a line for those that booked and one for those outside opening hours. */
export function CallVolume({ days }: { days: VolumeDay[] }) {
  const [active, setActive] = useState<number | null>(null);
  const count = days.length;
  const top = axisTop(Math.max(...days.map(({ calls }) => calls)));
  const barsPerDay = Math.max(1, Math.round(TARGET_BARS / count));
  const labelEvery = Math.ceil(count / LABELS);
  const shown = active === null ? null : days[active];
  const x = (index: number) => ((index + 0.5) / count) * 100;
  const y = (value: number) => 100 - (value / top) * 100;

  const series = [
    { name: "Booked", stroke: "stroke-accent", fill: "bg-accent", values: days.map(({ booked }) => booked) },
    ...(days[0].closed === null ? [] : [{ name: "While closed", stroke: "stroke-coral-line", fill: "bg-coral-line", values: days.map(({ closed }) => closed ?? 0) }]),
  ];
  const describe = ({ day, calls, booked, closed }: VolumeDay) =>
    `${formatDay(day)}: ${calls} ${calls === 1 ? "call" : "calls"}, ${booked} booked${closed === null ? "" : `, ${closed} while closed`}`;

  function point(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    setActive(Math.min(count - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * count))));
  }

  function step(event: KeyboardEvent) {
    const from = active ?? count - 1;
    const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: count - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    setActive(Math.min(count - 1, Math.max(0, to)));
  }

  return (
    <figure>
      <div className="relative ml-7 h-44">
        {[1, 0.5, 0].map((share) => (
          <div key={share} className="absolute inset-x-0 border-t border-line" style={{ bottom: `${share * 100}%` }}>
            <span className="absolute -left-7 -top-2 w-5 text-right text-xs tabular-nums text-muted">{top * share}</span>
          </div>
        ))}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Day"
          aria-valuemin={1}
          aria-valuemax={count}
          aria-valuenow={(active ?? count - 1) + 1}
          aria-valuetext={describe(days[active ?? count - 1])}
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={() => setActive(null)}
          onFocus={() => setActive((current) => current ?? count - 1)}
          onBlur={() => setActive(null)}
          onKeyDown={step}
          className="absolute inset-0"
        >
          <div className="flex h-full items-end">
            {days.map(({ day, calls }, index) => (
              <div key={day} className="flex min-w-0 flex-1 items-end" style={{ height: `${(calls / top) * 100}%` }}>
                {Array.from({ length: barsPerDay }, (_, bar) => (
                  <span key={bar} className={`flex h-full min-w-0 flex-1 justify-center ${bar % 2 ? "max-sm:hidden" : ""}`}>
                    <span className={`h-full w-2/5 min-w-px rounded-t-[1px] ${active === index ? "bg-ink/70" : "bg-ink/[0.13]"}`} />
                  </span>
                ))}
              </div>
            ))}
          </div>
          <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
            {active === null ? null : <path d={`M${x(active)} 0V100`} className="stroke-ink" strokeWidth="1.5" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />}
            {series.map(({ name, stroke, values }) => (
              <path key={name} d={`M${values.map((value, index) => `${x(index)} ${y(value)}`).join("L")}`} fill="none" className={stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            ))}
          </svg>
          {active === null ? null : series.map(({ name, fill, values }) => (
            <span key={name} aria-hidden className={`absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface ${fill}`} style={{ left: `${x(active)}%`, top: `${y(values[active])}%` }} />
          ))}
        </div>
        {shown && active !== null ? (
          <div
            aria-hidden
            className="pointer-events-none absolute top-1 z-10 w-36 rounded-xl border border-line bg-surface px-3 py-2 text-small shadow-float"
            style={active < count / 2 ? { left: `calc(${x(active)}% + 12px)` } : { right: `calc(${100 - x(active)}% + 12px)` }}
          >
            <p className="mb-1 font-medium">{short(shown.day)}</p>
            <p className="flex items-center gap-1.5 text-muted"><span className="h-2 w-2 rounded-full bg-ink/70" />Calls<strong className="ml-auto font-medium tabular-nums text-ink">{shown.calls}</strong></p>
            {series.map(({ name, fill, values }) => (
              <p key={name} className="flex items-center gap-1.5 text-muted"><span className={`h-2 w-2 rounded-full ${fill}`} />{name}<strong className="ml-auto font-medium tabular-nums text-ink">{values[active]}</strong></p>
            ))}
          </div>
        ) : null}
      </div>

      <div aria-hidden className="relative ml-7 mt-2 h-4 text-xs text-muted">
        {days.map(({ day }, index) => ((count - 1 - index) % labelEvery === 0 ? (
          <span key={day} className={`absolute -translate-x-1/2 whitespace-nowrap ${((count - 1 - index) / labelEvery) % 2 ? "max-sm:hidden" : ""}`} style={{ left: `${x(index)}%` }}>{short(day)}</span>
        ) : null))}
      </div>

      <figcaption className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-small text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-ink/20" />All calls</span>
        {series.map(({ name, fill }) => <span key={name} className="flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${fill}`} />{name}</span>)}
      </figcaption>

      <details className="mt-2 text-small text-muted">
        <summary className="inline-block cursor-pointer hover:text-ink">Show as a table</summary>
        <div className="mt-2 max-h-56 overflow-y-auto">
          <table className="w-full max-w-md text-left tabular-nums">
            <thead><tr><th className="py-1 font-medium">Day</th>{["Calls", ...series.map(({ name }) => name)].map((name) => <th key={name} className="py-1 text-right font-medium">{name}</th>)}</tr></thead>
            <tbody>
              {days.map((_, index) => count - 1 - index).map((index) => (
                <tr key={days[index].day} className="border-t border-line">
                  <td className="py-1">{formatDay(days[index].day)}</td>
                  <td className="text-right">{days[index].calls}</td>
                  {series.map(({ name, values }) => <td key={name} className="text-right">{values[index]}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
