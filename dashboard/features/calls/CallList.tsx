import { Clock, Phone } from "lucide-react";
import Link from "next/link";
import { Badge, type Tone } from "@/components/Badge";
import { IconTile } from "@/components/IconTile";
import { CALL_STATES, describeWithoutSummary } from "@/features/calls/call-state";
import type { Call } from "@/features/calls/queries";
import { formatDuration, formatNearby, formatPhone } from "@/lib/format";

/** One badge per row, so the most useful fact wins. The call's own page shows its outcome too. */
function badgeFor(call: Call): { label: string; tone: Tone } {
  if (call.needs_attention && call.staff_request) return { label: "Call back", tone: "warn" };
  if (call.handled_at) return { label: "Dealt with", tone: "neutral" };
  return CALL_STATES[call.state];
}

export function CallList({ calls, today, timeZone }: { calls: Call[]; today: string; timeZone: string }) {
  return (
    <ul className="divide-y divide-line">
      {calls.map((call) => {
        const { label, tone } = badgeFor(call);
        const name = call.caller_name && call.caller_name !== "Unknown" ? call.caller_name : null;
        const phone = call.caller_phone ? formatPhone(call.caller_phone) : null;
        return (
          <li key={call.id}>
            <Link
              href={`/calls/${call.id}`}
              className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2.5 transition-colors -outline-offset-2 hover:bg-canvas sm:px-5 md:grid-cols-[auto_minmax(0,1fr)_7rem_8.5rem]"
            >
              <span className="max-md:self-start"><IconTile icon={Phone} /></span>
              <span className="min-w-0">
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="truncate font-medium">{name ?? phone ?? "Number withheld"}</span>
                  {name && phone ? <span className="shrink-0 text-small tabular-nums text-muted max-sm:hidden">{phone}</span> : null}
                </span>
                <span className="line-clamp-2 text-small text-muted md:line-clamp-1">
                  {call.needs_attention && call.staff_request ? `Asked for a person: ${call.staff_request}` : call.summary ?? describeWithoutSummary(call)}
                </span>
                <span className="block text-small tabular-nums text-muted md:hidden">
                  {formatNearby(call.created_at, today, timeZone)}{call.duration_ms !== null ? ` · ${formatDuration(call.duration_ms)}` : ""}
                </span>
              </span>
              <span className="self-start md:self-center"><Badge tone={tone}>{label}</Badge></span>
              <span className="hidden text-small tabular-nums text-muted md:block">
                {call.duration_ms !== null ? <span className="flex items-center gap-1.5 text-body text-ink"><Clock aria-hidden size={13} strokeWidth={1.75} />{formatDuration(call.duration_ms)}</span> : null}
                {formatNearby(call.created_at, today, timeZone)}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
