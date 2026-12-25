import { query } from "@/lib/database";

export interface CalendarConnection {
  refresh_token: string;
  calendar_id: string;
  updated_at: Date;
}

export async function getCalendarConnection(tenantId: number): Promise<CalendarConnection | null> {
  const rows = await query<CalendarConnection>(
    "SELECT refresh_token, calendar_id, updated_at FROM tenant_google_tokens WHERE tenant_id = $1",
    [tenantId]
  );
  return rows[0] ?? null;
}

export async function saveGoogleTokens(tenantId: number, refreshToken: string): Promise<void> {
  // One statement, so bookings made before connecting are queued only if the connection was saved.
  await query(
    `WITH saved AS (
       INSERT INTO tenant_google_tokens (tenant_id, refresh_token) VALUES ($1, $2)
       ON CONFLICT (tenant_id) DO UPDATE SET refresh_token = EXCLUDED.refresh_token, updated_at = NOW()
       RETURNING tenant_id
     )
     UPDATE appointments a SET sync_state = 'pending', sync_after = NOW(), sync_attempts = 0
     FROM saved
     WHERE a.tenant_id = saved.tenant_id AND a.status = 'booked' AND a.scheduled_at > NOW()
       AND a.sync_state IN ('not_connected', 'failed')`,
    [tenantId, refreshToken]
  );
}

export async function deleteGoogleTokens(tenantId: number): Promise<void> {
  await query("DELETE FROM tenant_google_tokens WHERE tenant_id = $1", [tenantId]);
}
