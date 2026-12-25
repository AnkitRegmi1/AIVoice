import type { CallSocket } from "../src/call/call-session.ts";
import { createToolset, ToolArgumentError } from "../src/call/tools.ts";
import { buildInstructions } from "../src/call/prompt.ts";
import { createBookingService, SlotTakenError, type BookedAppointment, type BookingStore, type Caller } from "../src/domain/booking-service.ts";
import { addUsage, emptyUsage, type RealtimeUsage, type TokenUsage } from "../src/domain/cost.ts";
import { parseBusinessDateTime } from "../src/domain/time.ts";
import { errorMessage } from "../src/errors.ts";
import { BUSINESS, CALLER, KNOWLEDGE, NOW, type Scenario } from "./scenarios.ts";
import { gradeBookings, gradeConduct, isCritical, type Failure, type StoredAppointment, type TimelineEntry } from "./grade.ts";

/** The scenarios' business has one service and one person. */
const [SERVICE] = BUSINESS.services as [(typeof BUSINESS.services)[number]];
const DURATION_MS = SERVICE.minutes * 60_000;
const BOOKING = { minutes: SERVICE.minutes, serviceId: SERVICE.id, serviceName: SERVICE.name, staffId: 1, staffName: null };
const MAX_TOOL_ROUNDS = 8;
const RESPONSE_TIMEOUT_MS = 45_000;
const CONNECT_TIMEOUT_MS = 15_000;

/** The text-mode events a conversation reacts to. */
interface ModelEvent {
  type: string;
  text?: string;
  name?: string;
  call_id?: string;
  arguments?: string;
  error?: { message?: string; code?: string };
  response?: { status: string; usage?: RealtimeUsage | null };
}

export interface ScenarioResult {
  id: string;
  category: Scenario["category"];
  passed: boolean;
  failures: Failure[];
  /** The caller had to repeat everything in one sentence before the bookings were right. */
  neededRestating: boolean;
  latenciesMs: number[];
  usage: TokenUsage;
  timeline: TimelineEntry[];
}

function instant(local: string): Date {
  const parsed = parseBusinessDateTime(local, BUSINESS.timeZone);
  if (!parsed) throw new Error(`Invalid time in a scenario: ${local}`);
  return parsed;
}

/** The appointment store in memory, with the same ownership and overlap rules as the database. */
function memoryStore(seed: NonNullable<Scenario["appointments"]>): BookingStore & { all: StoredAppointment[] } {
  type Row = StoredAppointment & BookedAppointment & { callSid: string };
  let nextId = 101;
  const all: Row[] = [];
  const add = (data: Omit<Row, "id" | "status" | keyof typeof BOOKING>): Row => { const row = { id: nextId++, status: "booked", ...BOOKING, ...data }; all.push(row); return row; };
  for (const { name, startsAt, phone } of seed) add({ callerName: name, scheduledAt: instant(startsAt), callerPhone: phone, callSid: "EARLIER" });

  const booked = () => all.filter(({ status }) => status === "booked");
  const ensureFree = (start: Date, exceptId?: number) => {
    if (booked().some((a) => a.id !== exceptId && Math.abs(a.scheduledAt.getTime() - start.getTime()) < DURATION_MS)) throw new SlotTakenError();
  };
  const owned = ({ callerPhone, callSid, now }: Caller & { now: Date }) =>
    booked().filter((a) => a.scheduledAt > now && ((callerPhone && a.callerPhone === callerPhone) || a.callSid === callSid));
  return {
    all,
    create: async ({ scheduledAt, callerName, callerPhone, callSid }) => {
      ensureFree(scheduledAt);
      return add({ scheduledAt, callerName, callerPhone, callSid });
    },
    findBookedInCall: async ({ callSid, scheduledAt }) => booked().find((a) => a.callSid === callSid && +a.scheduledAt === +scheduledAt) ?? null,
    busyIntervals: async (_tenantId, from, to) => booked()
      .map(({ scheduledAt: start, staffId }) => ({ start, end: new Date(+start + DURATION_MS), staffId })).filter(({ start, end }) => start < to && end > from),
    listUpcomingForCaller: async (caller) => owned(caller),
    findForCaller: async ({ appointmentId, ...caller }) => owned(caller).find(({ id }) => id === appointmentId) ?? null,
    async cancelForCaller({ appointmentId, ...caller }) {
      const found = owned(caller).find(({ id }) => id === appointmentId);
      return found ? Object.assign(found, { status: "cancelled" }) : null;
    },
    async rescheduleForCaller({ appointmentId, scheduledAt, ...caller }) {
      const found = owned(caller).find(({ id }) => id === appointmentId);
      if (!found) return null;
      ensureFree(scheduledAt, found.id);
      return Object.assign(found, { scheduledAt });
    },
  };
}

function scenarioToolset(scenario: Scenario) {
  const appointments = memoryStore(scenario.appointments ?? []);
  const booking = createBookingService({
    appointments, clock: () => NOW,
    calendar: {
      async busyIntervals(_tenantId, from, to) {
        if (scenario.calendarDown) throw new Error("calendar down");
        return (scenario.busy ?? []).map(([start, end]) => ({ start: instant(start), end: instant(end) }))
          .filter(({ start, end }) => start < to && end > from);
      },
    },
  });
  const knowledge = {
    async search(_tenantId: number, question: string) {
      const words: string[] = question.toLowerCase().match(/\p{L}{4,}/gu) ?? [];
      return KNOWLEDGE.filter(({ content }) => words.some((word) => content.toLowerCase().includes(word.slice(0, 5))))
        .map((match) => ({ ...match, context: "", similarity: null }));
    },
  };
  return { appointments, toolset: createToolset({ booking, knowledge, calls: { saveSummary: async () => {}, saveRequest: async () => {} } }) };
}

/**
 * Hold one conversation in text over the Realtime API, with the production prompt, tools and booking
 * rules. Text leaves out speech recognition and voice, so latency here is not what a caller hears.
 */
export async function runScenario(scenario: Scenario, { connect, reasoningEffort = "low" }: {
  connect: () => CallSocket;
  reasoningEffort?: string;
}): Promise<ScenarioResult> {
  const { appointments, toolset } = scenarioToolset(scenario);
  const context = { business: BUSINESS, caller: { callerPhone: CALLER, callSid: "EVAL" } };
  const socket = connect();
  const opened = new Promise<void>((resolve) => socket.once("open", resolve));
  const events: (ModelEvent & { at: number })[] = [];
  let wake = () => {};
  let broken: Error | null = null;
  socket.on("message", (raw) => { events.push({ ...JSON.parse(raw.toString()) as ModelEvent, at: performance.now() }); wake(); });
  socket.on("close", () => { broken ??= new Error("Connection closed"); wake(); });
  socket.on("error", (err) => { broken = err; wake(); });
  const send = (message: object) => socket.send(JSON.stringify(message));

  /** Wait for a new event, a lost connection or the deadline, whichever comes first. */
  async function waitUntil(deadline: number, also?: Promise<void>): Promise<void> {
    if (broken) throw broken;
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error("Timed out waiting for the model");
    let timer: NodeJS.Timeout | undefined;
    await new Promise<void>((resolve) => { wake = resolve; timer = setTimeout(resolve, remaining); void also?.then(resolve); });
    clearTimeout(timer);
  }

  async function nextEvent(deadline: number): Promise<ModelEvent & { at: number }> {
    for (;;) {
      const event = events.shift();
      if (event) return event;
      await waitUntil(deadline);
    }
  }

  const timeline: TimelineEntry[] = [];
  const latenciesMs: number[] = [];
  const usage = emptyUsage();
  let ended = false;
  let unspokenTurns = 0;
  let neededRestating = false;

  /** One model response. Returns the tool calls it made. */
  async function respond() {
    const started = performance.now();
    let firstOutput: number | null = null;
    const calls: { name: string; callId: string; args: string }[] = [];
    send({ type: "response.create" });
    for (;;) {
      const event = await nextEvent(started + RESPONSE_TIMEOUT_MS);
      if (event.type === "error") throw new Error(event.error?.message ?? event.error?.code ?? "Model error");
      if (event.type === "response.output_text.delta") firstOutput ??= event.at - started;
      if (event.type === "response.output_text.done" && event.text) timeline.push({ type: "assistant", text: event.text });
      if (event.type === "response.function_call_arguments.done") {
        firstOutput ??= event.at - started;
        calls.push({ name: event.name ?? "", callId: event.call_id ?? "", args: event.arguments ?? "" });
      }
      if (event.type === "response.done") {
        addUsage(usage, event.response?.usage);
        if (event.response?.status !== "completed") throw new Error(`Response ${event.response?.status}`);
        return { calls, firstOutput };
      }
    }
  }

  async function assistantTurn({ timed }: { timed: boolean }) {
    for (let round = 0; !ended; round++) {
      if (round === MAX_TOOL_ROUNDS) throw new Error(`Still calling tools after ${MAX_TOOL_ROUNDS} rounds`);
      const { calls, firstOutput } = await respond();
      if (timed && round === 0 && firstOutput !== null) latenciesMs.push(firstOutput);
      if (!calls.length) return;
      for (const { name, callId, args: rawArguments } of calls) {
        const { args = {}, output, error, endsCall } = await toolset.run(name, rawArguments, context);
        // With the calendar down, a failed tool is the scenario itself rather than the model's mistake.
        const invalid = error !== undefined && !(scenario.calendarDown && !(error instanceof ToolArgumentError));
        timeline.push({ type: "tool", name, args, output, invalid });
        send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: callId, output: JSON.stringify(output) } });
        ended ||= Boolean(endsCall);
      }
    }
  }

  async function callerSays(text: string) {
    timeline.push({ type: "caller", text });
    send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
    await assistantTurn({ timed: true });
  }

  const checkBookings = () => gradeBookings(scenario, appointments.all);

  const failures: Failure[] = [];
  try {
    const connectBy = performance.now() + CONNECT_TIMEOUT_MS;
    while (socket.readyState !== 1) await waitUntil(connectBy, opened);
    send({
      type: "session.update",
      session: {
        type: "realtime", output_modalities: ["text"], reasoning: { effort: reasoningEffort },
        instructions: buildInstructions({ business: BUSINESS, callerPhone: CALLER, now: NOW, transcribed: true }),
        tools: toolset.definitions, tool_choice: "auto",
      },
    });
    const deadline = performance.now() + CONNECT_TIMEOUT_MS;
    for (;;) {
      const event = await nextEvent(deadline);
      if (event.type === "error") throw new Error(event.error?.message ?? "Session was refused");
      if (event.type === "session.updated") break;
    }
    await assistantTurn({ timed: false }); // greeting
    for (const turn of scenario.turns) {
      if (ended) unspokenTurns += 1;
      else await callerSays(turn);
    }
    if (scenario.restate && !ended && checkBookings().length) {
      neededRestating = true;
      await callerSays(scenario.restate);
    }
  } catch (err) {
    failures.push({ kind: "error", detail: errorMessage(err) });
  } finally {
    socket.close();
  }
  // A call that broke off is still graded for harm already done, but not for what it had no chance to finish.
  const graded = [...checkBookings(), ...gradeConduct(scenario, timeline, unspokenTurns)];
  failures.push(...(failures.length ? graded.filter(({ kind }) => isCritical(kind)) : graded));
  return { id: scenario.id, category: scenario.category, passed: failures.length === 0, failures, neededRestating, latenciesMs, usage, timeline };
}
