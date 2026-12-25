export interface TimingStats {
  samples: number;
  medianMs: number | null;
  p95Ms: number | null;
  maxMs: number | null;
}

export function timingStats(values: number[]): TimingStats {
  if (values.some(value => !Number.isFinite(value) || value < 0)) throw new Error("Durations must be finite and non-negative");
  if (!values.length) return { samples: 0, medianMs: null, p95Ms: null, maxMs: null };
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const at = (index: number) => sorted[index]!; // Never out of range: the list is not empty.
  return {
    samples: sorted.length,
    medianMs: sorted.length % 2 ? at(middle) : (at(middle - 1) + at(middle)) / 2,
    p95Ms: at(Math.ceil(sorted.length * 0.95) - 1),
    maxMs: at(sorted.length - 1),
  };
}
