import { getAppointmentsBetween, getCancelledBetween, type Appointment } from "@/features/calendar/appointments";
import { describeBooking } from "@/features/calendar/describe-booking";
import { getGoogleCalendarMonth } from "@/features/calendar/google-events";
import { daysCovered, isDay, monthOf } from "@/features/calendar/month";
import { CALL_STATES, describeEnding, describeWithoutSummary, type CallState } from "@/features/calls/call-state";
import { describeAction } from "@/features/calls/describe-action";
import { findCalls, getCall, getRecentOutcomes, type Call, type CallSearch } from "@/features/calls/queries";
import { isOpen } from "@/features/calls/statistics";
import type { FunctionTool } from "@/features/ask/openai";
import type { WeeklyHours } from "@/features/settings/business-hours";
import { addDays, dayKey, formatDateTime, formatDay, formatLength, formatPhone, formatTime } from "@/lib/format";

/**
 * What the assistant may look up. Everything here only reads, and `tenantId` never comes from the model,
 * so nothing a caller said on the phone can make it change data or see another business.
 */

export interface AskContext {
  tenantId: number;
  timeZone: string;
  today: string;
  hours: WeeklyHours | null;
}

/** Things that were really looked up, by the reference the model uses. Only these become links. */
export type Sources = Map<string, { label: string; href: string }>;

const MAX_CALLS = 40;
const MAX_APPOINTMENTS = 100;
const MAX_CONVERSATION = 12_000;
const MAX_DAYS = 366;
const DAY_MS = 86_400_000;

const OUTCOMES: Record<string, Pick<CallSearch, "states" | "attention">> = {
  booked: { states: ["booked"] },
  moved: { states: ["rescheduled"] },
  cancelled: { states: ["cancelled"] },
  no_booking: { states: ["no_booking"] },
  hung_up: { states: ["hung_up"] },
  went_wrong: { states: ["problem", "unfinished"] },
  needs_attention: { attention: "any" },
};

const day = (description: string) => ({ type: "string", description: `${description}, YYYY-MM-DD` });
const optional = (type: string, description: string) => ({ type: [type, "null"], description });

const tool = (name: string, description: string, properties: Record<string, unknown>): FunctionTool => ({
  type: "function", name, description, strict: true,
  parameters: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
});

export const TOOLS: FunctionTool[] = [
  tool("search_calls", `Phone calls, newest first, at most ${MAX_CALLS}, with a summary of each. "more" means there were others.`, {
    from_day: day("First day"), to_day: day("Last day"),
    text: optional("string", "Part of a caller's name, a phone number, or a word from the summary. Null for all calls."),
    outcome: { type: ["string", "null"], enum: [...Object.keys(OUTCOMES), null], description: "needs_attention means nobody has dealt with it yet. Null for all." },
  }),
  tool("count_calls", "Exact totals for a period: calls, minutes, outcomes, busiest weekdays and hours. Use this for any 'how many', never count search results.", {
    from_day: day("First day"), to_day: day("Last day"),
  }),
  tool("read_call", "What was said in one call, and what was done.", { call_id: { type: "integer", description: "From search_calls or search_appointments" } }),
  tool("search_appointments", "Appointments, and times that are taken in the owner's Google Calendar.", {
    from_day: day("First day"), to_day: day("Last day"),
    name: optional("string", "Part of the customer's name. Null for everyone."),
    by: { type: "string", enum: ["appointment_day", "cancelled_day"], description: "Whether the days are when appointments take place, or when they were cancelled (cancelled ones only)." },
  }),
];

type Args = Record<string, unknown>;

function readPeriod({ from_day: from, to_day: to }: Args): { from: string; to: string } {
  if (!isDay(from) || !isDay(to) || from > to) throw new Error("from_day and to_day must be real days, in order");
  if (addDays(from, MAX_DAYS) < to) throw new Error("Ask for at most a year at a time");
  return { from, to };
}

/** UTC instants that surely contain these local days. Callers then compare local days. */
const around = ({ from, to }: { from: string; to: string }) =>
  [new Date(Date.parse(`${from}T00:00:00Z`) - DAY_MS), new Date(Date.parse(`${to}T00:00:00Z`) + 2 * DAY_MS)] as const;

const nameOf = ({ caller_name: name, caller_phone: phone }: Pick<Call, "caller_name" | "caller_phone">) =>
  name && name !== "Unknown" ? name : phone ? formatPhone(phone) : "Number withheld";

function describeCall(call: Call, timeZone: string) {
  return {
    call_id: call.id, caller: nameOf(call), phone: call.caller_phone && formatPhone(call.caller_phone),
    when: formatDateTime(call.created_at, timeZone), outcome: CALL_STATES[call.state].label, how_it_ended: describeEnding(call),
    length: call.duration_ms === null ? null : formatLength(call.duration_ms),
    summary: call.summary ?? describeWithoutSummary(call),
    ...(call.staff_request && { asked_for_a_person: call.staff_request, call_back_on: call.callback_phone && formatPhone(call.callback_phone), dealt_with: Boolean(call.handled_at) }),
  };
}

export function addCallSource(sources: Sources, call: Call, timeZone: string) {
  sources.set(`call:${call.id}`, { label: `${nameOf(call)}, ${formatDay(dayKey(call.created_at, timeZone), { month: "short", day: "numeric" })}`, href: `/calls/${call.id}` });
}

function addDaySource(sources: Sources, date: string) {
  sources.set(`day:${date}`, { label: formatDay(date, { weekday: "short", month: "short", day: "numeric" }), href: `/calendar?day=${date}` });
}

async function searchCalls(args: Args, { tenantId, timeZone }: AskContext, sources: Sources) {
  const outcome = typeof args.outcome === "string" && Object.hasOwn(OUTCOMES, args.outcome) ? OUTCOMES[args.outcome] : {};
  const text = typeof args.text === "string" ? args.text.trim().slice(0, 100) : "";
  const { calls, hasMore } = await findCalls(tenantId, { ...outcome, text, between: { ...readPeriod(args), timeZone }, perPage: MAX_CALLS });
  for (const call of calls) addCallSource(sources, call, timeZone);
  return { calls: calls.map((call) => describeCall(call, timeZone)), more: hasMore };
}

async function countCalls(args: Args, { tenantId, timeZone, today, hours }: AskContext) {
  const { from, to } = readPeriod(args);
  const daysAgo = Math.max(0, (Date.parse(today) - Date.parse(from)) / DAY_MS);
  const calls = (await getRecentOutcomes(tenantId, daysAgo + 2)).filter(({ created_at: at }) => {
    const on = dayKey(at, timeZone);
    return from <= on && on <= to;
  });
  const tally = (keyOf: (call: (typeof calls)[number]) => string) => {
    const counts: Record<string, number> = {};
    for (const call of calls) counts[keyOf(call)] = (counts[keyOf(call)] ?? 0) + 1;
    return counts;
  };
  return {
    calls: calls.length,
    booked: calls.filter(({ booked }) => booked).length,
    minutes: Math.round(calls.reduce((sum, { duration_ms: ms }) => sum + (ms ?? 0), 0) / 60_000),
    while_closed: hours ? calls.filter(({ created_at: at }) => !isOpen(at, hours, timeZone)).length : "opening hours are not set",
    by_outcome: tally(({ state }: { state: CallState }) => CALL_STATES[state].label),
    by_weekday: tally(({ created_at: at }) => formatDay(dayKey(at, timeZone), { weekday: "long" })),
    by_hour: tally(({ created_at: at }) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", timeZone })),
  };
}

async function readCall(args: Args, { tenantId, timeZone }: AskContext, sources: Sources) {
  const id = args.call_id;
  const call = typeof id === "number" && Number.isInteger(id) && id > 0 && id <= 2_147_483_647 ? await getCall(tenantId, id) : null;
  if (!call) return { error: "There is no such call" };
  addCallSource(sources, call, timeZone);
  const lines = call.events.flatMap(({ type, data }) => {
    if (type === "caller_said") return [`Caller: ${data.text}`];
    if (type === "assistant_said") return [`Sarah: ${data.text}`];
    if (type !== "tool_call") return [];
    const { kind, text } = describeAction(data);
    return kind === "routine" ? [] : [`(${text})`];
  });
  const conversation = lines.join("\n");
  return {
    ...describeCall(call, timeZone),
    conversation: conversation.slice(0, MAX_CONVERSATION) || (call.transcript_deleted_at ? "Deleted, because it was older than the business keeps them" : "Not recorded"),
    cut_short: conversation.length > MAX_CONVERSATION,
  };
}

/** Only when, never what: Settings promises that Sarah does not see what events are called. */
async function googleBusyTimes(from: string, to: string, { tenantId, timeZone }: AskContext) {
  const months = new Set<string>();
  for (let date = from; date <= to; date = addDays(date, 1)) months.add(date.slice(0, 7));
  if (months.size > 2) return "Ask for two months or less to include these";
  const read = await Promise.all([...months].map((month) => {
    const { year, month: index } = monthOf(`${month}-01`);
    return getGoogleCalendarMonth(tenantId, year, index);
  }));
  if (read.some(({ unavailable }) => unavailable)) return "Google Calendar could not be read, so other events may be missing";
  const events = new Map(read.flatMap(({ events }) => events).map((event) => [event.id, event]));
  return [...events.values()].flatMap(({ start, end, allDay, endDay }) =>
    allDay
      ? daysCovered(start, endDay).map((date) => ({ day: date, time: "all day" }))
      : [{ day: dayKey(start, timeZone), time: end ? `${formatTime(start, timeZone)} to ${formatTime(end, timeZone)}` : formatTime(start, timeZone) }]
  ).filter((busy) => from <= busy.day && busy.day <= to).map((busy) => ({ ...busy, day: formatDay(busy.day) }));
}

async function searchAppointments(args: Args, context: AskContext, sources: Sources) {
  const { tenantId, timeZone } = context;
  const { from, to } = readPeriod(args);
  const byCancelled = args.by === "cancelled_day";
  const name = typeof args.name === "string" ? args.name.trim().toLowerCase() : "";
  const dayOf = (appointment: Appointment) => dayKey(byCancelled ? appointment.updated_at : appointment.scheduled_at, timeZone);
  const [rows, busy] = await Promise.all([
    (byCancelled ? getCancelledBetween : getAppointmentsBetween)(tenantId, ...around({ from, to })),
    byCancelled || name ? null : googleBusyTimes(from, to, context),
  ]);
  const found = rows.filter((row) => from <= dayOf(row) && dayOf(row) <= to && row.caller_name.toLowerCase().includes(name));
  const shown = found.slice(0, MAX_APPOINTMENTS);
  for (const { scheduled_at: at } of shown) addDaySource(sources, dayKey(at, timeZone));
  return {
    total: found.length,
    appointments: shown.map((row) => ({
      customer: row.caller_name, phone: row.caller_phone && formatPhone(row.caller_phone),
      day: dayKey(row.scheduled_at, timeZone), when: `${formatDay(dayKey(row.scheduled_at, timeZone))}, ${formatTime(row.scheduled_at, timeZone)}`,
      what: describeBooking(row), status: row.status, booked_in_call: row.call_id,
      ...(row.status === "cancelled" && { cancelled_on: formatDateTime(row.updated_at, timeZone) }),
    })),
    ...(busy && { busy_in_google_calendar: busy }),
  };
}

const LOOKUPS: Record<string, (args: Args, context: AskContext, sources: Sources) => Promise<unknown>> = {
  search_calls: searchCalls, count_calls: countCalls, read_call: readCall, search_appointments: searchAppointments,
};

/** Database errors are thrown. Mistakes in the arguments are returned, so the model can correct them. */
export async function lookUp(name: string, json: string, context: AskContext, sources: Sources): Promise<unknown> {
  if (!Object.hasOwn(LOOKUPS, name)) return { error: "There is no such lookup" };
  let args: Args;
  try {
    args = JSON.parse(json) as Args;
    if (typeof args !== "object" || args === null) throw new Error("Arguments must be an object");
    if (name !== "read_call") readPeriod(args);
  } catch (err) {
    return { error: (err as Error).message };
  }
  return LOOKUPS[name](args, context, sources);
}
