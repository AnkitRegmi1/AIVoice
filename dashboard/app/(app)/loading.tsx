export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse">
      <div className="-mx-4 mb-5 flex h-14 items-center border-b border-line px-4 sm:-mx-6 sm:px-6"><div className="h-4 w-40 rounded bg-ink/10" /></div>
      <div className="panel divide-y divide-line">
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
