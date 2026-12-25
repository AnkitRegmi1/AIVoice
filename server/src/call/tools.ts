import type { BookingBusiness, BookingService, Caller, RejectionReason } from "../domain/booking-service.ts";
import type { CallStore } from "../data/calls.ts";
import type { KnowledgeService } from "../domain/knowledge-service.ts";

/**
 * The only things the assistant can do. Each tool declares its schema and handler together.
 * Handlers get validated arguments plus the call's own identity ({business, caller}), which the
 * model cannot influence, and return JSON for the model.
 */

const LOCAL_TIME = "Local date and time at the business, YYYY-MM-DDTHH:MM, no time zone suffix. Example: 2026-03-10T14:00";

interface Property {
  type: "string" | "integer";
  description: string;
}
type Properties = Record<string, Property>;

/** The arguments a handler receives, worked out from the schema the model is given. */
type Arguments<P extends Properties, Required extends keyof P> =
  { [K in Required]: Value<P[K]> } & { [K in Exclude<keyof P, Required>]?: Value<P[K]> };
type Value<P extends Property> = P["type"] extends "integer" ? number : string;

/** The call's own identity. The model cannot influence it. */
export interface ToolContext {
  business: BookingBusiness;
  caller: Caller;
}

/** What the model is told. */
export type ToolOutput = { status: string; reason?: string; guidance?: string; [detail: string]: unknown };

export interface ToolResult {
  args?: Record<string, unknown>;
  output: ToolOutput;
  /** Set when the tool failed rather than declined. */
  error?: unknown;
  endsCall?: boolean;
}

export interface ToolDefinition {
  type: "function";
  name: string;
  description: string;
  parameters: { type: "object"; properties: Properties; required: readonly string[]; additionalProperties: false };
}

export interface Toolset {
  definitions: ToolDefinition[];
  /** Never throws. */
  run(name: string, rawArguments: string, context: ToolContext): Promise<ToolResult>;
}

interface Tool {
  description: string;
  properties: Properties;
  required: readonly string[];
  endsCall: boolean;
  run(args: Record<string, unknown>, context: ToolContext): ToolOutput | Promise<ToolOutput>;
}

/** Ties a handler's argument types to its schema. parseArguments enforces the same schema at runtime. */
function defineTool<const P extends Properties, const R extends keyof P & string = never>(tool: {
  description: string;
  properties: P;
  required?: readonly R[];
  endsCall?: boolean;
  run(args: Arguments<P, R>, context: ToolContext): ToolOutput | Promise<ToolOutput>;
}): Tool {
  return { required: [], endsCall: false, ...tool, run: (args, context) => tool.run(args as Arguments<P, R>, context) };
}

const text = (description: string) => ({ type: "string", description }) as const;

/** What the model should do about each refusal. Kept beside the tools because it is phrased for the model. */
const GUIDANCE: Record<RejectionReason, string> = {
  invalid_time: "The time was not understood, or does not exist that day. Ask the caller to say the date and time again.",
  invalid_date: "Pass the date as YYYY-MM-DD.",
  in_past: "That time has already passed. Ask for a future time.",
  too_far_ahead: "Bookings open up to a year ahead. Check the year, or ask for an earlier date.",
  outside_hours: "The business is closed then, or would close before the appointment ends. Offer a time within opening hours.",
  slot_taken: "That time is not available. Nothing was booked or changed. Call check_availability and offer another time.",
  not_found: "No upcoming appointment with that ID belongs to this caller. Call find_my_appointments.",
};

export class ToolArgumentError extends Error {}

function parseArguments(raw: string, { properties, required }: Tool): Record<string, unknown> {
  let args: unknown;
  try {
    args = JSON.parse(raw || "{}");
  } catch {
    throw new ToolArgumentError("Arguments must be valid JSON");
  }
  if (typeof args !== "object" || args === null || Array.isArray(args)) throw new ToolArgumentError("Arguments must be an object");
  const given = args as Record<string, unknown>;
  const parsed: Record<string, unknown> = {};
  for (const [name, { type }] of Object.entries(properties)) {
    const raw = given[name];
    const value = typeof raw === "string" ? raw.trim() : raw;
    if (value === undefined || value === null || value === "") {
      if (required.includes(name)) throw new ToolArgumentError(`Missing ${name}`);
      continue;
    }
    if (type === "integer" ? !Number.isSafeInteger(value) : typeof value !== type) {
      throw new ToolArgumentError(`${name} must be a ${type}`);
    }
    parsed[name] = value;
  }
  return parsed;
}

export function createToolset({ booking, knowledge, calls }: {
  booking: BookingService;
  knowledge: KnowledgeService;
  calls: Pick<CallStore, "saveSummary">;
}): Toolset {
  const tools: Record<string, Tool> = {
    check_availability: defineTool({
      description: "Find open appointment times on one day. Call this before offering any time.",
      properties: { date: text("YYYY-MM-DD") },
      required: ["date"],
      run: ({ date }, { business }) => booking.availability(business, date),
    }),
    book_appointment: defineTool({
      description: "Book an appointment. Only call once the caller has given their name and agreed to a time.",
      properties: { full_name: text("The caller's full name, as they gave it."), starts_at: text(LOCAL_TIME) },
      required: ["full_name", "starts_at"],
      run: (args, { business, caller }) =>
        booking.book(business, { callerName: args.full_name.slice(0, 200), startsAt: args.starts_at, ...caller }),
    }),
    find_my_appointments: defineTool({
      description: "List this caller's upcoming appointments, found by the number they are calling from. Call before cancelling or rescheduling.",
      properties: {},
      run: (_args, { business, caller }) => booking.listForCaller(business, caller),
    }),
    cancel_appointment: defineTool({
      description: "Cancel one of this caller's appointments. Only call after the caller confirms which one.",
      properties: { appointment_id: { type: "integer", description: "From find_my_appointments." } },
      required: ["appointment_id"],
      run: (args, { business, caller }) => booking.cancel(business, { appointmentId: args.appointment_id, ...caller }),
    }),
    reschedule_appointment: defineTool({
      description: "Move one of this caller's appointments to a new time. If the new time is unavailable the original is kept.",
      properties: {
        appointment_id: { type: "integer", description: "From find_my_appointments." },
        starts_at: text(LOCAL_TIME),
      },
      required: ["appointment_id", "starts_at"],
      run: (args, { business, caller }) =>
        booking.reschedule(business, { appointmentId: args.appointment_id, startsAt: args.starts_at, ...caller }),
    }),
    search_knowledge: defineTool({
      description: "Search the business's uploaded documents for policies, services, preparation instructions and FAQs.",
      properties: { question: text("One complete question that makes sense without the rest of the call. Include the service or topic by name.") },
      required: ["question"],
      async run({ question }, { business }) {
        const matches = await knowledge.search(business.tenantId, question);
        return matches.length
          ? { status: "ok", excerpts: matches.map(({ filename, context, content }) => ({ source: filename, section: context, content })) }
          : { status: "no_match", guidance: "Nothing relevant was found. Say you are not sure rather than guessing." };
      },
    }),
    save_call_summary: defineTool({
      description: "Save a summary of the call. Call once, after the caller says they are done and before end_call.",
      properties: {
        caller_name: text("The caller's name, or Unknown if they never gave it."),
        summary: text("One or two sentences: what was discussed, and any appointment made or changed."),
      },
      required: ["summary"],
      async run(args, { business, caller }) {
        await calls.saveSummary({
          tenantId: business.tenantId, callSid: caller.callSid,
          callerName: args.caller_name ?? "Unknown", summary: args.summary,
        });
        return { status: "saved" };
      },
    }),
    end_call: defineTool({
      description: "Hang up. Call only after saying goodbye and saving the summary.",
      properties: {},
      endsCall: true,
      run: () => ({ status: "ending" }),
    }),
  };

  const schema = ({ properties, required }: Tool) => ({ type: "object", properties, required, additionalProperties: false }) as const;

  return {
    definitions: Object.entries(tools).map(([name, tool]) => ({
      type: "function", name, description: tool.description, parameters: schema(tool),
    })),

    async run(name, rawArguments, context) {
      const tool = Object.hasOwn(tools, name) ? tools[name] : null;
      if (!tool) return { args: {}, output: { status: "error", guidance: "There is no such tool." }, error: new Error(`Unknown tool ${name}`) };
      let args: Record<string, unknown> = {};
      try {
        args = parseArguments(rawArguments, tool);
        const result = await tool.run(args, context);
        const guidance = result.status === "rejected" ? GUIDANCE[result.reason as RejectionReason] : undefined;
        return { args, output: guidance ? { ...result, guidance } : result, endsCall: tool.endsCall };
      } catch (error) {
        const guidance = error instanceof ToolArgumentError
          ? `${error.message}. Fix the arguments and call the tool again.`
          : "This could not be completed. Do not say anything was booked, changed or available. Apologise and suggest calling back shortly.";
        return { args, output: { status: "error", guidance }, error };
      }
    },
  };
}
