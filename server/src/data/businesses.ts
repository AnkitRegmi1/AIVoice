import type { BookingBusiness } from "../domain/booking-service.ts";
import { parseWeeklyHours } from "../domain/business-hours.ts";
import type { Queryable } from "./database.ts";

/** Everything the assistant is told about a business. Only the name is sure to be known. */
export interface Business extends BookingBusiness {
  name: string;
  hoursText?: string | null;
  services?: string | null;
  address?: string | null;
  phone?: string | null;
  notes?: string | null;
  customInstructions?: string | null;
}

export interface GoogleCredentials {
  refreshToken: string;
  calendarId: string;
}

export function createBusinessStore(db: Queryable) {
  return {
    async findTenantIdByPhone(phone: string): Promise<number | null> {
      const { rows } = await db.query("SELECT id FROM tenants WHERE twilio_phone = $1", [phone]);
      return rows[0]?.id ?? null;
    },

    /** Everything a call needs to know about the business. Throws for an unknown tenant. */
    async load(tenantId: number): Promise<Business> {
      const { rows } = await db.query(
        `SELECT t.id, t.name AS tenant_name, b.business_name, b.business_hours, b.weekly_hours, b.time_zone,
                b.services, b.address, b.phone, b.extra_notes, b.custom_instructions
         FROM tenants t LEFT JOIN business_info b ON b.tenant_id = t.id
         WHERE t.id = $1`,
        [tenantId]
      );
      const row = rows[0];
      if (!row) throw new Error(`Unknown tenant ${tenantId}`);
      return {
        tenantId: row.id,
        name: row.business_name || row.tenant_name,
        hoursText: row.business_hours,
        weeklyHours: parseWeeklyHours(row.weekly_hours),
        timeZone: row.time_zone || "UTC",
        services: row.services,
        address: row.address,
        phone: row.phone,
        notes: row.extra_notes,
        customInstructions: row.custom_instructions,
      };
    },

    async googleCredentials(tenantId: number): Promise<GoogleCredentials | null> {
      const { rows } = await db.query(
        "SELECT refresh_token, calendar_id FROM tenant_google_tokens WHERE tenant_id = $1",
        [tenantId]
      );
      return rows[0] ? { refreshToken: rows[0].refresh_token, calendarId: rows[0].calendar_id || "primary" } : null;
    },
  };
}
