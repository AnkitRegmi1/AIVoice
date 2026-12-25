import assert from "node:assert/strict";
import { test } from "node:test";
import { openAIToTwilio, twilioToOpenAI } from "../../src/call/audio.ts";
import { Playback } from "../../src/call/playback.ts";
import { buildInstructions } from "../../src/call/prompt.ts";
import { CallRecorder } from "../../src/call/recorder.ts";
import { ONE_OF_EACH } from "../support/business.ts";
import { ConfigError, loadConfig } from "../../src/config.ts";
import { addUsage, emptyUsage, estimateCostUsd } from "../../src/domain/cost.ts";
import { normalizeCallerPhone } from "../../src/domain/phone.ts";
import { sslOptions } from "../../src/data/database.ts";
import { buildSessionUpdate } from "../../src/integrations/openai-realtime.ts";

const ENV = {
  DATABASE_URL: "postgres://localhost/x", OPENAI_API_KEY: "k", TWILIO_ACCOUNT_SID: "AC", TWILIO_AUTH_TOKEN: "t", BASE_URL: "https://x.test/",
};

test("configuration fails at startup, not on the first call", () => {
  const config = loadConfig(ENV);
  assert.equal(config.openai.model, "gpt-realtime-2.1");
  assert.equal(config.baseUrl, "https://x.test");
  assert.throws(() => loadConfig({}), /DATABASE_URL, OPENAI_API_KEY/);
  assert.throws(() => loadConfig({ ...ENV, OPENAI_MODEL: "gpt-4o-realtime-preview" }), /shut down/);
  assert.throws(() => loadConfig({ ...ENV, VAD_SILENCE_MS: "fast" }), ConfigError);
  assert.throws(() => loadConfig({ ...ENV, AUDIO_FORMAT: "mp3" }), ConfigError);
});

test("session settings match the GA Realtime schema", () => {
  const { session } = buildSessionUpdate(loadConfig(ENV), { instructions: "Hi", tools: [] });
  assert.equal(session.type, "realtime");
  assert.deepEqual(session.audio.input.transcription, { model: "gpt-transcribe", languages: ["en"] });
  assert.deepEqual(session.audio.output.format, { type: "audio/pcm", rate: 24000 });
  const pcmu = buildSessionUpdate(loadConfig({ ...ENV, AUDIO_FORMAT: "pcmu" }), { instructions: "", tools: [] });
  assert.deepEqual(pcmu.session.audio.input.format, { type: "audio/pcmu" });
});

test("the prompt discloses the AI, states the date, and invents nothing about the business", () => {
  const business = { name: "Smile $& Dental", timeZone: "America/Chicago", weeklyHours: null, hoursText: "By appointment", ...ONE_OF_EACH };
  const text = buildInstructions({ business, callerPhone: null, now: new Date("2026-12-25T03:00:00Z"), transcribed: false });
  assert.match(text, /You are an AI\. Say so in your greeting/);
  assert.doesNotMatch(text, /real, human|massage/i);
  assert.match(text, /this is Sarah, the AI assistant/);
  assert.match(text, /Smile \$& Dental/, "names with $ are inserted literally");
  assert.match(text, /It is Thursday 2026-12-24, 21:00/, "still the 24th in Chicago");
  assert.match(text, /Hours: By appointment/);
  assert.match(text, /number is withheld/);
  assert.doesNotMatch(text, /Staff who take bookings|is transcribed|# Texts/, "nothing is mentioned that does not apply");
});

test("playback reports only what the caller really heard", () => {
  const playback = new Playback();
  const first = playback.queue("item1", 100);
  const second = playback.queue("item1", 200);
  playback.acknowledge(first);
  assert.deepEqual(playback.interrupt(), [{ itemId: "item1", audioEndMs: 100 }]);
  const third = playback.queue("item2", 50);
  playback.acknowledge(second);
  assert.equal(playback.pending, true, "marks for discarded audio do not count");
  playback.acknowledge(third);
  assert.equal(playback.pending, false);
});

test("audio survives conversion between Twilio and OpenAI formats", () => {
  const tone = Int16Array.from({ length: 2400 }, (_, i) => 8000 * Math.sin((2 * Math.PI * 440 * i) / 24000));
  const mulaw = openAIToTwilio(Buffer.from(tone.buffer).toString("base64"));
  assert.equal(Buffer.from(mulaw, "base64").length, 800, "100 ms at 8 kHz");
  const back = Buffer.from(twilioToOpenAI(mulaw), "base64");
  const samples = new Int16Array(back.buffer, back.byteOffset, back.length / 2);
  assert.ok(Math.abs(samples.length - 2400) <= 3);
  const peak = Math.max(...samples.slice(600, 1800));
  assert.ok(peak > 7000 && peak < 9000, `peak ${peak}`);
});

test("the trace is in spoken order even though transcripts arrive late", () => {
  const recorder = new CallRecorder({ model: "gpt-realtime-2.1", transcripts: true });
  recorder.speech("assistant", "Sure.", 20);
  recorder.speech("caller", "Can I book?", 10);
  recorder.toolCall({ name: "book_appointment", args: {}, output: { status: "booked" }, durationMs: 5.4 });
  const { transcript, outcome, events } = recorder.finish("completed");
  assert.equal(transcript, "Caller: Can I book?\nAssistant: Sure.");
  assert.equal(outcome, "booked");
  assert.ok(events.some(({ type }) => type === "call_ended"));
});

test("cost counts cached tokens once and refuses to price unknown models", () => {
  const usage = addUsage(emptyUsage(), {
    input_token_details: { text_tokens: 1_000_000, audio_tokens: 1_000_000, cached_tokens_details: { text_tokens: 500_000, audio_tokens: 0 } },
    output_token_details: { text_tokens: 0, audio_tokens: 1_000_000 },
  });
  assert.equal(estimateCostUsd("gpt-realtime-2.1", usage), 0.5 * 4 + 0.5 * 0.4 + 32 + 64);
  assert.equal(estimateCostUsd("something-else", usage), null);
  assert.deepEqual(addUsage(emptyUsage(), undefined), emptyUsage());
});

test("withheld caller IDs identify nobody", () => {
  assert.equal(normalizeCallerPhone(" +15551230000 "), "+15551230000");
  for (const from of ["anonymous", "Restricted", "+266696687", "client:web", "", null, undefined]) assert.equal(normalizeCallerPhone(from), null);
});

test("hosted databases get TLS, local ones do not", () => {
  assert.equal(sslOptions("postgres://u:p@localhost:5432/app"), undefined);
  assert.equal(sslOptions("postgres://u:p@127.0.0.1:5432/app"), undefined);
  assert.deepEqual(sslOptions("postgres://u:p@aws-0.pooler.supabase.com:6543/postgres"), { rejectUnauthorized: false });
  assert.deepEqual(sslOptions("postgres://u:p@demo.rds.amazonaws.com:5432/app"), { rejectUnauthorized: false });
  assert.equal(sslOptions("postgres://u:p@db.example.com:5432/app"), undefined);
});
