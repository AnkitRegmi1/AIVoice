"use client";

import { CalendarCheck2, CalendarClock, CalendarSearch, CalendarX2, Check, FileSearch, MessageSquare, TriangleAlert, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { describeAction, type ActionKind } from "@/features/calls/describe-action";
import type { CallEvent } from "@/features/calls/queries";
import { formatDuration, formatSeconds } from "@/lib/format";

/** Above this, a pause is long enough for callers to wonder whether anyone is there. */
const SLOW_REPLY_MS = 2_000;

const ACTIONS: Record<ActionKind, { icon: LucideIcon; className: string }> = {
  booked: { icon: CalendarCheck2, className: "font-medium text-accent-dark" },
  changed: { icon: CalendarClock, className: "font-medium text-ink" },
  calendar: { icon: CalendarSearch, className: "text-muted" },
  documents: { icon: FileSearch, className: "text-muted" },
  message: { icon: MessageSquare, className: "font-medium text-ink" },
  refused: { icon: CalendarX2, className: "text-warn" },
  failed: { icon: TriangleAlert, className: "font-medium text-danger" },
  routine: { icon: Check, className: "text-muted" },
};

function Line({ speaker, children }: { speaker: "Caller" | "Sarah"; children: ReactNode }) {
  return (
    <div className={`rounded-control px-3.5 py-2.5 ${speaker === "Sarah" ? "bg-canvas" : "border border-line"}`}>
      <p className="text-small font-semibold text-muted">{speaker}</p>
      <p className="mt-0.5 leading-6">{children}</p>
    </div>
  );
}

function ActionLine({ data, technical }: { data: CallEvent["data"]; technical: boolean }) {
  const { kind, text } = describeAction(data);
  const { icon: Icon, className } = ACTIONS[kind];
  return (
    <div className="px-3.5 py-1">
      <p className={`flex items-start gap-2 ${className}`}><Icon aria-hidden size={16} className="mt-0.5 shrink-0" />{text}</p>
      {technical ? (
        <details className="ml-6 mt-1 text-small text-muted">
          <summary className="cursor-pointer underline underline-offset-2">{String(data.name)}, {String(data.durationMs)} ms</summary>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-control bg-canvas p-3 text-xs">
            {JSON.stringify({ arguments: data.args, result: data.output, error: data.error }, null, 2)}
          </pre>
        </details>
      ) : null}
    </div>
  );
}

const Note = ({ children, warn = false }: { children: ReactNode; warn?: boolean }) => (
  <p className={`px-3.5 py-1 text-small ${warn ? "text-warn" : "text-muted"}`}>{children}</p>
);

/** Null for events that only matter with technical details on. */
function renderEvent({ type, data }: CallEvent, technical: boolean): ReactNode {
  switch (type) {
    case "caller_said": return <Line speaker="Caller">{String(data.text)}</Line>;
    case "assistant_said": return <Line speaker="Sarah">{String(data.text)}</Line>;
    case "tool_call":
      return technical || describeAction(data).kind !== "routine" ? <ActionLine data={data} technical={technical} /> : null;
    case "reply_started": {
      const delay = Number(data.afterSpeechMs);
      if (delay > SLOW_REPLY_MS) return <Note warn>The caller waited {formatSeconds(delay)} for this reply</Note>;
      return technical ? <Note>Replied after {formatSeconds(delay)}</Note> : null;
    }
    case "response_failed": return <Note warn>The AI failed to respond and was asked again</Note>;
    case "interruption": return technical ? <Note>The caller spoke over Sarah, who stopped to listen</Note> : null;
    case "call_started": return technical ? <Note>Connected to {String(data.model)}</Note> : null;
    case "call_ended": return technical ? <Note>Call ended ({String(data.reason).replaceAll("_", " ")})</Note> : null;
    default: return technical ? <Note>{type}</Note> : null;
  }
}

export function Conversation({ events, deleted }: { events: CallEvent[]; deleted: boolean }) {
  const [technical, setTechnical] = useState(false);
  const lines = events.map((event) => ({ event, content: renderEvent(event, technical) })).filter(({ content }) => content !== null);

  return (
    <section className="panel">
      <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 border-b border-line px-4 py-2 sm:px-5">
        <h2 className="text-section">Conversation</h2>
        <label className="flex min-h-8 cursor-pointer items-center gap-2 text-small text-muted">
          <input type="checkbox" className="h-4 w-4 accent-ink" checked={technical} onChange={(event) => setTechnical(event.target.checked)} />
          Technical details
        </label>
      </header>
      {deleted ? <p className="border-b border-line px-4 py-3 text-muted sm:px-5">What was said has been deleted, because this call is older than Settings allows.</p> : null}
      {lines.length ? (
        <ol className="space-y-2 px-4 py-4 sm:px-5">
          {lines.map(({ event, content }) => (
            <li key={event.seq} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-2">
              <span className="pt-1.5 text-small tabular-nums text-muted">{formatDuration(event.at_ms)}</span>
              {content}
            </li>
          ))}
        </ol>
      ) : (
        <p className="px-4 py-8 text-muted sm:px-5">
          {deleted ? "Technical details show what is left." : events.length
            ? "Nothing was said, or transcripts are switched off. Technical details show what was recorded."
            : "Nothing has been recorded. The conversation is saved when a call ends."}
        </p>
      )}
    </section>
  );
}
