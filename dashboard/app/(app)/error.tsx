"use client";

import { Button } from "@/components/Button";
import { Mascot } from "@/components/Mascot";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center px-4 py-16 text-center">
      <Mascot mood="worried" className="h-28" />
      <h1 className="mt-6 text-title">This page could not be loaded</h1>
      <p className="mt-1 max-w-md text-muted">The database may be unreachable. Nothing has been lost. Try again in a moment.</p>
      <Button variant="primary" className="mt-5" onClick={reset}>Try again</Button>
    </div>
  );
}
