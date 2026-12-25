import type { Appointment, SyncQueue, SyncResult } from "../data/appointments.ts";
import { errorMessage } from "../errors.ts";
import type { AppointmentCalendar } from "../integrations/google-calendar.ts";
import type { Log } from "../log.ts";
import { createPoller } from "./poller.ts";

const BATCH = 10;
const MAX_ATTEMPTS = 8;
const LEASE_MS = 60_000;
const BASE_RETRY_MS = 15_000;
const MAX_RETRY_MS = 3_600_000;

/**
 * Copies appointment changes to Google Calendar in the background, so callers never wait for it and
 * a Google outage or a crash loses nothing: the queue is the appointments table itself.
 */
export function createCalendarSyncWorker({ appointments, calendar, log, intervalMs = 5_000 }: {
  appointments: SyncQueue;
  calendar: Pick<AppointmentCalendar, "syncAppointment">;
  log: Pick<Log, "error">;
  intervalMs?: number;
}) {
  async function syncOne(appointment: Appointment): Promise<void> {
    let result: SyncResult;
    try {
      result = { state: await calendar.syncAppointment(appointment) };
    } catch (err) {
      const giveUp = appointment.syncAttempts >= MAX_ATTEMPTS;
      result = {
        state: giveUp ? "failed" : "pending",
        error: errorMessage(err).slice(0, 500),
        retryInMs: Math.min(BASE_RETRY_MS * 2 ** (appointment.syncAttempts - 1), MAX_RETRY_MS),
      };
      log.error({ err, appointmentId: appointment.id, attempt: appointment.syncAttempts, giveUp }, "calendar_sync_failed");
    }
    await appointments.recordSync(appointment, result);
  }

  /** Returns whether more may be waiting. */
  async function syncBatch(): Promise<boolean> {
    const claimed = await appointments.claimForSync({ limit: BATCH, leaseMs: LEASE_MS });
    await Promise.all(claimed.map(syncOne));
    return claimed.length === BATCH;
  }

  const poller = createPoller(syncBatch, {
    intervalMs, onError: (err) => log.error({ err }, "Calendar sync could not read its queue"),
  });
  return { ...poller, runOnce: syncBatch };
}
