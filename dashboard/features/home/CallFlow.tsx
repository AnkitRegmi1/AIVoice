import { BookOpenText, CalendarCheck2, CalendarClock, CalendarDays, Clock, MessageCircle, Phone, PhoneMissed, TriangleAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Mascot, type Mood } from "@/components/Mascot";

export interface FlowNode {
  title: string;
  detail: string;
  href: string;
  icon: LucideIcon;
  count?: number;
  /** What is wrong and should be fixed. */
  issue?: string;
}

export const FLOW_ICONS = {
  phone: Phone, hours: Clock, knowledge: BookOpenText, calendar: CalendarDays,
  booked: CalendarCheck2, changed: CalendarClock, noBooking: MessageCircle, cutShort: PhoneMissed,
};

function Node({ node: { title, detail, href, icon: Icon, count, issue }, side }: { node: FlowNode; side: "in" | "out" }) {
  return (
    <li className="relative flex items-center md:py-1.5">
      <Link href={href} className="flex min-w-0 flex-1 flex-col justify-center rounded-panel border border-line bg-surface px-3.5 py-3 shadow-card transition-colors hover:border-control">
        <span className="flex items-center gap-2.5 border-b border-line pb-2">
          <Icon aria-hidden size={15} strokeWidth={1.75} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate text-section">{title}</span>
          {count === undefined ? null : <span className="text-section font-semibold tabular-nums">{count.toLocaleString("en-US")}</span>}
        </span>
        <span className="mt-2 block text-small text-muted">{detail}</span>
        {issue ? (
          <span className="mt-2.5 flex items-center justify-center gap-1.5 rounded-md bg-danger-soft px-2 py-1 text-[0.6875rem] font-medium text-danger">
            <TriangleAlert aria-hidden size={12} className="shrink-0" />{issue}
          </span>
        ) : null}
      </Link>
      <span aria-hidden className={`absolute top-1/2 hidden h-2.5 w-2.5 -translate-y-1/2 rounded-full border-[1.5px] border-control bg-surface md:block ${side === "in" ? "-right-[5px]" : "-left-[5px]"}`} />
    </li>
  );
}

/** Dashed lines from the middle of each node to Sarah. The rows are equally tall, so their middles are known. */
function Connectors({ rows, side, live }: { rows: number; side: "in" | "out"; live: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className={`absolute inset-y-0 h-full w-1/2 ${side === "in" ? "left-0" : "right-0"}`}>
      {Array.from({ length: rows }, (_, row) => {
        const y = ((row + 0.5) / rows) * 100;
        const path = side === "in" ? `M0 ${y}C55 ${y} 45 50 100 50` : `M0 50C55 50 45 ${y} 100 ${y}`;
        return <path key={row} d={path} fill="none" vectorEffect="non-scaling-stroke" strokeWidth="1.5" strokeDasharray="5 5" className={live ? "flow-live stroke-coral-line" : "stroke-control"} />;
      })}
    </svg>
  );
}

function Column({ title, nodes, side, className }: { title: string; nodes: FlowNode[]; side: "in" | "out"; className: string }) {
  return (
    <div className={`flex min-w-0 flex-col ${className}`}>
      <h3 className="mb-2 text-small font-medium text-muted md:mb-0 md:h-7 md:text-center">
        <span className="rounded-md bg-surface px-2 py-0.5 max-md:pl-0">{title}</span>
      </h3>
      <ul className="grid flex-1 gap-2.5 md:auto-rows-fr md:gap-0">{nodes.map((node) => <Node key={node.title} node={node} side={side} />)}</ul>
    </div>
  );
}

/** What Sarah works with, and what became of the calls she took. */
export function CallFlow({ inputs, outcomes, total, mood }: { inputs: FlowNode[]; outcomes: FlowNode[]; total: number; mood: Mood }) {
  const live = mood === "talking";
  return (
    <div className="raked grid gap-6 p-4 sm:p-6 md:grid-cols-[minmax(0,15rem)_minmax(12rem,1fr)_minmax(0,15rem)] md:min-h-[min(44rem,calc(100dvh-9.5rem))] lg:px-10 lg:py-8 md:gap-0">
      <Column title="What Sarah uses" nodes={inputs} side="in" className="order-3 md:order-none" />
      <div className="relative order-1 flex items-center justify-center md:order-none md:mt-7">
        <div className="hidden md:block"><Connectors rows={inputs.length} side="in" live={live} /><Connectors rows={outcomes.length} side="out" live={live} /></div>
        <div className="relative flex h-44 w-44 flex-col items-center justify-center rounded-full bg-surface shadow-[0_0_0_1px_#ffd9cb,0_0_0_9px_#ffffff,0_0_0_10px_#ffe4da,0_0_0_19px_#ffffff,0_0_0_20px_#ffefe8] md:h-36 md:w-36">
          <Mascot mood={mood} className="h-[5.25rem]" />
          <p className="mt-1.5 text-center leading-4">
            <strong className="block font-semibold tabular-nums">{total.toLocaleString("en-US")} {total === 1 ? "call" : "calls"}</strong>
            <span className="text-xs text-muted">{live ? "On the phone" : "Last 30 days"}</span>
          </p>
        </div>
      </div>
      <Column title="How calls ended" nodes={outcomes} side="out" className="order-2 md:order-none" />
    </div>
  );
}
