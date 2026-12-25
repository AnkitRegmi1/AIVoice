import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import twilio from "twilio";
import { TextRefusedError } from "../domain/texts.ts";
import type { Log } from "../log.ts";

/** Messages on the media stream. Everything Twilio sends is optional until the session has checked it. */
export type TwilioMessage =
  | { event: "start"; start?: TwilioStart }
  | { event: "media"; media?: { track?: string; payload: string } }
  | { event: "mark"; mark?: { name?: string } }
  | { event: "stop" };

export interface TwilioStart {
  streamSid?: string;
  callSid?: string;
  customParameters?: { token?: string };
  mediaFormat?: { encoding?: string; sampleRate?: number; channels?: number };
}

/** The facts about a call that this server vouches for. */
export interface CallClaims {
  tenantId: number;
  callSid: string;
  callerPhone?: string | null;
}

export type TwilioGateway = ReturnType<typeof createTwilioGateway>;

const TOKEN_TTL_MS = 60_000;

/** The refusals a business is likely to meet, in words its owner can act on. */
const TEXT_PROBLEMS: Record<string, string> = {
  "21211": "That is not a valid phone number.",
  "21408": "This Twilio account is not allowed to text that country. Turn it on in Twilio under Geo permissions.",
  "21606": "The number Sarah answers cannot send texts. Buy one with SMS in Twilio.",
  "21608": "A trial Twilio account can only text numbers verified in Twilio.",
  "21610": "This person replied STOP, so they cannot be texted.",
  "21614": "That number cannot receive texts.",
  "30003": "The phone was off or out of reach.",
  "30005": "That number does not exist.",
  "30006": "That number is a landline or cannot receive texts.",
  "30007": "The phone company blocked the text as spam.",
  "30032": "Phone companies block this toll-free number until it is verified in Twilio.",
  "30034": "US phone companies block this number until it is registered in Twilio (A2P 10DLC).",
};
export const describeTextProblem = (code: unknown, fallback = "Twilio could not deliver it."): string =>
  `${TEXT_PROBLEMS[String(code)] ?? fallback}${code ? ` (Twilio error ${String(code)})` : ""}`;

const XML_ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const escapeXml = (value: string) => value.replace(/[&<>"']/g, (c) => XML_ENTITIES[c] ?? c);

const formParameters = (params: URLSearchParams) => Object.fromEntries([...new Set(params.keys())].map((key) => [key, params.getAll(key)]));

/** Everything that knows Twilio's protocol: webhook signatures, TwiML, stream tokens, ending calls. */
export function createTwilioGateway(
  { baseUrl, accountSid, authToken, apiBaseUrl }: { baseUrl: string; accountSid: string; authToken: string; apiBaseUrl: string },
  { now = Date.now, log }: { now?: () => number; log?: Pick<Log, "warn"> } = {}
) {
  const usedTokens = new Map<string, number>();
  const streamUrl = `${baseUrl.replace(/^http/, "ws")}/stream`;
  const hmac = (body: string) => createHmac("sha256", authToken).update(body).digest("base64url");

  const post = (path: string, form: Record<string, string>) => fetch(`${apiBaseUrl}/2010-04-01/Accounts/${accountSid}/${path}`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}` },
    body: new URLSearchParams(form),
    signal: AbortSignal.timeout(5000),
  });

  function signatureMatches(actual: string, expected: string): boolean {
    const a = Buffer.from(actual);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /**
   * The voice webhook is signed by Twilio, but the stream that follows carries only what we put in
   * the TwiML. This token vouches for it: which business, which call, which caller, for one minute.
   */
  function createStreamToken({ tenantId, callSid, callerPhone = null }: CallClaims): string {
    const claims = { tenantId, callSid, callerPhone, exp: now() + TOKEN_TTL_MS, nonce: randomBytes(12).toString("hex") };
    const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
    return `${body}.${hmac(body)}`;
  }

  return {
    createStreamToken,

    /** Returns the token's claims, or null. Single use per process; expiry and call binding hold across instances. */
    consumeStreamToken(token: unknown, callSid: unknown): CallClaims | null {
      const time = now();
      for (const [used, exp] of usedTokens) if (exp <= time) usedTokens.delete(used);
      if (typeof token !== "string" || typeof callSid !== "string" || usedTokens.has(token)) return null;
      const [body, signature, extra] = token.split(".");
      if (!body || !signature || extra !== undefined || !signatureMatches(signature, hmac(body))) return null;
      // The signature proves createStreamToken wrote this.
      const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as CallClaims & { exp: number };
      if (claims.callSid !== callSid || claims.exp <= time) return null;
      usedTokens.set(token, claims.exp);
      return { tenantId: claims.tenantId, callSid, callerPhone: claims.callerPhone };
    },

    validateRequest({ method, url, body, signature }: { method: string; url: string; body?: string; signature: unknown }): boolean {
      if (typeof signature !== "string") return false;
      const params = method === "POST" ? formParameters(new URLSearchParams(body ?? "")) : {};
      // Twilio signs the public URL, so BASE_URL must be the origin it was configured with.
      const publicUrl = `${baseUrl}${url}`;
      return twilio.validateRequest(authToken, signature, publicUrl, params) ||
        (url === "/stream" && twilio.validateRequest(authToken, signature, `${publicUrl}/`, params));
    },

    /**
     * Twilio only continues past <Connect> if this server closes the stream while the caller is still
     * on the line, which happens only when something broke. They hear an apology, not dead air.
     */
    voiceTwiml(call: CallClaims, { notice = null }: { notice?: string | null } = {}): string {
      return `<?xml version="1.0" encoding="UTF-8"?>
<Response>${notice ? `\n  <Say>${escapeXml(notice)}</Say>` : ""}
  <Connect>
    <Stream url="${escapeXml(streamUrl)}">
      <Parameter name="token" value="${escapeXml(createStreamToken(call))}" />
    </Stream>
  </Connect>
  <Say>Sorry, we are having technical difficulties. Please call back in a few minutes.</Say>
</Response>`;
    },

    async endCall(callSid: string): Promise<void> {
      try {
        const response = await post(`Calls/${encodeURIComponent(callSid)}.json`, { Status: "completed" });
        if (!response.ok) log?.warn({ callSid, status: response.status }, "Twilio refused to end the call");
      } catch (err) {
        log?.warn({ err, callSid }, "Could not reach Twilio to end the call");
      }
    },

    /** Resolves once Twilio accepts the text. Whether it arrives is reported to /sms-status later. */
    async sendText({ id, from, to, body }: { id: number; from: string; to: string; body: string }): Promise<void> {
      const response = await post("Messages.json", { From: from, To: to, Body: body, StatusCallback: `${baseUrl}/sms-status?id=${id}` });
      if (response.ok) return;
      const problem = await response.json().catch(() => null) as { code?: number; message?: string } | null;
      const message = describeTextProblem(problem?.code, problem?.message ?? `Twilio answered ${response.status}.`);
      if (response.status >= 500 || response.status === 429) throw new Error(message);
      throw new TextRefusedError(message);
    },
  };
}
