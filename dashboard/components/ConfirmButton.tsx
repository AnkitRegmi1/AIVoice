"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { Button, type ButtonVariant } from "@/components/Button";

/** A button that asks first. If `onConfirm` throws, the dialog stays open and shows why. */
export function ConfirmButton({ children, label, variant = "quiet", compact, title, body, action, onConfirm }: {
  children: ReactNode;
  /** For buttons whose visible text does not say what they act on. */
  label?: string;
  variant?: ButtonVariant;
  compact?: boolean;
  title: string;
  body: string;
  /** Repeats the verb, such as "Remove document". */
  action: string;
  onConfirm: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      dialog.current?.close();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant={variant} compact={compact} aria-label={label} onClick={() => { setError(null); dialog.current?.showModal(); }}>{children}</Button>
      <dialog ref={dialog} aria-labelledby={titleId} className="m-auto w-[min(26rem,calc(100vw-2rem))] whitespace-normal rounded-panel bg-surface p-5 text-left text-ink shadow-float">
        <h2 id={titleId} className="text-section">{title}</h2>
        <p className="mt-2 text-muted">{body}</p>
        {error ? <p role="alert" className="mt-3 font-medium text-danger">{error}</p> : null}
        <div className="mt-5 flex justify-end gap-2">
          <Button onClick={() => dialog.current?.close()}>Keep it</Button>
          <Button variant="danger" onClick={confirm} disabled={busy}>{busy ? "Working…" : action}</Button>
        </div>
      </dialog>
    </>
  );
}
