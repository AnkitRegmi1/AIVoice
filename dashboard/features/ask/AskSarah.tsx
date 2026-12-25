"use client";

import { ArrowUp, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { Mascot } from "@/components/Mascot";
import { useAsk } from "@/features/ask/AskProvider";
import { MAX_QUESTION } from "@/features/ask/conversation";

const EXAMPLES = ["Who cancelled this week?", "Who is coming in tomorrow?", "What do callers ask about most?"];

export function AskThread() {
  const { messages, waiting, error, clear } = useAsk();
  const end = useRef<HTMLDivElement>(null);
  const count = messages.length;
  useEffect(() => {
    if (count || error) end.current?.scrollIntoView({ block: "nearest" });
  }, [count, waiting, error]);

  return (
    <div role="log" aria-label="Conversation with Sarah" className="space-y-3">
      {count ? (
        <div className="flex items-center justify-between border-t border-line pt-3">
          <h3 className="font-medium">You asked</h3>
          <button type="button" onClick={clear} disabled={waiting} className="min-h-8 rounded-control px-2 text-small text-muted hover:text-ink disabled:opacity-50">Clear</button>
        </div>
      ) : null}
      {messages.map(({ from, text, sources }, index) => (from === "owner" ? (
        <p key={index} className="ml-auto w-fit max-w-[85%] break-words rounded-xl border border-line bg-surface px-3 py-2"><span className="sr-only">You: </span>{text}</p>
      ) : (
        <div key={index}>
          <p className="whitespace-pre-line break-words leading-5"><span className="sr-only">Sarah: </span>{text}</p>
          {sources?.length ? (
            <ul aria-label="Based on" className="mt-2 flex flex-wrap gap-1.5">
              {sources.map(({ label, href }) => (
                <li key={href}>
                  <Link href={href} className="flex min-h-8 items-center gap-1 rounded-full border border-line bg-surface px-2.5 text-small text-muted transition-colors hover:text-ink sm:min-h-6">{label}<ArrowUpRight aria-hidden size={12} /></Link>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )))}
      {waiting ? <p className="flex items-center gap-2 text-muted"><Mascot mood="talking" className="h-7" />Looking through your calls…</p> : null}
      {error ? <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-danger">{error}</p> : null}
      <div ref={end} />
    </div>
  );
}

export function AskForm() {
  const { messages, waiting, draft, setDraft, send } = useAsk();

  function submitOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void send(draft);
  }

  return (
    <div className="p-3 pt-2">
      {messages.length ? null : (
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {EXAMPLES.map((example) => (
            <button key={example} type="button" disabled={waiting} onClick={() => send(example)} className="min-h-9 rounded-full border border-line bg-surface px-2.5 text-small text-muted transition-colors hover:text-ink sm:min-h-7">{example}</button>
          ))}
        </div>
      )}
      <form
        onSubmit={(event) => { event.preventDefault(); void send(draft); }}
        className="flex items-end gap-2 rounded-panel border border-control bg-surface p-1.5 pl-3 focus-within:border-ink"
      >
        <textarea
          rows={2}
          value={draft}
          maxLength={MAX_QUESTION}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={submitOnEnter}
          aria-label="Ask Sarah"
          aria-describedby="ask-note"
          placeholder="Ask about your calls and bookings"
          className="min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base outline-none placeholder:text-muted sm:text-body"
        />
        <button type="submit" aria-label="Ask" disabled={waiting || !draft.trim()} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink text-white transition-colors hover:bg-ink/85 disabled:opacity-40 sm:h-8 sm:w-8">
          <ArrowUp aria-hidden size={16} />
        </button>
      </form>
      <p id="ask-note" className="mt-2 text-center text-xs text-muted">Sarah can get things wrong, so check the links.</p>
    </div>
  );
}
