import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { ask } from "@/features/ask/ask";
import { lookUp, type AskContext, type Sources } from "@/features/ask/lookups";
import { dayKey } from "@/lib/format";
import { query } from "@/lib/database";
import { needsDatabase, setUpTestDatabase } from "../support/database.ts";

setUpTestDatabase();

const ZONE = "America/Chicago";
const today = dayKey(new Date(), ZONE);
const context: AskContext = { tenantId: 1, timeZone: ZONE, today, hours: null };

/** Stands in for OpenAI: answers each request with the next reply, and keeps what it was sent. */
interface Sent { input: { type?: string; output?: string }[]; store: boolean; tool_choice: string; instructions: string }
let sent: Sent[] = [];
type Reply = () => { status?: number; body: unknown };
let replies: Reply[] = [];
let openai: Server;

const call = (name: string, args: unknown): Reply => () => ({ body: { output: [{ type: "reasoning", id: "r1", encrypted_content: "x" }, { type: "function_call", call_id: "c1", name, arguments: JSON.stringify(args) }] } });
const answer = (value: unknown): Reply => () => ({ body: { output: [{ type: "message", content: [{ type: "output_text", text: typeof value === "string" ? value : JSON.stringify(value) }] }] } });
const question = [{ from: "owner" as const, text: "Who called?" }];

async function addCall({ name = "Maya Chen", tenant = 1, outcome = "booked", at = "NOW()", summary = "Booked a massage." } = {}): Promise<number> {
  const [{ id }] = await query<{ id: number }>(
    `INSERT INTO calls (tenant_id, caller_name, caller_phone, summary, status, end_reason, outcome, duration_ms, created_at)
     VALUES ($1, $2, '+15550100001', $3, 'ended', 'completed', $4, 60000, ${at}) RETURNING id`,
    [tenant, name, summary, outcome]
  );
  return id;
}

before(async () => {
  openai = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => { text += chunk; });
    request.on("end", () => {
      sent.push(JSON.parse(text) as Sent);
      const { status = 200, body } = (replies.shift() ?? answer("not json"))();
      response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => { openai.listen(0, "127.0.0.1", resolve); });
  const address = openai.address();
  if (typeof address !== "object" || !address) throw new Error("No port");
  process.env.OPENAI_RESPONSES_URL = `http://127.0.0.1:${address.port}`;
  process.env.OPENAI_API_KEY = "test";
});
after(() => { openai.close(); });

beforeEach(async () => {
  sent = [];
  replies = [];
  if (needsDatabase.skip) return;
  await query("TRUNCATE appointments, calls CASCADE");
  await query("DELETE FROM tenants WHERE id <> 1");
  await query("INSERT INTO tenants (id, name) VALUES (27, 'Other business')");
  await query("UPDATE business_info SET time_zone = $1 WHERE tenant_id = 1", [ZONE]);
});

test("looks things up, answers, and links only to what was looked up", needsDatabase, async () => {
  const id = await addCall();
  const other = await addCall({ name: "Secret", tenant: 27 });
  replies = [
    call("search_calls", { from_day: today, to_day: today, text: null, outcome: null }),
    answer({ answer: "Maya Chen called and booked.", call_ids: [id, id, other, 999_999], calendar_days: ["2020-01-01"] }),
  ];
  const result = await ask(1, question);
  assert.equal(result.text, "Maya Chen called and booked.");
  assert.deepEqual(result.sources.map(({ href }) => href), [`/calls/${id}`]);

  const [first, second] = sent;
  assert.equal(first.store, false);
  assert.match(first.instructions, new RegExp(today));
  assert.deepEqual(second.input.slice(1).map(({ type }) => type), ["reasoning", "function_call", "function_call_output"]);
  assert.match(second.input[3].output ?? "", /Maya Chen/);
  assert.doesNotMatch(JSON.stringify(sent), /Secret/);
});

test("another business's calls cannot be read, even by id", needsDatabase, async () => {
  const id = await addCall({ name: "Secret", tenant: 27 });
  const sources: Sources = new Map();
  assert.deepEqual(await lookUp("read_call", JSON.stringify({ call_id: id }), context, sources), { error: "There is no such call" });
  assert.equal(sources.size, 0);
});

test("stops looking things up after a few rounds", needsDatabase, async () => {
  replies = Array.from({ length: 5 }, () => call("count_calls", { from_day: today, to_day: today }));
  replies.push(answer({ answer: "None.", call_ids: [], calendar_days: [] }));
  assert.equal((await ask(1, question)).text, "None.");
  assert.deepEqual(sent.map(({ tool_choice: choice }) => choice), ["auto", "auto", "auto", "auto", "auto", "none"]);
});

test("problems with OpenAI are explained to the owner", needsDatabase, async () => {
  const failure = (status: number, code: string) => () => ({ status, body: { error: { code, message: "no" } } });
  for (const [reply, expected] of [
    [failure(429, "insufficient_quota"), /no credit left/], [failure(429, "credit_balance_exhausted"), /no credit left/], [failure(429, "rate_limit_exceeded"), /busy/], [failure(429, "project_spend_limit_exceeded"), /limit/],
    [failure(401, "invalid_api_key"), /API key/], [failure(500, "server_error"), /ask again/], [answer("cut off {"), /another way/],
  ] as const) {
    replies = [reply];
    await assert.rejects(ask(1, question), expected);
  }
});

test("days are the business's days, and totals are exact", needsDatabase, async () => {
  // 03:00 UTC on the 10th is the evening of the 9th in Chicago.
  const year = Number(today.slice(0, 4)) - 1;
  await addCall({ name: "Evening", at: `'${year}-12-10T03:00:00Z'::timestamptz` });
  await addCall({ name: "Next day", outcome: "no_action", at: `'${year}-12-10T18:00:00Z'::timestamptz` });
  const day = `${year}-12-09`;
  const found = await lookUp("search_calls", JSON.stringify({ from_day: day, to_day: day, text: null, outcome: null }), context, new Map()) as { calls: { caller: string }[] };
  assert.deepEqual(found.calls.map(({ caller }) => caller), ["Evening"]);
  const counted = await lookUp("count_calls", JSON.stringify({ from_day: day, to_day: `${year}-12-10` }), context, new Map()) as Record<string, unknown>;
  assert.equal(counted.calls, 2);
  assert.equal(counted.booked, 1);
  assert.equal(counted.minutes, 2);
});

test("cancellations are found by the day they were cancelled", needsDatabase, async () => {
  await query(
    `INSERT INTO appointments (tenant_id, caller_name, scheduled_at, minutes, service_id, staff_id)
     VALUES (1, 'Theo Banks', NOW() + INTERVAL '20 days', 45, 1, 1), (1, 'Kept', NOW() + INTERVAL '21 days', 45, 1, 1)`
  );
  await query("UPDATE appointments SET status = 'cancelled' WHERE caller_name = 'Theo Banks'");
  const search = async (by: string) => (await lookUp("search_appointments", JSON.stringify({ from_day: today, to_day: today, name: null, by }), context, new Map()) as { appointments: { customer: string }[] }).appointments.map(({ customer }) => customer);
  assert.deepEqual(await search("cancelled_day"), ["Theo Banks"]);
  assert.deepEqual(await search("appointment_day"), []);
});

test("mistakes in the model's arguments are returned to it, not thrown", async () => {
  for (const [name, args] of [["search_calls", "{"], ["search_calls", "null"], ["count_calls", '{"from_day":"2026-02-31","to_day":"2026-03-01"}'], ["drop_tables", "{}"]]) {
    assert.ok("error" in (await lookUp(name, args, context, new Map()) as object), `${name} ${args}`);
  }
});
