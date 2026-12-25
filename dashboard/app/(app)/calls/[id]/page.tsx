import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Badge } from "@/components/Badge";
import { PageHeader } from "@/components/PageHeader";
import { Panel } from "@/components/Panel";
import { getAppointmentsFromCall } from "@/features/calendar/appointments";
import { CALL_STATES, describeEnding, describeWithoutSummary } from "@/features/calls/call-state";
import { Conversation } from "@/features/calls/Conversation";
import { getCall, type CallEvent } from "@/features/calls/queries";
import { getTimeZone } from "@/features/settings/queries";
import { requireUser } from "@/lib/auth/current-user";
import { dayKey, formatDateTime, formatLength, formatPhone, formatSeconds } from "@/lib/format";

export const metadata: Metadata = { title: "Call" };

const MAX_ID = 2_147_483_647;

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function measure(events: CallEvent[]) {
  const simulated = events.some(({ type, data }) => type === "call_started" && data.model === "simulated");
  const cost = events.find(({ type }) => type === "call_ended")?.data.estimatedCostUsd;
  return {
    simulated,
    replyMs: median(events.filter(({ type }) => type === "reply_started").map(({ data }) => Number(data.afterSpeechMs))),
    cost: typeof cost === "number" ? cost : null,
  };
}

export default async function CallPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1 || id > MAX_ID) notFound();
  const { tenantId } = await requireUser(`/calls/${id}`);
  const [call, appointments, timeZone] = await Promise.all([
    getCall(tenantId, id), getAppointmentsFromCall(tenantId, id), getTimeZone(tenantId),
  ]);
  if (!call) notFound();

  const { label, tone } = CALL_STATES[call.state];
  const { simulated, replyMs, cost } = measure(call.events);
  const name = call.caller_name && call.caller_name !== "Unknown" ? call.caller_name : null;
  const phone = call.caller_phone ? formatPhone(call.caller_phone) : "Number withheld";
  const facts: [string, ReactNode][] = [
    ["Ended", describeEnding(call)],
    ["Length", call.duration_ms === null ? "Not recorded" : formatLength(call.duration_ms)],
    ["Usual reply time", simulated ? "Demo call, not measured" : replyMs === null ? "Not recorded" : formatSeconds(replyMs)],
    ["Estimated AI cost", cost === null ? "Not recorded" : `$${cost.toFixed(3)}`],
  ];

  return (
    <>
      <Link href="/calls" className="mb-3 inline-flex min-h-8 items-center gap-1.5 text-muted hover:text-ink">
        <ArrowLeft aria-hidden size={15} /> All calls
      </Link>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">{name ?? phone}<Badge tone={tone}>{label}</Badge></span>}>
        {name ? `${phone} · ` : ""}{formatDateTime(call.created_at, timeZone)}
      </PageHeader>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="space-y-5">
          <Panel title="Summary">
            <p className="px-4 py-4 leading-6 sm:px-5">{call.summary ?? describeWithoutSummary(call)}</p>
          </Panel>
          <Conversation events={call.events} />
        </div>

        <div className="space-y-5">
          {appointments.map((appointment) => (
            <Panel key={appointment.id} title="Booked in this call">
              <div className="px-4 py-4 sm:px-5">
                <p className={`font-medium ${appointment.status === "cancelled" ? "line-through" : ""}`}>{formatDateTime(appointment.scheduled_at, timeZone)}</p>
                <p className="text-muted">{appointment.caller_name}</p>
                {appointment.status === "cancelled" ? <p className="mt-1 text-muted">Cancelled since</p> : (
                  <Link href={`/calendar?day=${dayKey(appointment.scheduled_at, timeZone)}`} className="mt-2 inline-block font-medium underline underline-offset-2">Open in calendar</Link>
                )}
              </div>
            </Panel>
          ))}
          <Panel title="Details">
            <dl className="space-y-3 px-4 py-4 sm:px-5">
              {facts.map(([term, value]) => (
                <div key={term}><dt className="text-small text-muted">{term}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          </Panel>
        </div>
      </div>
    </>
  );
}
