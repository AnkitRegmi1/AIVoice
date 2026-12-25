import { auth as googleAuth, calendar as googleCalendar, type calendar_v3 } from "@googleapis/calendar";
import type { Appointment, SyncState } from "../data/appointments.ts";
import type { GoogleCredentials } from "../data/businesses.ts";
import type { BusyCalendar } from "../domain/booking-service.ts";
import { zonedInstant } from "../domain/time.ts";

type GoogleEvent = calendar_v3.Schema$Event;
type RequestOptions = { timeout: number; retry: false; signal: AbortSignal };

/** The four Google Calendar calls this app makes. */
export interface CalendarClient {
  events: {
    list(
      params: { calendarId: string; pageToken?: string; singleEvents: true; maxResults: number; timeMin: string; timeMax: string },
      options: RequestOptions
    ): Promise<{ data: { items?: GoogleEvent[]; nextPageToken?: string | null } }>;
    insert(params: { calendarId: string; requestBody: GoogleEvent }, options: RequestOptions): Promise<unknown>;
    update(params: { calendarId: string; eventId: string; requestBody: GoogleEvent }, options: RequestOptions): Promise<unknown>;
    delete(params: { calendarId: string; eventId: string }, options: RequestOptions): Promise<unknown>;
  };
}

/** The outside calendar: when a business is busy, and a copy of its bookings. */
export interface AppointmentCalendar extends BusyCalendar {
  syncAppointment(appointment: Appointment): Promise<Extract<SyncState, "synced" | "not_connected">>;
}

export interface GoogleConfig {
  clientId: string | null;
  clientSecret: string | null;
  timeoutMs: number;
}

type Connection = GoogleCredentials & { client: CalendarClient };

const MAX_CACHED_CLIENTS = 200;

function httpStatus(err: unknown): number {
  const { response, status, code } = (err ?? {}) as { response?: { status?: unknown }; status?: unknown; code?: unknown };
  return Number(response?.status ?? status ?? code);
}

function createGoogleClient({ clientId, clientSecret, timeoutMs }: GoogleConfig, { refreshToken }: GoogleCredentials): CalendarClient {
  const auth = new googleAuth.OAuth2(clientId ?? undefined, clientSecret ?? undefined);
  auth.setCredentials({ refresh_token: refreshToken });
  auth.transporter.defaults = { ...auth.transporter.defaults, timeout: timeoutMs, retry: false };
  return googleCalendar({ version: "v3", auth });
}

/** An event without a time throws: treating it as free could double-book. */
function eventInstant(time: calendar_v3.Schema$EventDateTime | undefined, timeZone: string): Date {
  if (time?.dateTime) return new Date(time.dateTime);
  if (!time?.date) throw new Error("Google Calendar returned an event without a time");
  return zonedInstant(time.date, "00:00", timeZone);
}

/**
 * A business without a connected calendar has no external conflicts. A calendar that is connected
 * but unreachable throws: "could not check" must never look like "free".
 */
export function createGoogleCalendar(config: GoogleConfig, { loadCredentials, makeClient = createGoogleClient }: {
  loadCredentials: (tenantId: number) => Promise<GoogleCredentials | null>;
  makeClient?: (config: GoogleConfig, credentials: GoogleCredentials) => CalendarClient;
}): AppointmentCalendar {
  const connections = new Map<number, Connection>();

  async function connect(tenantId: number): Promise<Connection | null> {
    const credentials = await loadCredentials(tenantId);
    if (!credentials) {
      connections.delete(tenantId);
      return null;
    }
    if (!config.clientId || !config.clientSecret) {
      throw new Error("Google Calendar is connected but GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET are not set");
    }
    const cached = connections.get(tenantId);
    if (cached?.refreshToken === credentials.refreshToken && cached.calendarId === credentials.calendarId) return cached;

    const connection = { ...credentials, client: makeClient(config, credentials) };
    connections.delete(tenantId);
    const [oldest] = connections.keys();
    if (oldest !== undefined && connections.size >= MAX_CACHED_CLIENTS) connections.delete(oldest);
    connections.set(tenantId, connection);
    return connection;
  }

  /** One deadline covers credential lookup, token refresh and every API call. Resolves null if not connected. */
  async function withConnection<T>(tenantId: number, action: (connection: Connection, options: RequestOptions) => Promise<T>): Promise<T | null> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("Google Calendar timed out"));
      }, config.timeoutMs);
    });
    const run = async () => {
      const connection = await connect(tenantId);
      if (!connection || controller.signal.aborted) return null;
      return action(connection, { timeout: config.timeoutMs, retry: false, signal: controller.signal });
    };
    try {
      return await Promise.race([run(), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    /**
     * Busy periods only. Event titles are deliberately dropped here: they can name other customers,
     * and anything returned could be read out to a caller.
     */
    async busyIntervals(tenantId, from, to, timeZone) {
      const events = await withConnection(tenantId, async ({ client, calendarId }, options) => {
        const items: GoogleEvent[] = [];
        let pageToken: string | undefined;
        do {
          const { data } = await client.events.list({
            calendarId, pageToken, singleEvents: true, maxResults: 250,
            timeMin: from.toISOString(), timeMax: to.toISOString(),
          }, options);
          items.push(...(data.items ?? []));
          pageToken = data.nextPageToken ?? undefined;
        } while (pageToken);
        return items;
      });

      return (events ?? [])
        .filter((event) => event.status !== "cancelled" && event.transparency !== "transparent")
        // Our own bookings are already counted from the database, where they are up to date.
        .filter((event) => event.extendedProperties?.private?.aivoiceTenantId !== String(tenantId))
        .map((event) => ({
          start: eventInstant(event.start, timeZone),
          end: eventInstant(event.end, timeZone),
        }))
        .filter(({ start, end }) => start < to && end > from);
    },

    /** Make Google match the appointment. Safe to repeat: the event ID is fixed per appointment. */
    async syncAppointment(appointment) {
      const synced = await withConnection(appointment.tenantId, async ({ client, calendarId }, options) => {
        const eventId = appointment.calendarEventId;
        if (appointment.status === "cancelled") {
          await client.events.delete({ calendarId, eventId }, options).catch((err) => {
            if (![404, 410].includes(httpStatus(err))) throw err;
          });
          return true;
        }
        const requestBody = {
          summary: `${appointment.serviceName}: ${appointment.callerName}${appointment.staffName ? ` (${appointment.staffName})` : ""}`,
          status: "confirmed",
          start: { dateTime: appointment.scheduledAt.toISOString() },
          end: { dateTime: appointment.endsAt.toISOString() },
          extendedProperties: {
            private: { aivoiceTenantId: String(appointment.tenantId), appointmentId: String(appointment.id) },
          },
        };
        try {
          await client.events.insert({ calendarId, requestBody: { id: eventId, ...requestBody } }, options);
        } catch (err) {
          if (httpStatus(err) !== 409) throw err;
          await client.events.update({ calendarId, eventId, requestBody }, options);
        }
        return true;
      });
      return synced ? "synced" : "not_connected";
    },
  };
}
