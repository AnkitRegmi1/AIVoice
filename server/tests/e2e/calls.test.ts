import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { needsDatabase } from "../support/database.ts";
import type { DialOptions, FakeCaller } from "../support/fake-twilio.ts";
import { noCalendar, startHarness, type Harness } from "../support/harness.ts";
import { must } from "../support/helpers.ts";

// Each test is a phone call (or fifty) through real sockets into the real server and a real database.

let h: Harness;
before(async () => { if (!needsDatabase.skip) h = await startHarness(); });
// A failed test must not leave a caller on the line for the next one to wait for.
afterEach(() => h?.twilio.hangUpAll());
after(() => h?.close());

const callRow = async (harness: Harness, { callSid }: FakeCaller) => (await harness.rows("SELECT * FROM calls WHERE call_sid = $1", [callSid]))[0];
const eventsOf = async (harness: Harness, call: FakeCaller) =>
  harness.rows("SELECT e.* FROM call_events e JOIN calls c ON c.id = e.call_id WHERE c.call_sid = $1 ORDER BY seq", [call.callSid]);

async function greeted(harness: Harness, options?: DialOptions) {
  const call = await harness.dial(options);
  await call.hears(/AI assistant\./);
  return call;
}

test("a caller books, says goodbye, and the whole call is recorded", needsDatabase, async () => {
  const call = await greeted(h, { from: "+15551230001" });
  const result = await call.ask("book|Dana Reyes|2030-01-03T14:00");
  assert.deepEqual(
    { status: result.status, name: result.name, weekday: result.weekday, time: result.time },
    { status: "booked", name: "Dana Reyes", weekday: "Thursday", time: "14:00" }
  );
  call.say("bye");
  await call.callEnds();
  await h.settled();

  assert.equal(call.ended, "api", "hung up through Twilio's API, so the apology in the TwiML is not played");
  assert.match(call.heard, /Have a good day!$/);
  const [appointment] = await h.rows("SELECT * FROM appointments WHERE call_sid = $1", [call.callSid]);
  assert.equal(appointment.scheduled_at.toISOString(), "2030-01-03T20:00:00.000Z", "2 PM in Chicago");
  assert.equal(appointment.caller_phone, "+15551230001");

  const row = await callRow(h, call);
  assert.deepEqual([row.status, row.end_reason, row.outcome, row.summary], ["ended", "completed", "booked", "Test call."]);
  assert.match(row.transcript, /^Assistant: Hello.*\nCaller: book\|Dana Reyes/s);
  const events = await eventsOf(h, call);
  const tool = must(events.find((event) => event.type === "tool_call" && event.data.name === "book_appointment"));
  assert.equal(tool.data.status, "booked");
  assert.ok(tool.data.durationMs >= 0);
  assert.ok(events.some((event) => event.type === "reply_started"));
  assert.ok(events.at(-1).data.estimatedCostUsd > 0);
});

test("fifty callers want the same slot at once: exactly one gets it", needsDatabase, async () => {
  const calls = await Promise.all(Array.from({ length: 50 }, (_, i) => greeted(h, { from: `+1555200${String(i).padStart(4, "0")}` })));
  const results = await Promise.all(calls.map((call, i) => call.ask(`book|Caller ${i}|2030-01-04T10:00`)));

  assert.equal(results.filter((result) => result.status === "booked").length, 1);
  assert.equal(results.filter((result) => result.reason === "slot_taken").length, 49);
  const booked = await h.rows("SELECT caller_name FROM appointments WHERE scheduled_at = '2030-01-04T16:00Z'");
  assert.equal(booked.length, 1);
  assert.equal(booked[0].caller_name, results.find((result) => result.status === "booked")?.name, "the winner is who we told");

  calls.forEach((call) => call.hangUp());
  await h.settled();
  const sids = calls.map((call) => call.callSid);
  const [{ count }] = await h.rows("SELECT count(*)::int FROM calls WHERE status = 'ended' AND call_sid = ANY($1)", [sids]);
  assert.equal(count, 50);
});

test("callers can move and cancel their own appointments, and nobody else's", needsDatabase, async () => {
  const owner = await greeted(h, { from: "+15551230002" });
  const booking = await owner.ask("book|Lee Park|2030-01-07T09:00");
  owner.hangUp();

  const stranger = await greeted(h, { from: "+15551239999" });
  assert.deepEqual((await stranger.ask("list")).appointments, []);
  assert.equal((await stranger.ask(`cancel|${booking.appointment_id}`)).reason, "not_found");
  assert.equal((await stranger.ask(`move|${booking.appointment_id}|2030-01-07T11:00`)).reason, "not_found");
  await stranger.ask("book|Sam Fox|2030-01-07T13:00");
  stranger.hangUp();

  const again = await greeted(h, { from: "+15551230002" });
  assert.deepEqual((await again.ask("list")).appointments?.map(({ time }) => time), ["09:00"]);
  assert.equal((await again.ask(`move|${booking.appointment_id}|2030-01-07T13:15`)).reason, "slot_taken");
  assert.equal((await again.ask("list")).appointments?.[0]?.time, "09:00", "a failed move keeps the original");
  assert.equal((await again.ask(`move|${booking.appointment_id}|2030-01-07T09:30`)).status, "rescheduled", "may overlap its own old time");
  assert.equal((await again.ask(`cancel|${booking.appointment_id}`)).status, "cancelled");
  assert.equal((await again.ask("book|Lee Park|2030-01-07T09:30")).status, "booked", "cancelling frees the slot");
  again.hangUp();
});

test("withheld numbers only reach bookings from the same call", needsDatabase, async () => {
  const first = await greeted(h, { from: "anonymous" });
  const booking = await first.ask("book|Ann|2030-01-08T09:00");
  assert.equal((await first.ask("list")).appointments?.length, 1);
  first.hangUp();
  const second = await greeted(h, { from: "anonymous" });
  assert.deepEqual((await second.ask("list")).appointments, []);
  assert.equal((await second.ask(`cancel|${booking.appointment_id}`)).reason, "not_found");
  second.hangUp();
});

test("hours, past dates and mislabelled time zones are refused in code", needsDatabase, async () => {
  const call = await greeted(h, { from: "+15551230003" });
  assert.equal((await call.ask("book|A|2030-01-06T10:00")).reason, "outside_hours", "Sunday");
  assert.equal((await call.ask("book|A|2030-01-03T17:30")).reason, "outside_hours", "would end after closing");
  assert.equal((await call.ask("book|A|2030-01-02T08:00")).reason, "in_past");
  assert.equal((await call.ask("book|A|2030-01-03T14:00:00Z")).reason, "invalid_time", "2 PM UTC is 8 AM in Chicago");
  call.hangUp();
});

test("talking over the assistant stops it, and it answers the new question", needsDatabase, async (t) => {
  const slow = await startHarness({
    wordDelayMs: 5,
    brain: (input) => (input.type === "caller" && input.text === "wait" ? [{ say: "Go ahead." }] : [{ say: Array(200).fill("blah").join(" ") }]),
  });
  t.after(() => slow.close());
  const call = await slow.dial({ playbackMs: 20 });
  await call.hears(/(blah ){10}/);
  call.say("wait");
  await call.hears(/Go ahead\./);

  assert.ok(call.clears >= 1, "Twilio was told to drop queued audio");
  const model = must(slow.openai.connections[0]);
  assert.ok(model.received.some(({ type }) => type === "response.cancel"));
  const heardMs = must(model.received.find(({ type }) => type === "conversation.item.truncate")?.audio_end_ms);
  const sentMs = call.heard.length / 8;
  assert.ok(heardMs < sentMs, `told the model ${heardMs}ms was heard of ${sentMs}ms sent`);
  assert.deepEqual(slow.openai.protocolErrors, []);
  call.hangUp();
});

test("hanging up while a booking is being saved still leaves an accurate record", needsDatabase, async (t) => {
  const { promise: started, resolve: checking } = Promise.withResolvers<void>();
  const calendar = { ...noCalendar, busyIntervals: async () => { checking(); await sleep(50); return []; } };
  const slow = await startHarness({ calendar });
  t.after(() => slow.close());
  const call = await greeted(slow);
  call.say("book|Quick Quitter|2030-01-03T10:00");
  await started;
  call.hangUp();
  while (slow.sessions.size) await sleep(5);

  assert.equal((await slow.rows("SELECT 1 FROM appointments WHERE call_sid = $1", [call.callSid])).length, 1);
  const row = await callRow(slow, call);
  assert.deepEqual([row.outcome, row.end_reason], ["booked", "caller_hangup"]);
});

test("losing the AI mid-call plays an apology, keeps the booking, and does not affect other calls", needsDatabase, async () => {
  const [lost, other] = [await greeted(h, { from: "+15551230004" }), await greeted(h, { from: "+15551230005" })];
  await lost.ask("book|Kept|2030-01-09T09:00");
  must(h.openai.connections.at(-2)).drop();
  await lost.callEnds();
  assert.equal(lost.ended, "stream_closed", "Twilio moves on to the <Say> apology");
  assert.match(lost.twiml, /<\/Connect>\s*<Say>Sorry/);
  assert.equal((await other.ask("list")).status, "ok");
  other.hangUp();
  await h.settled();
  assert.deepEqual([(await callRow(h, lost)).end_reason, (await callRow(h, lost)).outcome], ["model_connection_lost", "booked"]);
});

test("a calendar that cannot be checked never produces a booking", needsDatabase, async (t) => {
  const broken = await startHarness({ calendar: { ...noCalendar, busyIntervals: async () => { throw new Error("Google is down"); } } });
  t.after(() => broken.close());
  const call = await greeted(broken);
  const booking = await call.ask("book|A|2030-01-03T10:00");
  assert.equal(booking.status, "error");
  assert.match(must(booking.guidance), /Do not say anything was booked/);
  assert.equal((await call.ask("check|2030-01-03")).status, "error");
  assert.equal((await broken.rows("SELECT 1 FROM appointments")).length, 0);
  call.hangUp();
});

test("repeated model failures end the call instead of leaving silence", needsDatabase, async (t) => {
  const failing = await startHarness({ brain: () => [{ fail: true }] });
  t.after(() => failing.close());
  const call = await failing.dial();
  await call.callEnds();
  assert.equal(must(failing.openai.connections[0]).received.filter(({ type }) => type === "response.create").length, 3);
  await failing.settled();
  assert.equal((await callRow(failing, call)).end_reason, "model_failed");
});

test("shutdown stops taking calls, waits, then saves the ones still open", needsDatabase, async (t) => {
  const stopping = await startHarness({ env: { SHUTDOWN_GRACE_MS: "300" } });
  t.after(() => stopping.close());
  const call = await greeted(stopping);
  const done = stopping.shutdown();
  await sleep(50);
  assert.equal((await fetch(`${stopping.url}/readyz`)).status, 503);
  assert.equal((await call.ask("list")).status, "ok", "calls in progress keep working");
  // Read as soon as the call is saved, before the server closes its database pool.
  const row = await must([...stopping.sessions][0]).done.then(() => callRow(stopping, call));
  await done;
  assert.equal(row.end_reason, "server_shutdown");
});

test("transcripts can be switched off", needsDatabase, async (t) => {
  const quiet = await startHarness({ env: { CALL_TRANSCRIPTS: "off" } });
  t.after(() => quiet.close());
  const call = await greeted(quiet);
  await call.ask("book|Private Person|2030-01-03T10:00");
  call.hangUp();
  while (quiet.sessions.size) await sleep(5);
  assert.equal(must(quiet.openai.connections[0]?.session).audio.input.transcription, undefined);
  assert.doesNotMatch(call.twiml, /transcribed/, "and then there is nothing to announce");
  const row = await callRow(quiet, call);
  assert.equal(row.transcript, null);
  assert.equal(row.outcome, "booked");
  assert.doesNotMatch(JSON.stringify(await eventsOf(quiet, call)), /Private Person/);
});

test("only Twilio can open calls, and a stream token works once, for its own call", needsDatabase, async () => {
  const form = { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "To=%2B15559990000&CallSid=CA1" };
  assert.equal((await fetch(`${h.url}/voice`, form)).status, 403);
  await assert.rejects(h.dial({ to: "+15550000000" }), /404/);

  const streamUrl = `${h.url.replace("http", "ws")}/stream`;
  const unsigned = new WebSocket(streamUrl);
  await assert.rejects(new Promise((_, reject) => unsigned.on("error", reject)), /403/);

  const call = await greeted(h);
  const { token } = call;
  const modelsBefore = h.openai.connections.length;
  for (const callSid of [call.callSid, "CAother"]) {
    const socket = new WebSocket(streamUrl, { headers: { "X-Twilio-Signature": h.twilio.sign(`${h.publicUrl}/stream`) } });
    const closed = new Promise((resolve) => socket.on("close", resolve));
    socket.on("open", () => socket.send(JSON.stringify({
      event: "start",
      start: { streamSid: "MZ1", callSid, customParameters: { token }, mediaFormat: { encoding: "audio/x-mulaw", sampleRate: 8000, channels: 1 } },
    })));
    assert.equal(await closed, 1008);
  }
  assert.equal(h.openai.connections.length, modelsBefore, "rejected streams never reach OpenAI");
  call.hangUp();
});

test("two tools in one turn: the assistant answers with both results known", needsDatabase, async () => {
  const call = await greeted(h, { from: "+15551230006" });
  const model = must(h.openai.connections.at(-1));
  await call.ask("both|2030-01-10");
  await call.ask("list"); // a full extra turn, so any surplus reply would have surfaced
  const sent = model.received.map(({ type }) => type).filter((type) => type !== "input_audio_buffer.append");
  assert.equal(sent.filter((type) => type === "conversation.item.create").length, 3);
  assert.deepEqual(model.protocolErrors, []);
  call.hangUp();
});

test("a tool that finishes while the assistant is still talking waits its turn", needsDatabase, async (t) => {
  const slow = await startHarness({
    wordDelayMs: 5,
    brain: ({ type }) => ({
      greeting: [{ say: "Hi." }],
      caller: [{ tool: "find_my_appointments" }, { say: "Let me take a careful look at that for you now." }],
      tools: [{ say: "Nothing booked." }],
    })[type],
  });
  t.after(() => slow.close());
  const call = await slow.dial();
  await call.hears(/Hi\./);
  call.say("What do I have?");
  await call.hears(/for you now\.Nothing booked\.$/);
  assert.deepEqual(slow.openai.protocolErrors, []);
});

test("the server never breaks the realtime protocol", needsDatabase, async () => {
  assert.deepEqual(h.openai.protocolErrors, []);
});
