import type { ReactNode } from "react";

/** One part of the Settings page: what it is for on the left, its fields on the right. */
export function Section({ id, title, description, children }: { id: string; title: string; description: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="grid max-w-5xl scroll-mt-20 gap-x-10 gap-y-4 border-t border-line py-7 first:border-t-0 first:pt-0 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <div>
        <h2 id={`${id}-title`} className="text-section">{title}</h2>
        <p className="mt-1 max-w-prose text-muted">{description}</p>
      </div>
      <div className="min-w-0 space-y-5">{children}</div>
    </section>
  );
}

export function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-medium">{label}</label>
      {children}
      {hint ? <p id={`${id}-hint`} className="mt-1.5 text-small text-muted">{hint}</p> : null}
    </div>
  );
}
