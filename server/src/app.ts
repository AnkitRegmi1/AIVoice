import Fastify, { type FastifyRequest, type FastifyServerOptions } from "fastify";
import fastifyWebsocket from "@fastify/websocket";
import { createDatabase } from "./data/database.ts";
import { createAppointmentStore } from "./data/appointments.ts";
import { createBusinessStore } from "./data/businesses.ts";
import { createCallStore } from "./data/calls.ts";
import { createDocumentStore } from "./data/documents.ts";
import { createKnowledgeStore } from "./data/knowledge.ts";
import { createBookingService } from "./domain/booking-service.ts";
import { createKnowledgeService, type Embedder } from "./domain/knowledge-service.ts";
import { createGoogleCalendar, type AppointmentCalendar } from "./integrations/google-calendar.ts";
import { createOpenAIEmbedder } from "./integrations/openai-embeddings.ts";
import { connectRealtime } from "./integrations/openai-realtime.ts";
import { createTwilioGateway } from "./integrations/twilio.ts";
import type { CallSession } from "./call/call-session.ts";
import { createToolset } from "./call/tools.ts";
import type { Config } from "./config.ts";
import { createCalendarSyncWorker } from "./workers/calendar-sync.ts";
import { createDocumentIndexer } from "./workers/document-indexer.ts";
import { registerHealthRoutes, registerStreamRoute, registerVoiceRoute } from "./http/routes.ts";

const pathOnly = (request: FastifyRequest) => ({ method: request.method, path: request.url.split("?")[0] });

export interface AppOverrides {
  calendar?: AppointmentCalendar;
  clock?: () => Date;
  embedder?: Embedder;
  logger?: FastifyServerOptions["logger"];
}

/**
 * Composition root: the one place that knows which implementation each part gets.
 * `overrides` lets tests replace the edges (calendar, clock, embedder, logger) and keep everything else real.
 */
export async function buildApp(config: Config, overrides: AppOverrides = {}) {
  const app = Fastify({
    logger: overrides.logger ?? {
      level: config.logLevel,
      // Query strings on the voice webhook contain phone numbers.
      serializers: { req: pathOnly },
    },
  });
  const log = app.log;

  const db = createDatabase(config.database, { onError: (err) => log.error({ err }, "Idle database connection failed") });
  const appointments = createAppointmentStore(db);
  const businesses = createBusinessStore(db);
  const calls = createCallStore(db);
  const calendar = overrides.calendar ??
    createGoogleCalendar(config.google, { loadCredentials: businesses.googleCredentials });
  const calendarSync = createCalendarSyncWorker({ appointments, calendar, log });
  const booking = createBookingService({ appointments, calendar, clock: overrides.clock, onChange: calendarSync.nudge });
  const embedder = overrides.embedder ?? createOpenAIEmbedder({ apiKey: config.openai.apiKey, url: config.openai.embeddingsUrl });
  const documentIndexer = createDocumentIndexer({ documents: createDocumentStore(db), embedder, log });
  const knowledge = createKnowledgeService({ store: createKnowledgeStore(db), embedder, log });
  const twilio = createTwilioGateway({ baseUrl: config.baseUrl, ...config.twilio }, { log });

  const sessions = new Set<CallSession>();
  let draining = false;

  await app.register(fastifyWebsocket);
  registerHealthRoutes(app, { db, isDraining: () => draining });
  registerVoiceRoute(app, { twilio, businesses });
  registerStreamRoute(app, {
    sessions,
    sessionDeps: {
      config, twilio, calls,
      toolset: createToolset({ booking, knowledge, calls }),
      loadBusiness: businesses.load,
      connectModel: () => connectRealtime(config.openai),
    },
  });

  app.addHook("onReady", async () => {
    calendarSync.start();
    documentIndexer.start();
  });
  app.addHook("onClose", async () => {
    await Promise.all([calendarSync.stop(), documentIndexer.stop()]);
    await db.close();
  });

  /** Let calls in progress finish, up to the grace period, then save and close whatever is left. */
  async function shutdown() {
    if (draining) return;
    draining = true;
    log.info({ activeCalls: sessions.size }, "Draining");
    const allDone = () => Promise.all([...sessions].map((session) => session.done));
    let timer: NodeJS.Timeout | undefined;
    const grace = new Promise<void>((resolve) => { timer = setTimeout(resolve, config.shutdownGraceMs); });
    await Promise.race([allDone(), grace]);
    clearTimeout(timer);
    for (const session of sessions) session.close("server_shutdown");
    await allDone();
    await app.close();
  }

  return { app, db, calendarSync, documentIndexer, sessions, shutdown };
}
