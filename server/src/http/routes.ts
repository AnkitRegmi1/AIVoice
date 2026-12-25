import type { FastifyInstance } from "fastify";
import { normalizeCallerPhone } from "../domain/phone.ts";
import { CallSession, type SessionDeps } from "../call/call-session.ts";
import type { Queryable } from "../data/database.ts";
import type { createTextStore } from "../data/texts.ts";
import { describeTextProblem, type TwilioGateway } from "../integrations/twilio.ts";

const FORM = "application/x-www-form-urlencoded";

/**
 * Spoken by Twilio before the call reaches this server or the AI, so nothing is transcribed before
 * the caller knows, and the wording does not depend on the model.
 */
const TRANSCRIPT_NOTICE = "This call is answered by an AI assistant, and what is said is transcribed.";

export function registerVoiceRoute(app: FastifyInstance, { twilio, businesses, transcribed }: {
  twilio: TwilioGateway;
  transcribed: boolean;
  businesses: { findTenantIdByPhone(phone: string): Promise<number | null> };
}): void {
  app.addContentTypeParser(FORM, { parseAs: "string" }, (_request, body, done) => done(null, body));

  app.route({
    method: ["GET", "POST"],
    url: "/voice",
    async handler(request, reply) {
      const { method, headers } = request;
      const body = typeof request.body === "string" ? request.body : undefined;
      const url = request.raw.url ?? "/";
      if (!twilio.validateRequest({ method, url, body, signature: headers["x-twilio-signature"] })) {
        return reply.code(403).send("Invalid Twilio signature");
      }
      const params = new URLSearchParams(method === "POST" ? body : url.split("?")[1]);
      const to = params.get("To")?.trim();
      const callSid = params.get("CallSid");
      if (!to || !callSid) return reply.code(400).send("Missing To or CallSid");

      const tenantId = await businesses.findTenantIdByPhone(to);
      if (!tenantId) return reply.code(404).send("Business phone number not configured");
      const callerPhone = normalizeCallerPhone(params.get("From"));
      return reply.type("application/xml").send(twilio.voiceTwiml({ tenantId, callSid, callerPhone }, { notice: transcribed ? TRANSCRIPT_NOTICE : null }));
    },
  });
}

/** Twilio reports here what became of each text. Accepting a text says little: phone companies block some later. */
export function registerTextStatusRoute(app: FastifyInstance, { twilio, texts }: {
  twilio: TwilioGateway;
  texts: Pick<ReturnType<typeof createTextStore>, "recordDelivery">;
}): void {
  app.post("/sms-status", async (request, reply) => {
    const body = typeof request.body === "string" ? request.body : undefined;
    const url = request.raw.url ?? "/";
    if (!twilio.validateRequest({ method: "POST", url, body, signature: request.headers["x-twilio-signature"] })) {
      return reply.code(403).send("Invalid Twilio signature");
    }
    // The signature covers the address, so the ID is the one this server gave Twilio.
    const id = Number(new URLSearchParams(url.split("?")[1]).get("id"));
    const report = new URLSearchParams(body);
    const status = report.get("MessageStatus");
    if (status === "delivered") await texts.recordDelivery(id, { state: "delivered" });
    if (status === "failed" || status === "undelivered") {
      await texts.recordDelivery(id, { state: "failed", error: describeTextProblem(report.get("ErrorCode")) });
    }
    return reply.code(204).send();
  });
}

export function registerStreamRoute(app: FastifyInstance, { sessions, sessionDeps }: {
  sessions: Set<CallSession>;
  sessionDeps: Omit<SessionDeps, "log" | "twilio"> & { twilio: TwilioGateway };
}): void {
  const { twilio } = sessionDeps;
  app.get("/stream", {
    websocket: true,
    preValidation: async (request, reply) => {
      const signature = request.headers["x-twilio-signature"];
      if (!twilio.validateRequest({ method: "GET", url: request.raw.url ?? "/", signature })) {
        return reply.code(403).send("Invalid Twilio signature");
      }
    },
  }, (socket, request) => {
    const session = new CallSession(socket, { ...sessionDeps, log: request.log });
    sessions.add(session);
    session.done.then(() => sessions.delete(session));
  });
}

export function registerHealthRoutes(app: FastifyInstance, { db, isDraining }: { db: Queryable; isDraining: () => boolean }): void {
  app.get("/", async () => ({ ok: true, service: "aivoice-voice-engine" }));
  app.get("/healthz", { logLevel: "warn" }, async () => ({ ok: true }));
  /** Not ready while draining, so a load balancer sends new calls elsewhere. */
  app.get("/readyz", { logLevel: "warn" }, async (_request, reply) => {
    if (isDraining()) return reply.code(503).send({ ok: false, reason: "draining" });
    try {
      await db.query("SELECT 1");
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false, reason: "database" });
    }
  });
}
