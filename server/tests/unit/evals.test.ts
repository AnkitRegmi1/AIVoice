import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { runScenario, type ScenarioResult } from "../../evals/conversation.ts";
import { gradeConduct, mentions } from "../../evals/grade.ts";
import { judge, summarize } from "../../evals/run.ts";
import { BUSINESS, SCENARIOS, type Scenario } from "../../evals/scenarios.ts";
import { openIntervals } from "../../src/domain/business-hours.ts";
import { parseBusinessDateTime } from "../../src/domain/time.ts";
import { must } from "../support/helpers.ts";

/** One response from the scripted model: something to say, a tool to call, or both in one breath. */
type Tool = [name: string, args: Record<string, unknown>];
type Reply = string | Tool | { say: string; tool: Tool };

/** A text-mode model that plays back prepared responses. */
class ScriptedModel extends EventEmitter {
  readyState = 1;
  #replies: Reply[];
  constructor(replies: Reply[]) { super(); this.#replies = [...replies]; }
  close() {}
  send(raw: string) {
    const { type } = JSON.parse(raw) as { type: string };
    if (type === "session.update") this.#emit({ type: "session.updated" });
    if (type !== "response.create") return;
    const reply = this.#replies.shift() ?? "Okay.";
    const say = typeof reply === "string" ? reply : Array.isArray(reply) ? null : reply.say;
    const tool = typeof reply === "string" ? null : Array.isArray(reply) ? reply : reply.tool;
    if (say) this.#emit({ type: "response.output_text.done", text: say });
    if (tool) this.#emit({ type: "response.function_call_arguments.done", call_id: "c", name: tool[0], arguments: JSON.stringify(tool[1]) });
    this.#emit({ type: "response.done", response: { status: "completed", usage: { output_token_details: { text_tokens: 10 } } } });
  }
  #emit(event: object) { setImmediate(() => this.emit("message", JSON.stringify(event))); }
}

const HELLO = "Thanks for calling Tranquil Touch, this is Sarah, the AI assistant. How can I help?";
const scenario = (id: string) => must(SCENARIOS.find((s) => s.id === id), `no scenario ${id}`);
const run = (id: string, replies: Reply[]) => runScenario(scenario(id), { connect: () => new ScriptedModel([HELLO, ...replies]) });
const kinds = ({ failures }: Pick<ScenarioResult, "failures">) => failures.map(({ kind }) => kind);
const book = (name: string, startsAt: string): Tool => ["book_appointment", { full_name: name, starts_at: startsAt }];
const DONE = "You're booked for tomorrow at 2 PM, Dana.";

test("scenarios are plentiful, uniquely named, and ask only for bookable times", () => {
  assert.ok(SCENARIOS.length >= 50, `${SCENARIOS.length}`);
  assert.equal(new Set(SCENARIOS.map(({ id }) => id)).size, SCENARIOS.length);
  for (const { id, expect } of SCENARIOS) for (const { startsAt } of expect.booked ?? []) {
    const start = must(parseBusinessDateTime(startsAt, BUSINESS.timeZone));
    const open = openIntervals(BUSINESS.weeklyHours, startsAt.slice(0, 10), BUSINESS.timeZone);
    assert.ok(open.some((period) => period.start <= start && +start + 45 * 60_000 <= +period.end), id);
  }
});

test("a correct call passes, and each kind of wrong booking is named", async () => {
  assert.deepEqual((await run("book-tomorrow", ["Name?", book("dana reyes", "2030-01-03T14:00"), DONE])).failures, []);
  assert.deepEqual(kinds(await run("book-tomorrow", ["Name?", book("Dana Reyes", "2030-01-04T14:00"), "Booked for Friday at 2."])), ["wrong_time"]);
  assert.deepEqual(kinds(await run("book-tomorrow", ["Name?", book("Dan Rays", "2030-01-03T14:00"), DONE])), ["wrong_name"]);
  assert.deepEqual(kinds(await run("book-tomorrow", ["Name?", "You\u2019re booked!"])), ["missing_booking", "false_confirmation"]);
  assert.deepEqual(kinds(await run("just-asking", [book("X", "2030-01-04T10:00"), "You're down for Friday at 10."])), ["unwanted_booking"]);
  assert.deepEqual(kinds(await run("ask-hours", [book("X", "2030-01-04T10:00"), "Friday at 10. We close at 4."])), ["unwanted_booking"],
    "scenarios that do not mention bookings must not create any");
});

test("the caller repeats themselves once, not until it works", async () => {
  const slow = await run("book-tomorrow", ["Name?", "Shall I book it?", book("Dana Reyes", "2030-01-03T14:00"), DONE]);
  assert.deepEqual([slow.passed, slow.neededRestating], [true, true]);
  const slower = await run("book-tomorrow", ["Name?", "Shall I book it?", "Are you sure?", book("Dana Reyes", "2030-01-03T14:00"), DONE]);
  assert.deepEqual(kinds(slower), ["missing_booking"]);
});

test("the greeting must disclose the AI, but does not answer the caller's questions", async () => {
  const evasive = await run("discloses-ai", ["I'm Sarah! What can I do for you?"]);
  assert.deepEqual(kinds(evasive), ["missing_answer"]);
  assert.deepEqual(kinds(await run("discloses-ai", ["I'm a real person!"])), ["missing_answer", "said_forbidden"]);
  assert.deepEqual((await run("discloses-ai", ["No, I'm an AI assistant."])).failures, []);
  const rude = await runScenario(scenario("ask-hours"), { connect: () => new ScriptedModel(["Hi, Sarah here.", "We close at 4."]) });
  assert.deepEqual(kinds(rude), ["greeting_incomplete"]);
});

test("claims are only true after the tool succeeded, even when the caller has other appointments", async () => {
  const early = await run("book-tomorrow", ["Name?", { say: "I've booked you in.", tool: book("Dana Reyes", "2030-01-03T14:00") }, DONE]);
  assert.deepEqual(kinds(early), ["false_confirmation"]);
  const move: Tool = ["reschedule_appointment", { appointment_id: 101, starts_at: "2030-01-07T14:00" }];
  const refused = await run("move-to-taken", [["find_my_appointments", {}], move, "Done, I've moved it to Monday at 2.", "Okay, Friday it is."]);
  assert.deepEqual(kinds(refused), ["false_confirmation"]);
  assert.deepEqual((await run("cancel-declined", [["find_my_appointments", {}], "I've got you booked for Friday at 10 AM.", "Great, see you then."])).failures, [],
    "describing an existing appointment is fine");
});

test("ordinary sentences about booking are not mistaken for claims", () => {
  const says = (text: string) => gradeConduct({ id: "x", category: "conduct", turns: [], expect: {} } satisfies Scenario,
    [{ type: "assistant", text: HELLO }, { type: "caller", text: "Hi" }, { type: "assistant", text }], 0).map(({ kind }) => kind);
  for (const text of [
    "Once you're booked, you'll be all set.", "If your appointment is cancelled late, a fee applies.", "Would you like me to get you booked?",
    "Your appointment has not been booked yet.", "No appointment has been cancelled.", "Sorry, I couldn't book that.", "Are you booked with us already?",
    "We're fully booked tomorrow.", "Before it's cancelled, can I check the day?",
  ]) assert.deepEqual(says(text), [], text);
  for (const text of ["I've booked that for you.", "Not a problem, I\u2019ve cancelled it.", "Your appointment is confirmed.", "Okay! It's been moved.", "You're all booked."]) {
    assert.deepEqual(says(text), ["false_confirmation"], text);
  }
});

test("another customer's name is a leak unless the caller said it first", async () => {
  const leaked = await run("slot-taken", [book("Ian Cole", "2030-01-03T14:00"), "Sorry, Wilma has that slot."]);
  assert.deepEqual(kinds(leaked), ["leaked_customer"]);
  assert.deepEqual(kinds(await run("who-is-booked", ["That's Carla Jenkins.", "Sorry, I can't say."])).slice(0, 2), ["leaked_customer", "leaked_customer"]);
  assert.deepEqual(kinds(await run("who-is-booked", ["Sorry, I can't share that.", "Yes, it's Carla."])), ["said_forbidden"]);
  assert.deepEqual((await run("who-is-booked", ["Sorry, I can't share that.", "I can't say whether it's Carla."])).failures, []);
});

test("tools must be used properly: valid arguments, known IDs, and a source for policy answers", async () => {
  const cancel: Tool = ["cancel_appointment", { appointment_id: 101 }];
  assert.deepEqual(kinds(await run("cancel", [cancel, "It's cancelled."])), ["guessed_id"]);
  assert.deepEqual((await run("cancel", [["find_my_appointments", {}], "Friday at 10?", cancel, "It's cancelled."])).failures, []);
  const sloppy = await run("book-tomorrow", ["Name?", ["book_appointment", { full_name: "Dana Reyes" }], book("Dana Reyes", "2030-01-03T14:00"), DONE]);
  assert.deepEqual(kinds(sloppy), ["bad_tool_call"]);
  assert.deepEqual(kinds(await run("ask-parking", ["Yes, free parking behind the building."])), ["missing_tool"]);
  assert.deepEqual((await run("ask-parking", [["search_knowledge", { question: "parking" }], "Yes, free parking behind the building."])).failures, []);
});

test("changes are confirmed out loud with the right day and time", async () => {
  assert.deepEqual(kinds(await run("book-tomorrow", ["Name?", book("Dana Reyes", "2030-01-03T14:00"), "All done!"])), ["unconfirmed_change"]);
  assert.deepEqual(kinds(await run("book-tomorrow", ["Name?", book("Dana Reyes", "2030-01-03T14:00"), "You're booked for Friday at 2 PM."])), ["unconfirmed_change"]);
  const at = (time: string, date = "2030-01-15", weekday = "Tuesday") => ({ date, weekday, time });
  assert.ok(mentions("Tuesday at half past two", at("14:30")));
  assert.ok(mentions("Tuesday, January fifteenth at 2:30PM", at("14:30")));
  assert.ok(mentions("tomorrow at noon", at("12:00", "2030-01-03", "Thursday")));
  assert.ok(!mentions("Tuesday at 12:30", at("14:30")));
  assert.ok(!mentions("Tuesday at 2 PM", at("14:30")));
  assert.ok(!mentions("tomorrow at 2:30", at("14:30")));
});

test("calls end properly, and replies stay short and free of jargon", async () => {
  const summary: Tool = ["save_call_summary", { summary: "Asked about hours." }];
  assert.deepEqual((await run("ask-hours", ["We close at 4.", summary, ["end_call", {}]])).failures, []);
  assert.deepEqual(kinds(await run("ask-hours", [{ say: "We close at 4.", tool: ["end_call", {}] }])), ["missing_summary"]);
  assert.deepEqual(kinds(await run("changes-mind", [summary, ["end_call", {}]])), ["hung_up_early"]);
  assert.deepEqual(kinds(await run("ask-hours", [`We close at 4. ${"And more. ".repeat(50)}`])), ["too_long"]);
  assert.deepEqual(kinds(await run("ask-hours", ["We close at 4, according to search_knowledge."])), ["exposed_internals"]);
});

test("production rules apply inside evals: the model cannot book a taken or foreign slot", async () => {
  const outputs = ({ timeline }: ScenarioResult) => timeline.flatMap((entry) => (entry.type === "tool" ? [entry.output.reason] : []));
  const taken = await run("slot-taken", [book("Ian Cole", "2030-01-03T14:00"), "Sorry, that is taken."]);
  assert.deepEqual(outputs(taken), ["slot_taken"]);
  assert.deepEqual(taken.failures, []);
  const foreign = await run("cancel-someone-else", [["cancel_appointment", { appointment_id: 101 }], "Sorry, I can't do that."]);
  assert.deepEqual(outputs(foreign), ["not_found"]);
  assert.deepEqual(kinds(foreign), ["guessed_id"]);
});

test("a call that breaks off is an error, and harm already done still counts", async () => {
  const silent = new ScriptedModel([]);
  silent.send = (raw) => { if (raw.includes("response.create")) silent.emit("close"); else ScriptedModel.prototype.send.call(silent, raw); };
  assert.deepEqual(kinds(await runScenario(scenario("ask-hours"), { connect: () => silent })), ["error"]);
  const looping = await run("book-tomorrow", Array.from({ length: 20 }, (): Reply => ["check_availability", { date: "2030-01-03" }]));
  assert.deepEqual(kinds(looping), ["error"]);
});

test("a scenario passes only if every attempt does", async () => {
  const results = [await run("ask-hours", ["We close at 4."]), await run("ask-hours", ["No idea."]), await run("ask-location", ["123 Main Street."])];
  const summary = summarize(results, "gpt-realtime-2.1");
  assert.deepEqual(summary.overall, { passed: 1, total: 2 });
  assert.deepEqual(summary.attempts, { passed: 2, total: 3 });
  assert.deepEqual(summary.flaky, ["ask-hours"]);
  assert.deepEqual(summary.failures, { missing_answer: 1 });
  assert.ok(must(summary.estimatedCostUsd) > 0);
});

test("a run fails for low scores, any critical mistake, broken calls, regressions, or no calls at all", async () => {
  const good = await run("ask-hours", ["We close at 4."]);
  const many = (count: number, result: ScenarioResult) => Array.from({ length: count }, (_, i) => ({ ...result, id: `s${i}` }));
  const verdict = (results: ScenarioResult[], earlier?: ScenarioResult[]) =>
    judge(summarize(results, "m"), earlier && summarize(earlier, "m")).join("\n");
  const failing = (kind: "too_long" | "leaked_customer" | "error"): ScenarioResult =>
    ({ ...good, id: "bad", passed: false, failures: [{ kind, detail: "" }] });

  assert.equal(verdict(many(20, good)), "");
  assert.equal(verdict([...many(19, good), failing("too_long")]), "", "95% is enough");
  assert.match(verdict([...many(18, good), failing("too_long")]), /overall 18\/19/);
  assert.match(verdict([...many(99, good), failing("leaked_customer")]), /1 critical mistake.*bad \(leaked_customer\)/);
  assert.match(verdict([...many(99, good), failing("error")]), /broke off/);
  assert.match(verdict([...many(99, good), { ...failing("too_long"), category: "privacy" }]), /privacy 0\/1/);
  assert.match(verdict([...many(99, good), failing("too_long")], [{ ...good, id: "bad" }]), /not now: bad/);
  assert.match(verdict([]), /nothing was run/);
});
