import type { Period } from "./business-hours.ts";

/** Start times from `from` to `to`, both included. */
export interface StartWindow {
  from: Date;
  to: Date;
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

/** A few round start times spread across the day, so the assistant has something concrete to offer. */
export function suggestStarts(windows: StartWindow[], { stepMs = 30 * 60_000, limit = 4 } = {}): Date[] {
  const starts: Date[] = [];
  for (const { from, to } of windows) {
    for (let t = Math.ceil(from.getTime() / stepMs) * stepMs; t <= to.getTime(); t += stepMs) starts.push(new Date(t));
  }
  if (starts.length <= limit) return starts;
  return Array.from({ length: limit }, (_, i) => starts[Math.round((i * (starts.length - 1)) / (limit - 1))]!);
}
