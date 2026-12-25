import type { WeeklyHours } from "@/features/settings/business-hours";
import { query } from "@/lib/database";

export interface BusinessInfo {
  business_name: string | null;
  business_hours: string | null;
  weekly_hours: WeeklyHours | null;
  time_zone: string;
  services: string | null;
  address: string | null;
  phone: string | null;
  extra_notes: string | null;
  custom_instructions: string | null;
}

export const EMPTY_BUSINESS: BusinessInfo = {
  business_name: null, business_hours: null, weekly_hours: null, time_zone: "UTC", services: null,
  address: null, phone: null, extra_notes: null, custom_instructions: null,
};

const COLUMNS =
  "business_name, business_hours, weekly_hours, time_zone, services, address, phone, extra_notes, custom_instructions";

export async function getBusinessInfo(tenantId: number): Promise<BusinessInfo | null> {
  const rows = await query<BusinessInfo>(`SELECT ${COLUMNS} FROM business_info WHERE tenant_id = $1`, [tenantId]);
  return rows[0] ?? null;
}

export async function getTimeZone(tenantId: number): Promise<string> {
  return (await getBusinessInfo(tenantId))?.time_zone ?? "UTC";
}

export interface BusinessIdentity {
  name: string;
  /** The number callers dial to reach Sarah. */
  answered_phone: string | null;
}

export async function getBusinessIdentity(tenantId: number): Promise<BusinessIdentity | null> {
  const rows = await query<BusinessIdentity>(
    `SELECT COALESCE(b.business_name, t.name) AS name, t.twilio_phone AS answered_phone
     FROM tenants t LEFT JOIN business_info b ON b.tenant_id = t.id WHERE t.id = $1`,
    [tenantId]
  );
  return rows[0] ?? null;
}

export async function saveBusinessInfo(tenantId: number, info: BusinessInfo): Promise<BusinessInfo> {
  const rows = await query<BusinessInfo>(
    `INSERT INTO business_info (tenant_id, ${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (tenant_id) DO UPDATE SET
       business_name = EXCLUDED.business_name, business_hours = EXCLUDED.business_hours,
       weekly_hours = EXCLUDED.weekly_hours, time_zone = EXCLUDED.time_zone, services = EXCLUDED.services,
       address = EXCLUDED.address, phone = EXCLUDED.phone, extra_notes = EXCLUDED.extra_notes,
       custom_instructions = EXCLUDED.custom_instructions, updated_at = NOW()
     RETURNING ${COLUMNS}`,
    [
      tenantId, info.business_name, info.business_hours, info.weekly_hours, info.time_zone, info.services,
      info.address, info.phone, info.extra_notes, info.custom_instructions,
    ]
  );
  return rows[0];
}
