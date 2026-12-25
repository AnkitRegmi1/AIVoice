import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test, type TestContext } from "node:test";
import { CallSession } from "../../src/call/call-session.ts";
import type { Toolset, ToolResult } from "../../src/call/tools.ts";
import { loadConfig } from "../../src/config.ts";
import type { CallRecord } from "../../src/call/recorder.ts";
import type { Log } from "../../src/log.ts";
import { ONE_OF_EACH } from "../support/business.ts";
import { must } from "../support/helpers.ts";

/** Any message either side sends. Tests read only the fields they expect. */
interface Message {
  type?: string;
  event?: string;
  mark?: { name: string };
  audio_end_ms?: number;
}

// Exact event orderings that real sockets produce only occasionally.

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

class Socket extends EventEmitter {
  readyState = 1;
  sent: Message[] = [];
  send(raw: string) { this.sent.push(JSON.parse(raw)); }
  close() { this.readyState = 3; this.emit("close"); }
  receive(message: object) { this.emit("message", JSON.stringify(message)); }
  count(type: string) { return this.sent.filter((message) => message.type === type).length; }
}

async function startSession(t: TestContext, { run = async () => ({ output: { status: "ok" } }) }: { run?: Toolset["run"] } = {}) {
  const twilio = new Socket();
  const model = new Socket();
  const log: Log = { child: () => log, info() {}, warn() {}, error() {} };
  const ended: string[] = [];
  const saved: CallRecord[] = [];
  const session = new CallSession(twilio, {
    log,
    config: loadConfig({
      DATABASE_URL: "x", OPENAI_API_KEY: "x", TWILIO_ACCOUNT_SID: "x", TWILIO_AUTH_TOKEN: "x", BASE_URL: "https://x.test", AUDIO_FORMAT: "pcmu",
    }),
    twilio: {
      consumeStreamToken: () => ({ tenantId: 1, callSid: "CA1", callerPhone: null }),
      endCall: async (callSid) => { ended.push(callSid); },
    },
    calls: { start: async () => {}, finish: async (record) => { saved.push(record); } },
    loadBusiness: async () => ({ tenantId: 1, name: "Clinic", timeZone: "UTC", weeklyHours: null, ...ONE_OF_EACH }),
    toolset: { definitions: [], run },
    connectModel: () => model,
  });
  t.after(() => session.close("test_over")); // Otherwise its call timers keep the process alive.
  twilio.receive({ event: "start", start: { streamSid: "MZ1", callSid: "CA1", customParameters: {}, mediaFormat: { encoding: "audio/x-mulaw", sampleRate: 8000, channels: 1 } } });
  model.emit("open");
  await tick();
  model.receive({ type: "session.updated" });
  assert.equal(model.count("response.create"), 1, "greets");
  model.receive({ type: "response.created", response: { id: "r1" } });
  const tool = (name: string) => model.receive({ type: "response.function_call_arguments.done", call_id: name, name, arguments: "{}" });
  const audio = (response: string) => model.receive({ type: "response.output_audio.delta", response_id: response, item_id: `item-${response}`, delta: Buffer.alloc(80).toString("base64") });
  const done = (id: string, status = "completed") => model.receive({ type: "response.done", response: { id, status } });
  const playAll = () => twilio.sent.filter(({ event }) => event === "mark").forEach(({ mark }) => twilio.receive({ event: "mark", mark }));
  return { twilio, model, session, ended, saved, tool, audio, done, playAll };
}

function deferredTools() {
  const waiting = new Map<string, () => void>();
  const run: Toolset["run"] = (name) => new Promise<ToolResult>((resolve) => {
    waiting.set(name, () => resolve({ output: { status: "ok" } }));
  });
  return { finish: (name: string) => must(waiting.get(name))(), run };
}

test("one reply covers a fast tool and a slow one from the same turn", async (t) => {
  const { finish, run } = deferredTools();
  const s = await startSession(t, { run });
  s.tool("fast");
  finish("fast");
  await tick();
  s.tool("slow");
  s.done("r1");
  assert.equal(s.model.count("response.create"), 1, "still waiting for the slow tool");
  finish("slow");
  await tick();
  assert.equal(s.model.count("response.create"), 2);
  assert.equal(s.model.sent.at(-1)?.type, "response.create", "asked after both results were sent");
});

test("a retry already under way is not requested twice", async (t) => {
  const { finish, run } = deferredTools();
  const s = await startSession(t, { run });
  s.tool("slow");
  s.done("r1", "failed");
  assert.equal(s.model.count("response.create"), 2, "retries the failed response");
  finish("slow");
  await tick();
  assert.equal(s.model.count("response.create"), 2, "waits for the retry to start");
  s.model.receive({ type: "response.created", response: { id: "r2" } });
  s.done("r2");
  assert.equal(s.model.count("response.create"), 3, "then speaks about the tool result");
});

test("a tool result does not make the assistant talk over the caller", async (t) => {
  const { finish, run } = deferredTools();
  const s = await startSession(t, { run });
  s.tool("slow");
  s.done("r1");
  s.model.receive({ type: "input_audio_buffer.speech_started", item_id: "c1" });
  finish("slow");
  await tick();
  assert.equal(s.model.count("response.create"), 1, "the model answers by itself when the caller stops");
});

test("the same tool call delivered twice runs once", async (t) => {
  let runs = 0;
  const s = await startSession(t, { run: async () => { runs += 1; return { output: { status: "ok" } }; } });
  s.tool("same");
  s.tool("same");
  await tick();
  assert.equal(runs, 1);
});

test("hanging up waits until the goodbye has been played", async (t) => {
  const s = await startSession(t, { run: async () => ({ output: { status: "ending" }, endsCall: true }) });
  s.audio("r1");
  s.tool("end_call");
  s.done("r1");
  await tick();
  assert.deepEqual(s.ended, []);
  s.playAll();
  await s.session.done;
  assert.deepEqual(s.ended, ["CA1"]);
  assert.equal(s.saved[0]?.endReason, "completed");
});

test("speaking during the goodbye keeps the call open", async (t) => {
  const s = await startSession(t, { run: async () => ({ output: { status: "ending" }, endsCall: true }) });
  s.audio("r1");
  s.tool("end_call");
  s.done("r1");
  await tick();
  s.model.receive({ type: "input_audio_buffer.speech_started", item_id: "c1" });
  s.playAll();
  await tick();
  assert.deepEqual(s.ended, []);
  assert.equal(s.twilio.readyState, 1);
});

test("audio from an interrupted response is dropped", async (t) => {
  const s = await startSession(t);
  s.audio("r1");
  s.model.receive({ type: "input_audio_buffer.speech_started", item_id: "c1" });
  const before = s.twilio.sent.length;
  s.audio("r1");
  assert.equal(s.twilio.sent.length, before);
  assert.deepEqual(s.model.sent.find(({ type }) => type === "conversation.item.truncate")?.audio_end_ms, 0, "nothing was acknowledged as played");
});
