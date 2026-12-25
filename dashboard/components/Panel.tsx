import type { ReactNode } from "react";
import { Mascot, type Mood } from "@/components/Mascot";

/** A titled box. Content that should touch the edges, such as rows, goes in directly; pad anything else. */
export function Panel({ title, action, children, className = "" }: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel overflow-hidden ${className}`}>
      {title ? (
        <header className="-mb-1 flex items-center justify-between gap-4 px-4 pt-3.5 sm:px-5">
          <h2 className="text-section">{title}</h2>
          {action}
        </header>
      ) : null}
      {children}
    </section>
  );
}

export function EmptyState({ children, mood }: { children: ReactNode; mood?: Mood }) {
  return (
    <div className="flex items-center gap-5 px-4 py-7 text-muted sm:px-5">
      {mood ? <Mascot mood={mood} className="h-16 shrink-0" /> : null}
      <p className="max-w-prose">{children}</p>
    </div>
  );
}
