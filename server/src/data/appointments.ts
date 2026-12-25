import { APPOINTMENT_MINUTES, SlotTakenError, type BookedAppointment, type BookingStore } from "../domain/booking-service.ts";
import type { QueryResult, Queryable } from "./database.ts";

const EXCLUSION_VIOLATION = "23P01";
const COLUMNS = "id, tenant_id, caller_name, scheduled_at, status, revision, calendar_event_id, sync_attempts";

/**
 * A caller may only see or change bookings made from their own number, or during this same call.
 * Enforced in SQL so no prompt or tool argument can reach another customer's appointment.
 * Parameters $1-$4: tenant, caller phone, call SID, now.
 */
const OWNED_BY_CALLER = `tenant_id = $1 AND status = 'booked' AND scheduled_at > $4
  AND (caller_phone = $2::text OR call_sid = $3::text)`;

interface AppointmentRow {
  id: number;
  tenant_id: number;
  caller_name: string | null;
  scheduled_at: Date;
  status: "booked" | "cancelled";
  revision: number;
  calendar_event_id: string;
  sync_attempts: number;
}

export interface Appointment extends BookedAppointment {
  tenantId: number;
  endsAt: Date;
  status: "booked" | "cancelled";
  revision: number;
  calendarEventId: string;
  syncAttempts: number;
}

export type SyncState = "pending" | "synced" | "failed" | "not_connected";

export interface SyncResult {
  state: SyncState;
  error?: string | null;
  retryInMs?: number;
}

/** What the calendar worker needs from the store. */
export interface SyncQueue {
  claimForSync(options: { limit: number; leaseMs: number }): Promise<Appointment[]>;
  recordSync(appointment: Pick<Appointment, "id" | "revision">, result: SyncResult): Promise<void>;
}

function toAppointment(row: AppointmentRow): Appointment {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    callerName: row.caller_name,
    scheduledAt: row.scheduled_at,
    endsAt: new Date(row.scheduled_at.getTime() + APPOINTMENT_MINUTES * 60_000),
    status: row.status,
    revision: row.revision,
    calendarEventId: row.calendar_event_id,
    syncAttempts: row.sync_attempts,
  };
}

const firstAppointment = ({ rows }: QueryResult): Appointment | null => (rows[0] ? toAppointment(rows[0]) : null);

async function rejectOverlap(promise: Promise<QueryResult>): Promise<QueryResult> {
  try {
    return await promise;
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === EXCLUSION_VIOLATION) throw new SlotTakenError("Overlaps an existing appointment", { cause: err });
    throw err;
  }
}

export function createAppointmentStore(db: Queryable) {
  return {
    async create({ tenantId, callerName, callerPhone = null, callSid = null, scheduledAt }) {
      const { rows } = await rejectOverlap(db.query(
        `INSERT INTO appointments (tenant_id, caller_name, caller_phone, call_sid, scheduled_at)
         VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
        [tenantId, callerName, callerPhone, callSid, scheduledAt]
      ));
      return toAppointment(rows[0]);
    },

    async findBookedInCall({ tenantId, callSid, scheduledAt }) {
      return firstAppointment(await db.query(
        `SELECT ${COLUMNS} FROM appointments
         WHERE tenant_id = $1 AND call_sid = $2 AND scheduled_at = $3 AND status = 'booked'`,
        [tenantId, callSid, scheduledAt]
      ));
    },

    async busyIntervals(tenantId, from, to) {
      const { rows } = await db.query(
        `SELECT scheduled_at FROM appointments
         WHERE tenant_id = $1 AND status = 'booked'
           AND scheduled_at > $2::timestamptz - make_interval(mins => $4) AND scheduled_at < $3
         ORDER BY scheduled_at`,
        [tenantId, from, to, APPOINTMENT_MINUTES]
      );
      return rows.map(({ scheduled_at: start }: Pick<AppointmentRow, "scheduled_at">) => ({
        start, end: new Date(start.getTime() + APPOINTMENT_MINUTES * 60_000),
      }));
    },

    async listUpcomingForCaller({ tenantId, callerPhone = null, callSid, now }) {
      const { rows } = await db.query(
        `SELECT ${COLUMNS} FROM appointments WHERE ${OWNED_BY_CALLER} ORDER BY scheduled_at LIMIT 5`,
        [tenantId, callerPhone, callSid, now]
      );
      return rows.map(toAppointment);
    },

    async cancelForCaller({ tenantId, appointmentId, callerPhone = null, callSid, now }) {
      return firstAppointment(await db.query(
        `UPDATE appointments SET status = 'cancelled' WHERE ${OWNED_BY_CALLER} AND id = $5 RETURNING ${COLUMNS}`,
        [tenantId, callerPhone, callSid, now, appointmentId]
      ));
    },

    async rescheduleForCaller({ tenantId, appointmentId, callerPhone = null, callSid, scheduledAt, now }) {
      return firstAppointment(await rejectOverlap(db.query(
        `UPDATE appointments SET scheduled_at = $6 WHERE ${OWNED_BY_CALLER} AND id = $5 RETURNING ${COLUMNS}`,
        [tenantId, callerPhone, callSid, now, appointmentId, scheduledAt]
      )));
    },

    /**
     * Lease appointments whose Google Calendar copy is out of date. SKIP LOCKED lets several server
     * instances work the queue; the lease expires by itself if this process dies mid-sync.
     */
    async claimForSync({ limit, leaseMs }) {
      const { rows } = await db.query(
        `UPDATE appointments
         SET sync_after = NOW() + make_interval(secs => $2), sync_attempts = sync_attempts + 1
         WHERE id IN (
           SELECT id FROM appointments WHERE sync_state = 'pending' AND sync_after <= NOW()
           ORDER BY sync_after LIMIT $1 FOR UPDATE SKIP LOCKED
         )
         RETURNING ${COLUMNS}`,
        [limit, leaseMs / 1000]
      );
      return rows.map(toAppointment);
    },

    /** If the appointment changed while it was syncing, ignore the result and queue it again now. */
    async recordSync({ id, revision }, { state, error = null, retryInMs = 0 }) {
      await db.query(
        `UPDATE appointments SET
           sync_state = CASE WHEN revision = $2 THEN $3 ELSE 'pending' END,
           sync_after = CASE WHEN revision = $2 THEN NOW() + make_interval(secs => $4) ELSE NOW() END,
           sync_error = $5
         WHERE id = $1`,
        [id, revision, state, retryInMs / 1000, error]
      );
    },
  } satisfies BookingStore & SyncQueue;
}
