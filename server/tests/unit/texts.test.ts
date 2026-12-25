import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueuedText, SendResult } from "../../src/data/texts.ts";
import { formatPhone, parseSpokenPhone } from "../../src/domain/phone.ts";
import { TextRefusedError, writeText } from "../../src/domain/texts.ts";
import { createTextSender } from "../../src/workers/text-sender.ts";
import { must } from "../support/helpers.ts";

const TEXT: QueuedText = {
  id: 1, kind: "booked", toPhone: "+15550100001", attempts: 1, superseded: false,
  businessName: "Tranquil Touch", businessPhone: "+15559990000", timeZone: "America/Chicago",
  scheduledAt: new Date("2030-01-03T20:00:00Z"), serviceName: null, staffName: null, callerName: null, callbackPhone: null, request: null,
};
const write = (changes: Partial<QueuedText>) => writeText({ ...TEXT, businessPhone: "+15559990000", ...changes } as Parameters<typeof writeText>[0]);

test("texts say what happened, in the business's time zone", () => {
  assert.equal(write({}), "Tranquil Touch: you're booked for Thu, Jan 3 at 2:00 PM. To change or cancel, call (555) 999-0000. Reply STOP to stop these texts.");
  assert.match(write({ kind: "moved", serviceName: "Deep tissue", staffName: "Ana" }), /your appointment is now Thu, Jan 3 at 2:00 PM \(Deep tissue with Ana\)\./);
  assert.match(write({ kind: "cancelled", staffName: "Ana" }), /on Thu, Jan 3 at 2:00 PM \(with Ana\) is cancelled\. To book again/);
  assert.match(write({}), /^[\x20-\x7e]+$/, "one odd character would double the price");
});

test("staff alerts carry the request and the number to call", () => {
  const alert = { kind: "staff_request" as const, scheduledAt: null, callbackPhone: "+15550107788" };
  assert.equal(write({ ...alert, callerName: "Ian Cole", request: "Wants a refund." }),
    'Tranquil Touch: Ian Cole, (555) 010-7788, asked for a person. "Wants a refund." Mark it as dealt with in the dashboard.');
  assert.match(write({ ...alert, callerName: "Unknown", request: "x".repeat(2000) }), /^Tranquil Touch: A caller, .*x\.\.\."/);
  assert.ok(write({ ...alert, request: "x".repeat(2000) }).length < 500);
});

test("spoken phone numbers become ones staff can dial", () => {
  assert.equal(parseSpokenPhone("(555) 010-7788"), "+15550107788");
  assert.equal(parseSpokenPhone("1 555 010 7788"), "+15550107788");
  assert.equal(parseSpokenPhone("+44 20 7946 0000"), "+442079460000");
  assert.equal(parseSpokenPhone("010-7788"), "0107788");
  assert.equal(parseSpokenPhone("five five five"), null);
  assert.equal(formatPhone("+442079460000"), "+442079460000");
});

async function send(changes: Partial<QueuedText>, sendText: () => Promise<void> = async () => {}): Promise<SendResult & { sent: number }> {
  let result: SendResult | undefined;
  let sent = 0;
  await createTextSender({
    texts: { claimForSending: async () => [{ ...TEXT, ...changes }], recordResult: async (_id, value) => { result = value; } },
    twilio: { sendText: async () => { sent += 1; await sendText(); } },
    log: { error() {} }, clock: () => new Date("2030-01-02T00:00:00Z"),
  }).runOnce();
  return { ...must(result), sent };
}

test("only texts still worth reading are sent", async () => {
  assert.deepEqual(await send({}), { state: "sent", sent: 1 });
  assert.deepEqual(await send({ superseded: true }), { state: "skipped", sent: 0 });
  assert.deepEqual(await send({ scheduledAt: new Date("2030-01-01T00:00:00Z") }), { state: "skipped", sent: 0 });
  assert.equal((await send({ businessPhone: null })).state, "failed");
});

test("an outage is retried, a refusal is not", async () => {
  const outage = async () => { throw new Error("timeout"); };
  assert.deepEqual(await send({ attempts: 3 }, outage), { state: "pending", error: "timeout", retryInMs: 60_000, sent: 1 });
  assert.equal((await send({ attempts: 8 }, outage)).state, "failed", "eventually it gives up");
  assert.deepEqual(await send({}, async () => { throw new TextRefusedError("landline"); }), { state: "failed", error: "landline", sent: 1 });
});
