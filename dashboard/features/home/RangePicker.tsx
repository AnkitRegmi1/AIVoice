"use client";

import { CalendarDays, ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";

export function RangePicker({ value, ranges }: { value: number; ranges: readonly number[] }) {
  const router = useRouter();
  return (
    <label className="relative flex items-center">
      <span className="sr-only">Period</span>
      <CalendarDays aria-hidden size={14} strokeWidth={1.75} className="pointer-events-none absolute left-2.5" />
      <select
        value={value}
        onChange={(event) => router.push(event.target.value === String(ranges[0]) ? "/" : `/?days=${event.target.value}`, { scroll: false })}
        className="min-h-10 cursor-pointer appearance-none rounded-[10px] border border-line bg-surface pl-8 pr-8 font-medium shadow-card transition-colors hover:bg-canvas sm:min-h-8"
      >
        {ranges.map((days) => <option key={days} value={days}>Last {days} days</option>)}
      </select>
      <ChevronDown aria-hidden size={14} className="pointer-events-none absolute right-2.5 text-muted" />
    </label>
  );
}
