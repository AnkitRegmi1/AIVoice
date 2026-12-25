import type { Period } from "./business-hours.ts";

/** Start times from `from` to `to`, both included. */
export interface StartWindow {
  from: Date;
  to: Date;
}

/** The time covered by both lists. */
export function intersect(a: Period[], b: Period[]): Period[] {
  return a.flatMap((x) => b.flatMap((y) => {
    const start = x.start > y.start ? x.start : y.start;
    const end = x.end < y.end ? x.end : y.end;
    return start < end ? [{ start, end }] : [];
  }));
}

/**
 * Ranges of start times that fit an appointment: open periods, minus busy periods, minus the past.
 * Windows are inclusive at both ends: the last start still finishes by closing time.
 */
export function openStartWindows({ open, busy, durationMs, notBefore }: {
  open: Period[];
  busy: Period[];
  durationMs: number;
  notBefore: Date;
}): StartWindow[] {
  const sortedBusy = [...busy].sort((a, b) => a.start.getTime() - b.start.getTime());
  const windows: StartWindow[] = [];
  for (const period of open) {
    let cursor = Math.max(period.start.getTime(), notBefore.getTime());
    const close = period.end.getTime();
    const addGapUntil = (gapEnd: number) => {
      if (gapEnd - cursor >= durationMs) windows.push({ from: new Date(cursor), to: new Date(gapEnd - durationMs) });
    };
    for (const block of sortedBusy) {
      if (block.end.getTime() <= cursor || block.start.getTime() >= close) continue;
      addGapUntil(block.start.getTime());
      cursor = Math.max(cursor, block.end.getTime());
    }
    addGapUntil(close);
  }
  return windows;
}

/** Start times that suit at least one of several people, with overlapping windows joined. */
export function mergeWindows(windows: StartWindow[]): StartWindow[] {
  const merged: StartWindow[] = [];
  for (const { from, to } of [...windows].sort((a, b) => a.from.getTime() - b.from.getTime())) {
    const last = merged.at(-1);
    if (last && from <= last.to) last.to = to > last.to ? to : last.to;
    else merged.push({ from, to });
  }
  return merged;
}

/** A few round start times spread across the day, so the assistant has something concrete to offer. */
export function suggestStarts(windows: StartWindow[], { stepMs = 30 * 60_000, limit = 4 } = {}): Date[] {
  const starts: Date[] = [];
  for (const { from, to } of windows) {
    for (let t = Math.ceil(from.getTime() / stepMs) * stepMs; t <= to.getTime(); t += stepMs) starts.push(new Date(t));
  }
  if (starts.length <= limit) return starts;
  return Array.from({ length: limit }, (_, i) => starts[Math.round((i * (starts.length - 1)) / (limit - 1))]!);
}
