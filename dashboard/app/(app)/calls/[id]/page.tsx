import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Badge } from "@/components/Badge";
import { PageHeader } from "@/components/PageHeader";
import { Panel } from "@/components/Panel";
import { getAppointmentsFromCall, type Appointment } from "@/features/calendar/appointments";
import { describeBooking } from "@/features/calendar/describe-booking";
import { CALL_STATES, describeEnding, describeWithoutSummary } from "@/features/calls/call-state";
import { Conversation } from "@/features/calls/Conversation";
import { HandledButton } from "@/features/calls/HandledButton";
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

function describeText({ text_state: state, text_error: error }: Appointment): string | null {
  if (state === "failed") return `The customer did not get the text. ${error ?? ""}`;
  if (state === "delivered") return "The customer got a text about this.";
  if (state === "sent" || state === "pending") return "A text to the customer is on its way.";
  return null;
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
      <PageHeader back={{ href: "/calls", label: "All calls" }} title={<span className="flex flex-wrap items-center gap-3">{name ?? phone}<Badge tone={tone}>{label}</Badge></span>}>
        {name ? `${phone} · ` : ""}{formatDateTime(call.created_at, timeZone)}
      </PageHeader>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="space-y-5">
          {call.needs_attention || call.handled_at || call.staff_request ? (
            <section className={`panel flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5 ${call.needs_attention ? "bg-warn-soft" : ""}`}>
              <div className="min-w-0">
                <h2 className="text-section">{call.staff_request ? "Asked for a person" : call.needs_attention ? "Needs a look" : "Dealt with"}</h2>
                {call.staff_request ? <p className="mt-1">{call.staff_request}</p> : null}
                {call.callback_phone ? <p className="mt-1">Call back on <a href={`tel:${call.callback_phone}`} className="font-medium tabular-nums underline underline-offset-2">{formatPhone(call.callback_phone)}</a></p> : null}
                {call.handled_at ? <p className="mt-1 text-muted">Dealt with by {call.handled_by}, {formatDateTime(call.handled_at, timeZone)}</p> : null}
              </div>
              <HandledButton id={call.id} handled={call.handled_at !== null} name={`the call with ${name ?? phone}`} />
            </section>
          ) : null}
          <Panel title="Summary">
            <p className="px-4 py-4 leading-6 sm:px-5">{call.summary ?? describeWithoutSummary(call)}</p>
          </Panel>
          <Conversation events={call.events} deleted={call.transcript_deleted_at !== null} />
        </div>

        <div className="space-y-5">
          {appointments.map((appointment) => (
            <Panel key={appointment.id} title="Booked in this call">
              <div className="px-4 py-4 sm:px-5">
                <p className={`font-medium ${appointment.status === "cancelled" ? "line-through" : ""}`}>{formatDateTime(appointment.scheduled_at, timeZone)}</p>
                <p className="text-muted">{appointment.caller_name}</p>
                <p className="text-muted">{describeBooking(appointment)}</p>
                {describeText(appointment) ? <p className={`mt-1 text-small ${appointment.text_state === "failed" ? "text-warn" : "text-muted"}`}>{describeText(appointment)}</p> : null}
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
