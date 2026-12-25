export type Mood = "calm" | "talking" | "worried" | "asleep" | "fallen";

const HEAD = "M60 17c24 0 43 14 43 36 0 21-17 35-42 35-26 0-44-13-44-35 0-21 19-36 43-36Z";

function Face({ mood }: { mood: Mood }) {
  const closed = mood === "asleep";
  return (
    <>
      <g className="fill-coral-dark/25"><ellipse cx="35" cy="64" rx="6" ry="4" /><ellipse cx="85" cy="64" rx="6" ry="4" /></g>
      <g className="stroke-ink" fill="none" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
        {closed ? <path d="M40 54q5 4 10 0M70 54q5 4 10 0" /> : null}
        {mood === "worried" || mood === "fallen" ? <path d="M39 43l9-3M81 43l-9-3" /> : null}
        {mood === "calm" ? <path d="M52 64q8 7 16 0" /> : null}
        {mood === "asleep" ? <path d="M56 66h8" /> : null}
        {mood === "worried" || mood === "fallen" ? <path d="M53 68q3.5-4 7 0t7 0" /> : null}
      </g>
      {closed ? null : <g className="mascot-blink fill-ink"><ellipse cx="45" cy="53" rx="4" ry="5" /><ellipse cx="75" cy="53" rx="4" ry="5" /></g>}
      {mood === "talking" ? <ellipse cx="60" cy="67" rx="6" ry="5" className="mascot-talk fill-ink" /> : null}
    </>
  );
}

function Headset() {
  return (
    <g fill="none" strokeLinecap="round">
      <path d="M16 52C14 24 34 8 60 8s46 16 44 44" className="stroke-ink" strokeWidth="5" />
      <path d="M17 62c1 15 11 21 25 21" className="stroke-ink" strokeWidth="3" />
      <rect x="8" y="42" width="15" height="25" rx="7.5" className="fill-ink" />
      <rect x="97" y="42" width="15" height="25" rx="7.5" className="fill-ink" />
      <circle cx="44" cy="83" r="4" className="fill-ink" />
    </g>
  );
}

/**
 * Sarah as a stack of balanced stones: steady when all is well, leaning when something needs a person.
 * Decorative, so the words beside it must say the same thing.
 */
export function Mascot({ mood = "calm", className = "" }: { mood?: Mood; className?: string }) {
  const head = <><path d={HEAD} className="fill-coral" /><path d="M36 30q9-7 20-7" className="stroke-white/60" fill="none" strokeWidth="4" strokeLinecap="round" /><Headset /><Face mood={mood} /></>;

  if (mood === "fallen") {
    return (
      <svg aria-hidden viewBox="0 0 190 120" className={className}>
        <ellipse cx="142" cy="106" rx="38" ry="12" className="fill-jade" />
        <ellipse cx="140" cy="86" rx="27" ry="10" className="fill-sky" />
        <g transform="translate(0 28) rotate(-24 60 52)">{head}</g>
      </svg>
    );
  }
  return (
    <svg aria-hidden viewBox="0 0 120 124" className={`overflow-visible ${className}`}>
      <ellipse cx="60" cy="111" rx="38" ry="12" className="fill-jade" />
      <ellipse cx={mood === "worried" ? 65 : 59} cy="93" rx="27" ry="10" className="fill-sky" />
      <g transform={mood === "worried" ? "rotate(-9 60 88)" : undefined}>
        <g className={`mascot-head mascot-${mood}`}>{head}</g>
      </g>
      {mood === "asleep" ? <text x="100" y="18" className="fill-muted" fontSize="17" fontWeight="700">z<tspan dx="1" dy="-9" fontSize="12">z</tspan></text> : null}
    </svg>
  );
}
