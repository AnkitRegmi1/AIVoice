import { query } from "@/lib/database";

export interface Appointment {
  id: number;
  caller_name: string;
  caller_phone: string | null;
  scheduled_at: Date;
  status: "booked" | "cancelled";
  sync_state: "pending" | "synced" | "not_connected" | "failed";
  call_id: number | null;
}

const SELECT = `
  SELECT a.id, a.caller_name, a.caller_phone, a.scheduled_at, a.status, a.sync_state, c.id AS call_id
  FROM appointments a
  LEFT JOIN calls c ON c.tenant_id = a.tenant_id AND c.call_sid = a.call_sid
  WHERE a.tenant_id = $1`;

/** Cancelled ones included, in order. */
export async function getAppointmentsBetween(tenantId: number, from: Date, to: Date): Promise<Appointment[]> {
  return query<Appointment>(`${SELECT} AND a.scheduled_at >= $2 AND a.scheduled_at < $3 ORDER BY a.scheduled_at`, [tenantId, from, to]);
}

/** The next bookings, including one that is under way. */
export async function getUpcomingAppointments(tenantId: number, limit: number): Promise<Appointment[]> {
  return query<Appointment>(
    `${SELECT} AND a.status = 'booked' AND a.scheduled_at > NOW() - INTERVAL '45 minutes' ORDER BY a.scheduled_at LIMIT $2`,
    [tenantId, limit]
  );
}

export async function getAppointmentsFromCall(tenantId: number, callId: number): Promise<Appointment[]> {
  return query<Appointment>(`${SELECT} AND c.id = $2 ORDER BY a.scheduled_at`, [tenantId, callId]);
}

/** Upcoming bookings that the voice server gave up copying to Google Calendar. */
export async function getUnsyncedAppointments(tenantId: number): Promise<Appointment[]> {
  return query<Appointment>(
    `${SELECT} AND a.status = 'booked' AND a.sync_state = 'failed' AND a.scheduled_at > NOW() ORDER BY a.scheduled_at`,
    [tenantId]
  );
}

/** The voice server notices the change (see migration 009) and removes the Google Calendar event. */
export async function cancelAppointment(tenantId: number, id: number): Promise<boolean> {
  const rows = await query(
    "UPDATE appointments SET status = 'cancelled' WHERE id = $1 AND tenant_id = $2 AND status = 'booked' RETURNING id",
    [id, tenantId]
  );
  return rows.length > 0;
}
