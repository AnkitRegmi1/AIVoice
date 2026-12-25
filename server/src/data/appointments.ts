import { RepeatedBookingError, SlotTakenError, type BookedAppointment, type BookingStore } from "../domain/booking-service.ts";
import type { QueryResult, Queryable } from "./database.ts";

const EXCLUSION_VIOLATION = "23P01";
const UNIQUE_VIOLATION = "23505";
const COLUMNS = `id, tenant_id, caller_name, scheduled_at, minutes, service_id, staff_id, status, revision, calendar_event_id, sync_attempts,
  (SELECT s.name FROM services s WHERE s.id = appointments.service_id) AS service_name,
  (SELECT p.name FROM staff p WHERE p.id = appointments.staff_id
     AND EXISTS (SELECT 1 FROM staff other WHERE other.tenant_id = p.tenant_id AND other.active AND other.id <> p.id)) AS staff_name`;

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
  minutes: number;
  service_id: number;
  service_name: string;
  staff_id: number;
  staff_name: string | null;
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

const endOf = ({ scheduled_at: start, minutes }: Pick<AppointmentRow, "scheduled_at" | "minutes">) => new Date(start.getTime() + minutes * 60_000);

function toAppointment(row: AppointmentRow): Appointment {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    callerName: row.caller_name,
    scheduledAt: row.scheduled_at,
    endsAt: endOf(row),
    minutes: row.minutes,
    serviceId: row.service_id,
    serviceName: row.service_name,
    staffId: row.staff_id,
    staffName: row.staff_name,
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
    const code = (err as { code?: unknown } | null)?.code;
    if (code === EXCLUSION_VIOLATION) throw new SlotTakenError("Overlaps an existing appointment", { cause: err });
    if (code === UNIQUE_VIOLATION) throw new RepeatedBookingError("Already booked in this call", { cause: err });
    throw err;
  }
}

export function createAppointmentStore(db: Queryable) {
  return {
    async create({ tenantId, callerName, callerPhone = null, callSid = null, scheduledAt, minutes, serviceId, staffId }) {
      const { rows } = await rejectOverlap(db.query(
        `INSERT INTO appointments (tenant_id, caller_name, caller_phone, call_sid, scheduled_at, minutes, service_id, staff_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${COLUMNS}`,
        [tenantId, callerName, callerPhone, callSid, scheduledAt, minutes, serviceId, staffId]
      ));
      return toAppointment(rows[0]);
    },

    async findBookedInCall({ tenantId, callSid, callerName, scheduledAt }) {
      return firstAppointment(await db.query(
        `SELECT ${COLUMNS} FROM appointments
         WHERE tenant_id = $1 AND call_sid = $2 AND scheduled_at = $3 AND LOWER(caller_name) = LOWER($4) AND status = 'booked'`,
        [tenantId, callSid, scheduledAt, callerName]
      ));
    },

    async busyIntervals(tenantId, from, to) {
      const { rows } = await db.query(
        `SELECT scheduled_at, minutes, staff_id FROM appointments
         WHERE tenant_id = $1 AND status = 'booked'
           AND scheduled_at + make_interval(mins => minutes) > $2 AND scheduled_at < $3
         ORDER BY scheduled_at`,
        [tenantId, from, to]
      );
      return rows.map((row: Pick<AppointmentRow, "scheduled_at" | "minutes" | "staff_id">) => ({
        start: row.scheduled_at, end: endOf(row), staffId: row.staff_id,
      }));
    },

    async listUpcomingForCaller({ tenantId, callerPhone = null, callSid, now }) {
      const { rows } = await db.query(
        `SELECT ${COLUMNS} FROM appointments WHERE ${OWNED_BY_CALLER} ORDER BY scheduled_at LIMIT 5`,
        [tenantId, callerPhone, callSid, now]
      );
      return rows.map(toAppointment);
    },

    async findForCaller({ tenantId, appointmentId, callerPhone = null, callSid, now }) {
      return firstAppointment(await db.query(
        `SELECT ${COLUMNS} FROM appointments WHERE ${OWNED_BY_CALLER} AND id = $5`,
        [tenantId, callerPhone, callSid, now, appointmentId]
      ));
    },

    async cancelForCaller({ tenantId, appointmentId, callerPhone = null, callSid, now }) {
      return firstAppointment(await db.query(
        `UPDATE appointments SET status = 'cancelled' WHERE ${OWNED_BY_CALLER} AND id = $5 RETURNING ${COLUMNS}`,
        [tenantId, callerPhone, callSid, now, appointmentId]
      ));
    },

    async rescheduleForCaller({ tenantId, appointmentId, callerPhone = null, callSid, scheduledAt, staffId, now }) {
      return firstAppointment(await rejectOverlap(db.query(
        `UPDATE appointments SET scheduled_at = $6, staff_id = $7 WHERE ${OWNED_BY_CALLER} AND id = $5 RETURNING ${COLUMNS}`,
        [tenantId, callerPhone, callSid, now, appointmentId, scheduledAt, staffId]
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
