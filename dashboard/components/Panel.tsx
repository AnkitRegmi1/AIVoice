import type { ReactNode } from "react";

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
        <header className="flex min-h-12 items-center justify-between gap-4 border-b border-line px-4 py-2 sm:px-5">
          <h2 className="text-section">{title}</h2>
          {action}
        </header>
      ) : null}
      {children}
    </section>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="max-w-prose px-4 py-8 text-muted sm:px-5">{children}</p>;
}
