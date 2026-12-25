import { query } from "@/lib/database";

export interface Appointment {
  id: number;
  caller_name: string;
  caller_phone: string | null;
  minutes: number;
  service_name: string;
  /** Null when the business has only one person to book. */
  staff_name: string | null;
  /** What became of the latest text to the customer. Null if none was due. */
  text_state: "pending" | "sent" | "delivered" | "failed" | "skipped" | null;
  text_error: string | null;
  /** Whether the customer will be texted about a change. */
  can_text: boolean;
  scheduled_at: Date;
  status: "booked" | "cancelled";
  sync_state: "pending" | "synced" | "not_connected" | "failed";
  call_id: number | null;
  /** For a cancelled appointment, when it was cancelled. */
  updated_at: Date;
}

const SELECT = `
  SELECT a.id, a.caller_name, a.caller_phone, a.scheduled_at, a.status, a.sync_state, a.minutes, a.updated_at, c.id AS call_id,
         s.name AS service_name,
         CASE WHEN (SELECT COUNT(*) FROM staff other WHERE other.tenant_id = a.tenant_id AND other.active) > 1 THEN p.name END AS staff_name,
         m.state AS text_state, m.error AS text_error, b.text_customers AND a.caller_phone IS NOT NULL AS can_text
  FROM appointments a
  JOIN services s ON s.id = a.service_id
  JOIN staff p ON p.id = a.staff_id
  JOIN business_info b ON b.tenant_id = a.tenant_id
  LEFT JOIN LATERAL (SELECT state, error FROM text_messages t WHERE t.appointment_id = a.id ORDER BY t.id DESC LIMIT 1) m ON TRUE
  LEFT JOIN calls c ON c.tenant_id = a.tenant_id AND c.call_sid = a.call_sid
  WHERE a.tenant_id = $1`;

/** Cancelled ones included, in order. */
export async function getAppointmentsBetween(tenantId: number, from: Date, to: Date): Promise<Appointment[]> {
  return query<Appointment>(`${SELECT} AND a.scheduled_at >= $2 AND a.scheduled_at < $3 ORDER BY a.scheduled_at`, [tenantId, from, to]);
}

/** By when they were cancelled, not by when they would have been. Newest first. */
export async function getCancelledBetween(tenantId: number, from: Date, to: Date): Promise<Appointment[]> {
  return query<Appointment>(`${SELECT} AND a.status = 'cancelled' AND a.updated_at >= $2 AND a.updated_at < $3 ORDER BY a.updated_at DESC`, [tenantId, from, to]);
}

/** The next bookings, including one that is under way. */
export async function getUpcomingAppointments(tenantId: number, limit: number): Promise<Appointment[]> {
  return query<Appointment>(
    `${SELECT} AND a.status = 'booked' AND a.scheduled_at + make_interval(mins => a.minutes) > NOW() ORDER BY a.scheduled_at LIMIT $2`,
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

/** The voice server notices the change (see migration 009) removes the Google Calendar event and texts the customer. */
export async function cancelAppointment(tenantId: number, id: number): Promise<boolean> {
  const rows = await query(
    "UPDATE appointments SET status = 'cancelled' WHERE id = $1 AND tenant_id = $2 AND status = 'booked' RETURNING id",
    [id, tenantId]
  );
  return rows.length > 0;
}
