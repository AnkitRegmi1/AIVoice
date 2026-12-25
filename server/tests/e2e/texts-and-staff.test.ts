import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { needsDatabase } from "../support/database.ts";
import type { DialOptions } from "../support/fake-twilio.ts";
import { CLINIC_PHONE, startHarness, type Harness } from "../support/harness.ts";
import { must } from "../support/helpers.ts";

const STAFF_PHONE = "+15550109999";

let h: Harness;
before(async () => {
  if (needsDatabase.skip) return;
  h = await startHarness();
  await h.rows("UPDATE business_info SET alert_phone = $1 WHERE tenant_id = 1", [STAFF_PHONE]);
});
afterEach(() => h?.twilio.hangUpAll());
after(() => h?.close());

async function greeted(options?: DialOptions) {
  const call = await h.dial(options);
  await call.hears(/AI assistant\./);
  return call;
}

/** The next text to a number, once it has been sent. */
async function textTo(phone: string, count = 1) {
  for (let tries = 0; tries < 400; tries++) {
    const found = h.twilio.texts.filter(({ to }) => to === phone);
    if (found.length >= count) return must(found[count - 1]);
    await sleep(10);
  }
  throw new Error(`No text ${count} to ${phone}. Sent: ${JSON.stringify(h.twilio.texts)}`);
}
/** The delivery report is saved after Twilio has its answer, so wait for the row to change. */
async function stateOf(phone: string, expected: string) {
  let row: { state: string; error: string | null } | undefined;
  for (let tries = 0; tries < 400 && row?.state !== expected; tries++) {
    [row] = await h.rows("SELECT state, error FROM text_messages WHERE to_phone = $1 ORDER BY id DESC LIMIT 1", [phone]);
    if (row?.state !== expected) await sleep(10);
  }
  return row;
}

test("callers hear that they are transcribed before anything is streamed", needsDatabase, async () => {
  const call = await greeted();
  assert.match(call.twiml, /<Response>\s*<Say>[^<]*AI assistant[^<]*transcribed[^<]*<\/Say>\s*<Connect>/);
  assert.match(must(h.openai.connections.at(-1)?.session).instructions, /heard a notice about this before you answered/);
});

test("the customer is texted when an appointment is booked, moved and cancelled", needsDatabase, async () => {
  const from = "+15551240001";
  const call = await greeted({ from });
  const { appointment_id: id } = await call.ask("book|Dana Reyes|2030-01-03T14:00");
  const booked = await textTo(from);
  assert.equal(booked.from, CLINIC_PHONE);
  assert.match(booked.body, /^Tranquil Touch: you're booked for Thu, Jan 3 at 2:00 PM\. .*\(555\) 999-0000/);
  await call.ask(`move|${id}|2030-01-03T15:00`);
  assert.match((await textTo(from, 2)).body, /now Thu, Jan 3 at 3:00 PM/);
  await call.ask(`cancel|${id}`);
  assert.match((await textTo(from, 3)).body, /3:00 PM is cancelled/);

  assert.equal((await stateOf(from, "sent"))?.state, "sent");
  const last = await textTo(from, 3);
  assert.equal((await h.twilio.reportText(h.url, last, { MessageStatus: "undelivered", ErrorCode: "30034" })).status, 204);
  assert.match(must((await stateOf(from, "failed"))?.error), /A2P 10DLC.*30034/);
});

test("only Twilio can report on a text", needsDatabase, async () => {
  const response = await fetch(`${h.url}/sms-status?id=1`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "MessageStatus=failed",
  });
  assert.equal(response.status, 403);
});

test("a caller who asks for a person reaches the staff's phone and the call record", needsDatabase, async () => {
  const call = await greeted({ from: "anonymous" });
  assert.equal((await call.ask("message|Wants a refund|Ian Cole")).reason, "number_needed");
  assert.equal((await call.ask("message|Wants a refund|Ian Cole|555 010 7788")).status, "message_taken");
  assert.match((await textTo(STAFF_PHONE)).body, /Ian Cole, \(555\) 010-7788, asked for a person\. "Wants a refund"/);
  call.hangUp();
  await h.settled();
  const [row] = await h.rows("SELECT status, staff_request, callback_phone, handled_at FROM calls WHERE call_sid = $1", [call.callSid]);
  assert.deepEqual(row, { status: "ended", staff_request: "Wants a refund", callback_phone: "+15550107788", handled_at: null });
});

test("a text Twilio refuses is not tried again, and the booking stands", needsDatabase, async () => {
  const from = "+15551240002";
  h.twilio.refuseTexts({ status: 400, code: 21614 });
  const call = await greeted({ from });
  assert.equal((await call.ask("book|Landline Lou|2030-01-03T10:00")).status, "booked");
  assert.match(must((await stateOf(from, "failed"))?.error), /cannot receive texts/);
  h.twilio.refuseTexts(null);
  assert.equal((await call.ask("list")).appointments?.length, 1);
});

test("with a second person, two callers share a time and twenty more still cannot", needsDatabase, async () => {
  await h.rows("UPDATE staff SET name = 'Ana' WHERE tenant_id = 1");
  await h.rows("INSERT INTO staff (tenant_id, name) VALUES (1, 'Ben')");
  await h.rows("INSERT INTO services (tenant_id, name, minutes) VALUES (1, 'Long massage', 90)");
  const calls = await Promise.all(Array.from({ length: 22 }, (_, i) => greeted({ from: `+1555300${String(i).padStart(4, "0")}` })));
  assert.deepEqual((await must(calls[0]).ask("book|Caller|2030-01-04T10:00")).options, ["Appointment", "Long massage"], "has to say which service");

  const results = await Promise.all(calls.map((call, i) => call.ask(`book|Caller ${i}|2030-01-04T10:00|long massage`)));
  const booked = results.filter(({ status }) => status === "booked");
  assert.deepEqual(booked.map(({ staff }) => staff).sort(), ["Ana", "Ben"]);
  assert.equal(results.filter(({ reason }) => reason === "slot_taken").length, 20);
  assert.equal((await must(calls[0]).ask("book|Late|2030-01-04T11:15|appointment|Ana")).reason, "slot_taken", "90 minutes, not 45");
  assert.equal((await must(calls[0]).ask("book|Late|2030-01-04T11:30|appointment|Ana")).staff, "Ana");
});
