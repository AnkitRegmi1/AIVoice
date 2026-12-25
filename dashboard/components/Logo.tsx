export function Logo() {
  return (
    <span className="flex items-center gap-2 font-semibold">
      <svg aria-hidden viewBox="0 0 32 32" className="h-6 w-6">
        <rect width="32" height="32" rx="9" className="fill-ink" />
        <path d="M9 10h14M16 10v13" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" />
      </svg>
      Tranquil AI
    </span>
  );
}
