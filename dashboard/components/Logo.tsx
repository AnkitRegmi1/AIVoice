export function LogoMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 32 32" className={className}>
      <rect width="32" height="32" rx="9" className="fill-ink" />
      <ellipse cx="16" cy="25" rx="8.5" ry="2.8" className="fill-jade" />
      <ellipse cx="15.6" cy="20" rx="6" ry="2.4" className="fill-sky" />
      <ellipse cx="16" cy="11.6" rx="7.8" ry="6.2" className="fill-coral" />
      <circle cx="13" cy="11.6" r="1.1" className="fill-ink" />
      <circle cx="19" cy="11.6" r="1.1" className="fill-ink" />
    </svg>
  );
}

export function Logo() {
  return <span className="flex items-center gap-2.5 text-section"><LogoMark />Tranquil AI</span>;
}
