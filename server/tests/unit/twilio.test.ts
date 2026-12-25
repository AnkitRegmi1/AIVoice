import assert from "node:assert/strict";
import { test } from "node:test";
import twilio from "twilio";
import { createTwilioGateway } from "../../src/integrations/twilio.ts";
import { must } from "../support/helpers.ts";

const authToken = "secret";
const gateway = (options?: Parameters<typeof createTwilioGateway>[1]) => createTwilioGateway({ baseUrl: "https://voice.test", accountSid: "AC1", authToken, apiBaseUrl: "http://127.0.0.1:1" }, options);

test("signatures match Twilio's published example, and tampering is caught", () => {
  const params = { CallSid: "CA1234567890ABCDE", Caller: "+14158675310", Digits: "1234", From: "+14158675310", To: "+18005551212" };
  const signature = "L/OH5YylLD5NRKLltdqwSvS0BnU=";
  const example = createTwilioGateway({ baseUrl: "https://example.com", accountSid: "AC1", authToken: "12345", apiBaseUrl: "http://127.0.0.1:1" });
  const request = { method: "POST", url: "/myapp.php?foo=1&bar=2", body: new URLSearchParams(params).toString(), signature };
  assert.equal(example.validateRequest(request), true);
  assert.equal(example.validateRequest({ ...request, body: `${request.body}&Extra=1` }), false);
  assert.equal(example.validateRequest({ ...request, url: "/other" }), false);
  assert.equal(example.validateRequest({ ...request, signature: undefined }), false);
});

test("the stream handshake is accepted with or without Twilio's trailing slash", () => {
  for (const url of ["https://voice.test/stream", "https://voice.test/stream/"]) {
    const signature = twilio.getExpectedTwilioSignature(authToken, url, {});
    assert.equal(gateway().validateRequest({ method: "GET", url: "/stream", signature }), true);
  }
});

test("stream tokens are bound to one call, expire, and work once", () => {
  let now = 1_000_000;
  const g = gateway({ now: () => now });
  const call = { tenantId: 27, callSid: "CA1", callerPhone: "+15551230000" };
  const token = g.createStreamToken(call);
  assert.equal(g.consumeStreamToken(token, "CA2"), null);
  assert.equal(g.consumeStreamToken(`${token}x`, "CA1"), null);
  assert.equal(g.consumeStreamToken(`x${token}`, "CA1"), null);
  assert.equal(g.consumeStreamToken(undefined, "CA1"), null);
  assert.deepEqual(g.consumeStreamToken(token, "CA1"), call);
  assert.equal(g.consumeStreamToken(token, "CA1"), null);
  const late = g.createStreamToken(call);
  now += 60_000;
  assert.equal(g.consumeStreamToken(late, "CA1"), null);
});

test("TwiML streams to this server, within Twilio's 500-character parameter limit", () => {
  const xml = gateway().voiceTwiml({ tenantId: 2_147_483_647, callSid: `CA${"f".repeat(32)}`, callerPhone: "+123456789012345" });
  assert.match(xml, /<Stream url="wss:\/\/voice\.test\/stream">/);
  const [, name = "", value = ""] = must(xml.match(/<Parameter name="([^"]+)" value="([^"]+)"/));
  assert.ok(name.length + value.length < 500);
  assert.doesNotMatch(xml, /<Response>\s*<Say>/, "no notice unless one is needed");
  const announced = gateway().voiceTwiml({ tenantId: 1, callSid: "CA1" }, { notice: "Transcribed & stored." });
  assert.match(announced, /<Response>\s*<Say>Transcribed &amp; stored\.<\/Say>\s*<Connect>/, "heard before any audio is streamed");
});

test("failing to reach Twilio is logged, not thrown", async () => {
  const warnings: unknown[] = [];
  await gateway({ log: { warn: (details) => { warnings.push(details); } } }).endCall("CA1");
  assert.equal(warnings.length, 1);
});
