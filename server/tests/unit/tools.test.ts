import assert from "node:assert/strict";
import { test } from "node:test";
import { createToolset } from "../../src/call/tools.ts";
import { createBookingService, SlotTakenError, type BookingStore, type BusyCalendar } from "../../src/domain/booking-service.ts";
import { DEFAULT_BOOKING, ONE_OF_EACH } from "../support/business.ts";
import { must, stub } from "../support/helpers.ts";

type ToolsetParts = Parameters<typeof createToolset>[0];

const business = { tenantId: 1, timeZone: "America/Chicago", weeklyHours: null, ...ONE_OF_EACH };
const stored = { ...DEFAULT_BOOKING, serviceName: "Appointment", staffName: null };
const caller = { callSid: "CA1", callerPhone: "+15551230000" };
const now = new Date("2030-01-02T15:00:00Z");

function setup({ appointments = {}, calendar = {}, knowledge = {}, calls = {} }: {
  appointments?: Partial<BookingStore>;
  calendar?: Partial<BusyCalendar>;
  knowledge?: Partial<ToolsetParts["knowledge"]>;
  calls?: Partial<ToolsetParts["calls"]>;
} = {}) {
  let changes = 0;
  let requests = 0;
  const booking = createBookingService({
    appointments: stub<BookingStore>(appointments), clock: () => now, onChange: () => { changes += 1; },
    calendar: { busyIntervals: async () => [], ...calendar },
  });
  const toolset = createToolset({ booking, knowledge: stub<ToolsetParts["knowledge"]>(knowledge), calls: stub<ToolsetParts["calls"]>(calls), onRequest: () => { requests += 1; } });
  return {
    toolset,
    changes: () => changes,
    requests: () => requests,
    run: (name: string, args: unknown) => toolset.run(name, typeof args === "string" ? args : JSON.stringify(args), { business, caller }),
  };
}

const book = { full_name: " Dana Reyes ", starts_at: "2030-01-03T14:00" };

test("bad arguments are explained to the model and never reach the booking code", async () => {
  const { run } = setup();
  for (const args of ["{not json", "[]", {}, { full_name: "Dana" }, { full_name: "  ", starts_at: "x" }, { full_name: 5, starts_at: "x" }]) {
    const { output, error } = await run("book_appointment", args);
    assert.equal(output.status, "error", JSON.stringify(args));
    assert.match(must(output.guidance), /call the tool again/);
    assert.ok(error);
  }
  assert.equal((await run("cancel_appointment", { appointment_id: "5" })).output.status, "error");
  assert.equal((await run("constructor", {})).output.status, "error");
});

test("identity comes from the call, not from the model's arguments", async () => {
  let created: unknown;
  const { run, changes } = setup({ appointments: { create: async (data) => { created = data; return { ...stored, id: 9, callerName: data.callerName, scheduledAt: data.scheduledAt }; } } });
  const { output } = await run("book_appointment", { ...book, callerPhone: "+15550009999", tenantId: 2 });
  assert.equal(output.status, "booked");
  assert.deepEqual(created, {
    tenantId: 1, callerName: "Dana Reyes", callerPhone: "+15551230000", callSid: "CA1",
    scheduledAt: new Date("2030-01-03T20:00:00Z"), ...DEFAULT_BOOKING,
  });
  assert.equal(changes(), 1, "calendar sync was told");
});

test("a repeated booking request succeeds if the slot is already this caller's", async () => {
  const mine = { ...stored, id: 4, callerName: "Dana Reyes", scheduledAt: new Date("2030-01-03T20:00:00Z") };
  const taken = async () => { throw new SlotTakenError(); };
  const retry = setup({ appointments: { create: taken, findBookedInCall: async () => mine } });
  assert.equal((await retry.run("book_appointment", book)).output.status, "booked");
  const lost = setup({ appointments: { create: taken, findBookedInCall: async () => null } });
  const { output, error } = await lost.run("book_appointment", book);
  assert.deepEqual([output.status, output.reason], ["rejected", "slot_taken"]);
  assert.match(must(output.guidance), /Nothing was booked/);
  assert.equal(error, undefined, "a refusal is not a failure");
});

test("failures never sound like success", async () => {
  const failing = setup({ appointments: { create: async () => { throw new Error("connection reset"); } } });
  const { output, error } = await failing.run("book_appointment", book);
  assert.equal(output.status, "error");
  assert.doesNotMatch(JSON.stringify(output), /connection reset/, "internals stay in the logs");
  assert.ok(error instanceof Error);
  assert.equal(error.message, "connection reset");
  assert.equal(failing.changes(), 0);
});

test("far-off dates are refused: usually the model has the wrong year", async () => {
  assert.equal((await setup().run("book_appointment", { ...book, starts_at: "2031-03-03T14:00" })).output.reason, "too_far_ahead");
});

test("availability merges the database and the external calendar", async () => {
  const block = (start: string, end: string) => ({ start: new Date(`2030-01-03T${start}:00Z`), end: new Date(`2030-01-03T${end}:00Z`) });
  const { run } = setup({
    appointments: { busyIntervals: async () => [{ ...block("06:00", "15:00"), staffId: 1 }] },
    calendar: { busyIntervals: async () => [block("16:00", "23:59")] },
  });
  const { output } = await run("check_availability", { date: "2030-01-03" });
  assert.equal(output.weekday, "Thursday");
  assert.deepEqual((output.start_windows as unknown[])[0], { from: "09:00", to: "09:15" });
  assert.equal((await run("check_availability", { date: "2030-01-01" })).output.reason, "in_past");
  assert.equal((await run("check_availability", { date: "Jan 3" })).output.reason, "invalid_date");
});

test("a request for a person needs a number staff can call", async () => {
  const saved: { callbackPhone: string; request: string }[] = [];
  const { run, requests, toolset } = setup({ calls: { saveRequest: async (data) => { saved.push(data); } } });
  assert.equal((await run("take_message", { message: "Wants a refund.", caller_name: "Ian" })).output.status, "message_taken");
  assert.equal(saved[0]?.callbackPhone, "+15551230000", "the number they are calling from");
  assert.equal((await run("take_message", { message: "Refund.", callback_number: "555 010 7788" })).output.status, "message_taken");
  assert.equal(saved[1]?.callbackPhone, "+15550107788");
  assert.equal((await run("take_message", { message: "Refund.", callback_number: "555" })).output.reason, "invalid_number");
  const withheld = await toolset.run("take_message", JSON.stringify({ message: "Refund." }), { business, caller: { callSid: "CA1", callerPhone: null } });
  assert.equal(withheld.output.reason, "number_needed");
  assert.match(must(withheld.output.guidance), /Ask for a number/);
  assert.equal(saved.length, 2);
  assert.equal(requests(), 2, "staff are alerted once per saved request");
});

test("summary, knowledge and hang-up tools", async () => {
  let saved: unknown;
  const { run, toolset } = setup({
    calls: { saveSummary: async (data) => { saved = data; } },
    knowledge: { search: async (_tenant, question) => (question === "parking?" ? [{ filename: "faq.txt", context: "faq > Parking", content: "Free.", similarity: 0.6 }] : []) },
  });
  assert.equal((await run("save_call_summary", { summary: "Asked about parking." })).output.status, "saved");
  assert.deepEqual(saved, { tenantId: 1, callSid: "CA1", callerName: "Unknown", summary: "Asked about parking." });
  assert.deepEqual((await run("search_knowledge", { question: "parking?" })).output.excerpts, [{ source: "faq.txt", section: "faq > Parking", content: "Free." }]);
  assert.equal((await run("search_knowledge", { question: "pets?" })).output.status, "no_match");
  assert.equal((await run("end_call", {})).endsCall, true);
  for (const { parameters } of toolset.definitions) assert.equal(parameters.additionalProperties, false);
});
