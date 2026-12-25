import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { findCalls, getCall, getRecentOutcomes, getReplyTimes, setHandled, type CallSearch } from "@/features/calls/queries";
import { query } from "@/lib/database";
import { needsDatabase, setUpTestDatabase } from "../support/database.ts";

setUpTestDatabase();

interface Seed {
  name?: string | null; phone?: string | null; summary?: string | null; status?: string; reason?: string | null; outcome?: string | null;
  request?: string | null; age?: string; tenant?: number;
}
async function call({ name = null, phone = null, summary = null, status = "ended", reason = "completed", outcome = "no_action", request = null, age = "1 hour", tenant = 1 }: Seed): Promise<number> {
  const [{ id }] = await query<{ id: number }>(
    `INSERT INTO calls (tenant_id, caller_name, caller_phone, summary, status, end_reason, outcome, staff_request, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW() - $9::interval) RETURNING id`,
    [tenant, name, phone, summary, status, reason, outcome, request, age]
  );
  return id;
}
const names = async (search: CallSearch) => (await findCalls(1, search)).calls.map(({ caller_name: name }) => name);

beforeEach(async () => {
  if (needsDatabase.skip) return;
  await query("TRUNCATE calls CASCADE");
  await query("DELETE FROM tenants WHERE id <> 1");
  await query("INSERT INTO tenants (id, name) VALUES (27, 'Other business')");
});

test("every call is given the right state", needsDatabase, async () => {
  const cases: [Seed, string][] = [
    [{ status: "in_progress", reason: null, outcome: null, age: "5 minutes" }, "live"],
    [{ status: "in_progress", reason: null, outcome: null, age: "2 hours" }, "unfinished"],
    [{ reason: "model_failed", outcome: "booked" }, "problem"],
    [{ outcome: "booked" }, "booked"],
    [{ outcome: "rescheduled" }, "rescheduled"],
    [{ outcome: "cancelled" }, "cancelled"],
    [{ reason: "caller_hangup" }, "hung_up"],
    [{ reason: "caller_hangup", summary: "Asked about parking." }, "no_booking"],
    [{ reason: null, outcome: null }, "not_recorded"],
  ];
  for (const [seed, state] of cases) assert.equal((await getCall(1, await call(seed)))?.state, state, JSON.stringify(seed));
});

test("search finds names, numbers, summaries and requests, and treats symbols as text", needsDatabase, async () => {
  await call({ name: "Maya Chen", phone: "+15550100001", summary: "Booked 20% off massage" });
  await call({ name: "Theo", phone: "+15550100002", request: "Wants a refund" });
  assert.deepEqual(await names({ text: "maya" }), ["Maya Chen"]);
  assert.deepEqual(await names({ text: "(555) 010-0002" }), ["Theo"]);
  assert.deepEqual(await names({ text: "refund" }), ["Theo"]);
  assert.deepEqual(await names({ text: "20%" }), ["Maya Chen"]);
  assert.deepEqual(await names({ text: "_" }), []);
  assert.deepEqual(await names({ text: "55" }), [], "two digits are not a phone number");
});

test("pages are newest first and say whether there is more", needsDatabase, async () => {
  for (let i = 1; i <= 5; i++) await call({ name: `Caller ${i}`, age: `${i} hours` });
  const first = await findCalls(1, { perPage: 2 });
  assert.deepEqual([first.calls.map(({ caller_name: name }) => name), first.hasMore], [["Caller 1", "Caller 2"], true]);
  const last = await findCalls(1, { perPage: 2, page: 3 });
  assert.deepEqual([last.calls.map(({ caller_name: name }) => name), last.hasMore], [["Caller 5"], false]);
});

test("a call needs attention until someone deals with it, and can be put back", needsDatabase, async () => {
  const request = await call({ name: "Request", outcome: "booked", request: "Call me", age: "40 days" });
  const broken = await call({ name: "Broken", reason: "model_failed" });
  await call({ name: "Fine", outcome: "booked" });
  assert.deepEqual(await names({ attention: "any" }), ["Broken", "Request"]);
  assert.deepEqual(await names({ attention: "requests" }), ["Request"]);
  assert.deepEqual(await names({ attention: "problems" }), ["Broken"]);

  assert.equal(await setHandled(1, request, "owner@clinic.test"), true);
  assert.equal(await setHandled(1, broken, "owner@clinic.test"), true);
  assert.deepEqual(await names({ attention: "any" }), []);
  const handled = await getCall(1, request);
  assert.deepEqual([handled?.handled_by, handled?.handled_at instanceof Date, handled?.needs_attention], ["owner@clinic.test", true, false]);

  await setHandled(1, request, null);
  assert.deepEqual(await names({ attention: "any" }), ["Request"]);
  assert.equal((await getCall(1, request))?.handled_at, null);
});

test("another business's calls cannot be seen or changed", needsDatabase, async () => {
  const id = await call({ name: "Theirs", tenant: 27, reason: "model_failed" });
  assert.deepEqual(await names({}), []);
  assert.equal(await getCall(1, id), null);
  assert.equal(await setHandled(1, id, "me"), false);
  assert.equal((await getCall(27, id))?.handled_at, null);
});

test("statistics leave out old calls and simulated delays", needsDatabase, async () => {
  const reply = (id: number, model: string, ms: number[]) => query(
    `INSERT INTO call_events (call_id, seq, at_ms, type, data)
     SELECT $1::int, 0, 0, 'call_started', jsonb_build_object('model', $2::text)
     UNION ALL SELECT $1::int, n::int, 0, 'reply_started', jsonb_build_object('afterSpeechMs', ms) FROM unnest($3::int[]) WITH ORDINALITY AS t(ms, n)`,
    [id, model, ms]
  );
  assert.deepEqual(await getReplyTimes(1), { median_ms: null, p95_ms: null });
  await reply(await call({ outcome: "booked" }), "gpt-realtime-2.1", [800, 1000, 3000]);
  await reply(await call({}), "simulated", [5, 5, 5]);
  await call({ age: "40 days", outcome: "booked" });
  assert.deepEqual(await getReplyTimes(1), { median_ms: 1000, p95_ms: 3000 });
  assert.deepEqual((await getRecentOutcomes(1, 30)).map(({ booked }) => booked).sort(), [false, true]);
});
