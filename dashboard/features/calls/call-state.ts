import type { Tone } from "@/components/Badge";

export type CallState =
  | "live" | "unfinished" | "problem" | "booked" | "rescheduled" | "cancelled"
  | "hung_up" | "no_booking" | "not_recorded";

export const CALL_STATES: Record<CallState, { label: string; tone: Tone }> = {
  live: { label: "On the phone", tone: "accent" },
  unfinished: { label: "Not finished", tone: "danger" },
  problem: { label: "Problem", tone: "danger" },
  booked: { label: "Booked", tone: "accent" },
  rescheduled: { label: "Moved", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  hung_up: { label: "Hung up", tone: "warn" },
  no_booking: { label: "No booking", tone: "neutral" },
  not_recorded: { label: "Not recorded", tone: "neutral" },
};

export const NEEDS_A_LOOK: CallState[] = ["problem", "unfinished", "hung_up"];

const END_REASONS: Record<string, string> = {
  completed: "Finished normally",
  caller_hangup: "The caller hung up",
  max_duration: "Cut off at the time limit",
  server_shutdown: "Cut off when the server restarted",
  model_connection_lost: "Lost the connection to the AI",
  model_failed: "The AI stopped responding",
  setup_failed: "The call could not be set up",
  setup_timeout: "The call took too long to set up",
  twilio_connection_lost: "Lost the connection to the phone line",
};

export function describeEnding({ state, end_reason: reason }: { state: CallState; end_reason: string | null }): string {
  if (state === "live") return "Still on the phone";
  if (state === "unfinished") return "The server stopped before this call was saved";
  return END_REASONS[reason ?? ""] ?? reason ?? "Not recorded";
}

/** Stands in for a missing summary. */
export function describeWithoutSummary(call: { state: CallState; end_reason: string | null }): string {
  if (call.state === "live") return "Sarah is on the phone with this caller now.";
  if (call.state === "hung_up") return "The caller hung up before Sarah saved a summary.";
  if (call.state === "problem" || call.state === "unfinished") return `${describeEnding(call)}.`;
  return "No summary was saved.";
}
