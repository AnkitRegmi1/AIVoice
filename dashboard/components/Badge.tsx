import type { ReactNode } from "react";

const TONES = {
  accent: "bg-accent-soft text-accent-dark",
  neutral: "bg-ink/[0.06] text-muted",
  google: "bg-google-soft text-google",
  warn: "bg-warn-soft text-warn",
  danger: "bg-danger-soft text-danger",
};

export type Tone = keyof typeof TONES;

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex whitespace-nowrap rounded-md px-2 py-0.5 text-small font-medium ${TONES[tone]}`}>{children}</span>;
}
