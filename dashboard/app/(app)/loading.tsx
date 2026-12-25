export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse">
      <div className="h-7 w-48 rounded-control bg-ink/10" />
      <div className="mt-2 h-4 w-72 max-w-full rounded-control bg-ink/5" />
      <div className="panel mt-6 divide-y divide-line">
        {Array.from({ length: 6 }, (_, row) => (
          <div key={row} className="flex items-center gap-4 px-5 py-4">
            <div className="h-4 w-32 rounded bg-ink/10" />
            <div className="h-4 flex-1 rounded bg-ink/5" />
          </div>
        ))}
      </div>
    </div>
  );
}
