import { auth as googleAuth, calendar as googleCalendar } from "@googleapis/calendar";
import { getCalendarConnection } from "@/features/calendar/google-connection";

export interface GoogleCalendarEvent {
  id: string;
  summary: string;
  /** ISO instant, or YYYY-MM-DD for all-day events. */
  start: string;
  allDay: boolean;
  /** Timed events only: ISO instant. */
  end: string | null;
  /** All-day events only: the first day after the event, YYYY-MM-DD. */
  endDay: string | null;
}

export interface GoogleCalendarMonth {
  events: GoogleCalendarEvent[];
  /** True when a calendar is connected but could not be read. */
  unavailable: boolean;
}

const DAY_MS = 86_400_000;
const TIMEOUT_MS = 5_000;

/** The month (0-11) with a day on each side, so that it covers that month in any time zone. */
export function monthRange(year: number, month: number): { from: Date; to: Date } {
  return { from: new Date(Date.UTC(year, month, 1) - DAY_MS), to: new Date(Date.UTC(year, month + 1, 1) + DAY_MS) };
}

export async function getGoogleCalendarMonth(tenantId: number, year: number, month: number): Promise<GoogleCalendarMonth> {
  const connection = await getCalendarConnection(tenantId);
  if (!connection) return { events: [], unavailable: false };
  try {
    const { from, to } = monthRange(year, month);
    const client = new googleAuth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
    client.setCredentials({ refresh_token: connection.refresh_token });
    const { data } = await googleCalendar({ version: "v3", auth: client }).events.list(
      {
        calendarId: connection.calendar_id,
        timeMin: from.toISOString(),
        timeMax: to.toISOString(),
        singleEvents: true,
        orderBy: "startTime",
        maxResults: 250,
      },
      { timeout: TIMEOUT_MS }
    );
    const events = (data.items ?? [])
      // Phone bookings are shown from the database already.
      .filter((event) => event.extendedProperties?.private?.aivoiceTenantId !== String(tenantId))
      .flatMap((event) => {
        const start = event.start?.dateTime ?? event.start?.date;
        return event.id && start
          ? [{ id: event.id, summary: event.summary ?? "Busy", start, allDay: !event.start?.dateTime, end: event.end?.dateTime ?? null, endDay: event.end?.date ?? null }]
          : [];
      });
    return { events, unavailable: false };
  } catch (err) {
    console.error("Could not read Google Calendar:", (err as Error).message);
    return { events: [], unavailable: true };
  }
}
