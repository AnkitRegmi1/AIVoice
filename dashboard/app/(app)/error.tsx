"use client";

import { Button } from "@/components/Button";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="panel p-5">
      <h1 className="text-section">This page could not be loaded</h1>
      <p className="mt-1 text-muted">The database may be unreachable. Nothing has been lost. Try again in a moment.</p>
      <Button variant="primary" className="mt-4" onClick={reset}>Try again</Button>
    </div>
  );
}
