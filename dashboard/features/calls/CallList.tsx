import Link from "next/link";
import { Badge } from "@/components/Badge";
import { CALL_STATES, describeWithoutSummary } from "@/features/calls/call-state";
import type { Call } from "@/features/calls/queries";
import { formatLength, formatNearby, formatPhone } from "@/lib/format";

export function CallList({ calls, today, timeZone }: { calls: Call[]; today: string; timeZone: string }) {
  return (
    <ul className="divide-y divide-line">
      {calls.map((call) => {
        const { label, tone } = CALL_STATES[call.state];
        const name = call.caller_name && call.caller_name !== "Unknown" ? call.caller_name : null;
        const phone = call.caller_phone ? formatPhone(call.caller_phone) : null;
        return (
          <li key={call.id}>
            <Link
              href={`/calls/${call.id}`}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors -outline-offset-2 hover:bg-canvas sm:px-5 md:grid-cols-[11rem_minmax(0,1fr)_6.5rem_8.5rem]"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{name ?? phone ?? "Number withheld"}</span>
                {name && phone ? <span className="block text-small tabular-nums text-muted">{phone}</span> : null}
              </span>
              <span className="order-last col-span-2 line-clamp-2 text-muted md:order-none md:col-span-1 md:line-clamp-1">
                {call.summary ?? describeWithoutSummary(call)}
              </span>
              <span className="justify-self-end md:justify-self-start"><Badge tone={tone}>{label}</Badge></span>
              <span className="order-last col-span-2 text-small tabular-nums text-muted md:order-none md:col-span-1 md:text-right">
                {formatNearby(call.created_at, today, timeZone)}
                {call.duration_ms !== null ? <span className="md:block"><span className="md:hidden"> · </span>{formatLength(call.duration_ms)}</span> : null}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
