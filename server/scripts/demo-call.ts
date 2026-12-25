/**
 * Three phone calls without a phone, OpenAI key or Google account. The server, booking rules and
 * database are real; Twilio and the AI are the simulators from the test suite, and the AI's words
 * are scripted. Calls appear in the dashboard afterwards, marked "simulated".
 *
 *   npm run demo
 */
import { buildApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { migrate } from "../src/data/migrate.ts";
import { addDays, localDate, weekday } from "../src/domain/time.ts";
import type { ToolOutput } from "../src/call/tools.ts";
import { startFakeOpenAI, type Brain, type BrainAction, type BrainInput, type FakeSession } from "../tests/support/fake-openai.ts";
import { startFakeTwilio, type ToolReply } from "../tests/support/fake-twilio.ts";
import { must, portOf } from "../tests/support/helpers.ts";

const databaseUrl = process.env.DEMO_DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5433/aivoice";
if (!["localhost", "127.0.0.1"].includes(new URL(databaseUrl).hostname)) {
  console.error("The demo writes fake calls and changes business 1, so it only runs against a local database.");
  process.exit(1);
}

const TIME_ZONE = "America/Chicago";
const CLINIC = "+15559990000";
const MAYA = "+15550100001";
const THEO = "+15550100002";
const PUBLIC_URL = "https://demo.test";
const AUTH_TOKEN = "demo-token";

/** The next Tuesday at least a week out, so the demo works on any day and never clashes with "today". */
let day = addDays(localDate(new Date(), TIME_ZONE), 7);
while (weekday(day) !== "Tuesday") day = addDays(day, 1);

type Conversation = Generator<BrainAction[], void, BrainInput>;

const say = (text: string): BrainAction => ({ say: text });
const spoken = (time: string | undefined) => {
  const [hour = 0, minute = 0] = must(time).split(":").map(Number);
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "AM" : "PM"}`;
};
const GREETING = say("Thanks for calling Tranquil Touch, this is Sarah, the AI assistant. How can I help?");
/** The result of the tool the assistant just used. */
function lastResult(input: BrainInput): ToolReply & { suggested_times?: string[] } {
  if (input.type !== "tools") throw new Error("The demo script expected a tool result");
  return must<ToolOutput>(input.results.at(-1));
}
const goodbye = (name: string, summary: string): BrainAction[] => [say("Have a good day!"), { tool: "save_call_summary", args: { caller_name: name, summary } }];

// Each generator is one conversation: it yields what the assistant does and receives what happened next.
const conversations: Record<string, () => Conversation> = {
  *[`${MAYA}:1`](): Conversation {
    yield [GREETING];
    const checked = yield [say("One sec, let me check that day."), { tool: "check_availability", args: { date: day } }];
    const times = must(lastResult(checked).suggested_times).map(spoken);
    yield [say(`Tuesday has ${times.slice(0, -1).join(", ")} or ${times.at(-1)} open. What works for you?`)];
    yield [say("Two PM is free. What's your name?")];
    const booked = yield [say("Booking that now."), { tool: "book_appointment", args: { full_name: "Maya Chen", starts_at: `${day}T14:00` } }];
    yield [say(`You're all set, Maya: ${lastResult(booked).weekday} at ${spoken(lastResult(booked).time)}. Anything else?`)];
    yield goodbye("Maya Chen", "Maya booked a massage for Tuesday at 2 PM.");
    yield [{ tool: "end_call" }];
  },
  *[`${THEO}:1`](): Conversation {
    yield [GREETING];
    const result = yield [say("Let me try that."), { tool: "book_appointment", args: { full_name: "Theo Banks", starts_at: `${day}T14:15` } }];
    const taken = lastResult(result).reason === "slot_taken";
    yield [say(taken ? "Sorry, that time was just taken. I could do 3 PM instead?" : "Booked.")];
    yield [say("Great, one moment."), { tool: "book_appointment", args: { full_name: "Theo Banks", starts_at: `${day}T15:00` } }];
    yield [say("Done, Theo. You're booked for Tuesday at 3 PM. Anything else?")];
    yield goodbye("Theo Banks", "Theo asked for 2:15 PM, which was taken, and booked 3 PM on Tuesday instead.");
    yield [{ tool: "end_call" }];
  },
  *[`${MAYA}:2`](): Conversation {
    yield [GREETING];
    const found = yield [say("Sure, let me find it."), { tool: "find_my_appointments" }];
    const { appointment_id: id, time } = must(lastResult(found).appointments?.[0]);
    yield [say(`I see your ${spoken(time)} on Tuesday. When would you like instead?`)];
    yield [say("Let me move that."), { tool: "reschedule_appointment", args: { appointment_id: id, starts_at: `${day}T10:30` } }];
    yield [say("All moved. You're now at 10:30 AM on Tuesday. Anything else?")];
    yield goodbye("Maya Chen", "Maya moved her Tuesday appointment from 2 PM to 10:30 AM.");
    yield [{ tool: "end_call" }];
  },
};

const queue = Object.values(conversations);
const active = new Map<FakeSession, Conversation>();
const brain: Brain = (input, session) => {
  const conversation = active.get(session) ?? must(queue.shift(), "there are more calls than conversations")();
  active.set(session, conversation);
  return conversation.next(input).value ?? [];
};

await migrate({ url: databaseUrl });
const openai = await startFakeOpenAI({ brain, wordDelayMs: 25 });
const twilio = await startFakeTwilio({ publicUrl: PUBLIC_URL, authToken: AUTH_TOKEN });
const server = await buildApp(loadConfig({
  DATABASE_URL: databaseUrl, BASE_URL: PUBLIC_URL, PORT: "0", AUDIO_FORMAT: "pcmu",
  OPENAI_API_KEY: "unused", OPENAI_REALTIME_URL: openai.url, OPENAI_MODEL: "simulated",
  TWILIO_ACCOUNT_SID: "AC0", TWILIO_AUTH_TOKEN: AUTH_TOKEN, TWILIO_API_BASE_URL: twilio.apiUrl,
}), { logger: false, embedder: { embed: async () => { throw new Error("The demo does not call OpenAI"); } } });

const { query } = server.db;
await query("UPDATE tenants SET twilio_phone = $1 WHERE id = 1", [CLINIC]);
await query("UPDATE business_info SET business_name = 'Tranquil Touch', time_zone = $1 WHERE tenant_id = 1", [TIME_ZONE]);
await query("DELETE FROM appointments WHERE caller_phone = ANY($1)", [[MAYA, THEO]]);
await server.app.listen({ port: 0, host: "127.0.0.1" });
const url = `http://127.0.0.1:${portOf(server.app.server)}`;

async function call(title: string, from: string, lines: [cue: RegExp, line: string][]) {
  console.log(`\n=== ${title} (${from})`);
  const caller = await twilio.dial(url, { from, to: CLINIC, playbackMs: 5 });
  let heardUpTo = 0;
  for (const [cue, line] of lines) {
    await caller.hears(cue, { from: heardUpTo });
    await caller.finishesListening();
    heardUpTo = caller.heard.length;
    caller.say(line);
  }
  await caller.callEnds();
  await Promise.all([...server.sessions].map((session) => session.done));

  const { rows: events } = await query(
    `SELECT e.at_ms, e.type, e.data FROM call_events e JOIN calls c ON c.id = e.call_id WHERE c.call_sid = $1 ORDER BY e.seq`,
    [caller.callSid]
  );
  for (const { at_ms: at, type, data } of events) {
    const lines: Record<string, () => string> = {
      caller_said: () => `Caller  ${data.text}`,
      assistant_said: () => `Sarah   ${data.text}`,
      tool_call: () => `        [${data.name} -> ${data.reason ?? data.status}, ${data.durationMs} ms]`,
    };
    const line = lines[type]?.();
    if (line) console.log(`${(at / 1000).toFixed(1).padStart(5)}s  ${line}`);
  }
}

try {
  await call("Maya books Tuesday at 2", MAYA, [
    [/help\?$/, "Hi, do you have anything next Tuesday?"],
    [/works for you\?$/, "Two would be great."],
    [/name\?$/, "Maya Chen."],
    [/Anything else\?$/, "No, that's it. Thanks!"],
  ]);
  await call("Theo wants an overlapping time", THEO, [
    [/help\?$/, "This is Theo Banks. Can I come in Tuesday at 2:15?"],
    [/instead\?$/, "Three works."],
    [/Anything else\?$/, "Nope, bye."],
  ]);
  await call("Maya calls back to move it", MAYA, [
    [/help\?$/, "Hi, I need to move my appointment."],
    [/instead\?$/, "Is 10:30 that morning okay?"],
    [/Anything else\?$/, "That's all, thank you."],
  ]);
  const { rows } = await query(
    "SELECT caller_name, to_char(scheduled_at AT TIME ZONE $1, 'Dy Mon DD HH12:MI AM') AS at FROM appointments WHERE caller_phone = ANY($2) AND status = 'booked' ORDER BY scheduled_at",
    [TIME_ZONE, [MAYA, THEO]]
  );
  console.log("\n=== Appointments in the database");
  for (const { caller_name: name, at } of rows) console.log(`${at}  ${name}`);
} finally {
  await twilio.close();
  await server.shutdown();
  await openai.close();
}
