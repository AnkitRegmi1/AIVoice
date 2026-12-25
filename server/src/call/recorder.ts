import { addUsage, emptyUsage, estimateCostUsd, type RealtimeUsage } from "../domain/cost.ts";
import { errorMessage } from "../errors.ts";
import type { ToolResult } from "./tools.ts";

const CHANGES = ["booked", "rescheduled", "cancelled"] as const;
export type CallOutcome = (typeof CHANGES)[number] | "no_action";

export interface CallEvent {
  atMs: number;
  type: string;
  data: Record<string, unknown>;
}

export interface CallRecord {
  endReason: string;
  outcome: CallOutcome;
  durationMs: number;
  transcript: string | null;
  events: CallEvent[];
}

/** Collects what happened in one call. Written to the database once, when the call ends. */
export class CallRecorder {
  #startedAt = performance.now();
  #events: CallEvent[] = [];
  #usage = emptyUsage();
  #outcome: CallOutcome = "no_action";
  readonly model: string;
  readonly transcripts: boolean;

  constructor({ model, transcripts }: { model: string; transcripts: boolean }) {
    this.model = model;
    this.transcripts = transcripts;
  }

  now(): number {
    return Math.round(performance.now() - this.#startedAt);
  }

  add(type: string, data: Record<string, unknown> = {}, atMs = this.now()): void {
    this.#events.push({ atMs, type, data });
  }

  /** Transcripts arrive after the fact, so the caller passes when the words were actually spoken. */
  speech(speaker: "caller" | "assistant", text: string | null | undefined, atMs?: number): void {
    if (this.transcripts && text?.trim()) this.add(`${speaker}_said`, { text: text.trim() }, atMs);
  }

  toolCall({ name, args, output, error, durationMs }: ToolResult & { name: string; durationMs: number }): void {
    this.#outcome = CHANGES.find((change) => change === output.status) ?? this.#outcome;
    this.add("tool_call", {
      name, status: output.status, reason: output.reason, durationMs: Math.round(durationMs),
      error: error === undefined ? undefined : errorMessage(error),
      // Arguments and results repeat what was said, so they follow the same privacy switch.
      ...(this.transcripts && { args, output }),
    });
  }

  addUsage(usage: RealtimeUsage | null | undefined): void {
    addUsage(this.#usage, usage);
  }

  finish(endReason: string): CallRecord {
    this.add("call_ended", {
      reason: endReason, usage: this.#usage, estimatedCostUsd: estimateCostUsd(this.model, this.#usage),
    });
    const events = this.#events.map((event, index) => ({ ...event, index }))
      .sort((a, b) => a.atMs - b.atMs || a.index - b.index);
    const lines = events
      .filter(({ type }) => type === "caller_said" || type === "assistant_said")
      .map(({ type, data }) => `${type === "caller_said" ? "Caller" : "Assistant"}: ${data.text}`);
    return { endReason, outcome: this.#outcome, durationMs: this.now(), transcript: lines.join("\n") || null, events };
  }
}
