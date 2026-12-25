import type { TextDetails } from "../domain/texts.ts";
import type { Queryable } from "./database.ts";

export interface QueuedText extends Omit<TextDetails, "businessPhone"> {
  id: number;
  toPhone: string;
  /** The number customers know. Null when the business has none yet. */
  businessPhone: string | null;
  attempts: number;
  /** A later text about the same thing is waiting or already sent. */
  superseded: boolean;
}

export type SendResult =
  | { state: "sent" | "skipped" }
  | { state: "failed"; error: string }
  | { state: "pending"; error: string; retryInMs: number };

export interface TextQueue {
  claimForSending(options: { limit: number; leaseMs: number }): Promise<QueuedText[]>;
  recordResult(id: number, result: SendResult): Promise<void>;
}

/** Texts are queued by database triggers and by CallStore.saveRequest (see migration 014). */
export function createTextStore(db: Queryable) {
  return {
    /** Works like AppointmentStore.claimForSync: a lease that expires by itself, shared safely between servers. */
    async claimForSending({ limit, leaseMs }) {
      const { rows } = await db.query(
        `WITH claimed AS (
           UPDATE text_messages SET send_after = NOW() + make_interval(secs => $2), attempts = attempts + 1
           WHERE id IN (
             SELECT id FROM text_messages WHERE state = 'pending' AND send_after <= NOW()
             ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED
           )
           RETURNING *
         )
         SELECT m.id, m.kind, m.to_phone, m.attempts, t.twilio_phone, COALESCE(b.business_name, t.name) AS business_name,
                COALESCE(b.time_zone, 'UTC') AS time_zone, a.scheduled_at, c.caller_name, c.callback_phone, c.staff_request,
                CASE WHEN (SELECT COUNT(*) FROM services s WHERE s.tenant_id = m.tenant_id AND s.active) > 1 THEN sv.name END AS service_name,
                CASE WHEN (SELECT COUNT(*) FROM staff p WHERE p.tenant_id = m.tenant_id AND p.active) > 1 THEN st.name END AS staff_name,
                EXISTS (SELECT 1 FROM text_messages later WHERE later.id > m.id
                          AND (later.appointment_id = m.appointment_id OR later.call_id = m.call_id)) AS superseded
         FROM claimed m
         JOIN tenants t ON t.id = m.tenant_id
         LEFT JOIN business_info b ON b.tenant_id = m.tenant_id
         LEFT JOIN appointments a ON a.id = m.appointment_id
         LEFT JOIN services sv ON sv.id = a.service_id
         LEFT JOIN staff st ON st.id = a.staff_id
         LEFT JOIN calls c ON c.id = m.call_id
         ORDER BY m.id`,
        [limit, leaseMs / 1000]
      );
      return rows.map((row) => ({
        id: row.id, kind: row.kind, toPhone: row.to_phone, attempts: row.attempts, superseded: row.superseded,
        businessName: row.business_name, businessPhone: row.twilio_phone, timeZone: row.time_zone,
        scheduledAt: row.scheduled_at, serviceName: row.service_name, staffName: row.staff_name,
        callerName: row.caller_name, callbackPhone: row.callback_phone, request: row.staff_request,
      }));
    },

    /** Twilio's delivery report can arrive first, and it knows more, so only a pending text is changed. */
    async recordResult(id, result) {
      const { error, retryInMs } = { error: null, retryInMs: 0, ...result };
      await db.query(
        `UPDATE text_messages SET state = $2, error = $3, send_after = NOW() + make_interval(secs => $4)
         WHERE id = $1 AND state = 'pending'`,
        [id, result.state, error, retryInMs / 1000]
      );
    },

    /** What Twilio says happened to a text it accepted. Reports can arrive twice or out of order. */
    async recordDelivery(id: number, report: { state: "delivered" } | { state: "failed"; error: string }): Promise<void> {
      await db.query(
        "UPDATE text_messages SET state = $2, error = $3 WHERE id = $1 AND state IN ('pending', 'sent')",
        [id, report.state, report.state === "failed" ? report.error : null]
      );
    },
  } satisfies TextQueue & Record<string, unknown>;
}
