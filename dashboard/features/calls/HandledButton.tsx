"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/Button";
import { request } from "@/lib/request";

/** Marks a call as dealt with, or undoes that. */
export function HandledButton({ id, handled = false, name }: { id: number; handled?: boolean; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change() {
    setBusy(true);
    setError(null);
    try {
      await request(`/api/calls/${id}/handled`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ handled: !handled }),
      });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="flex flex-wrap items-center justify-end gap-2">
      {error ? <span role="alert" className="text-small font-medium text-danger">{error}</span> : null}
      <Button onClick={change} disabled={busy} aria-label={handled ? `Undo: ${name} is not dealt with` : `Mark ${name} as dealt with`}>
        {handled ? "Undo" : <><Check aria-hidden size={16} /> Dealt with</>}
      </Button>
    </span>
  );
}
