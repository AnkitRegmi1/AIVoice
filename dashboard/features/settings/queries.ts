import type { WeeklyHours } from "@/features/settings/business-hours";
import type { BookingOptions, ServiceOption, StaffOption } from "@/features/settings/booking-options";
import { query, transaction, type Query } from "@/lib/database";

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
  /** Gets a text when a caller asks for a person. */
  alert_phone: string | null;
  text_customers: boolean;
  /** Null keeps transcripts forever. */
  transcript_days: number | null;
}

export const EMPTY_BUSINESS: BusinessInfo = {
  business_name: null, business_hours: null, weekly_hours: null, time_zone: "UTC", services: null,
  address: null, phone: null, extra_notes: null, custom_instructions: null,
  alert_phone: null, text_customers: true, transcript_days: 90,
};

const COLUMNS =
  "business_name, business_hours, weekly_hours, time_zone, services, address, phone, extra_notes, custom_instructions, alert_phone, text_customers, transcript_days";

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

export async function getBookingOptions(tenantId: number, run: Query = query): Promise<BookingOptions> {
  // One at a time, because inside a transaction both would share a connection.
  const services = await run<ServiceOption>("SELECT id::text AS key, name, minutes FROM services WHERE tenant_id = $1 AND active ORDER BY id", [tenantId]);
  const staff = await run<StaffOption>(
    "SELECT id::text AS key, name, weekly_hours, service_ids::text[] AS services FROM staff WHERE tenant_id = $1 AND active ORDER BY id",
    [tenantId]
  );
  return { services, staff };
}

/** A change that cannot be made. The message is for the person making it. */
export class SettingsError extends Error {}

const isSaved = (key: string) => /^\d{1,9}$/.test(key);

async function saveBookingOptions(run: Query, tenantId: number, { services, staff }: BookingOptions): Promise<void> {
  const kept = staff.flatMap(({ key }) => (isSaved(key) ? [Number(key)] : []));
  const [leaving] = await run<{ name: string; bookings: number }>(
    `SELECT p.name, COUNT(*)::int AS bookings FROM staff p JOIN appointments a ON a.staff_id = p.id
     WHERE p.tenant_id = $1 AND p.active AND p.id <> ALL($2::int[]) AND a.status = 'booked' AND a.scheduled_at > NOW()
     GROUP BY p.id LIMIT 1`,
    [tenantId, kept]
  );
  if (leaving) {
    throw new SettingsError(`${leaving.name} still has ${leaving.bookings} upcoming ${leaving.bookings === 1 ? "booking" : "bookings"}. Cancel them in the calendar before removing ${leaving.name}.`);
  }

  // Removed ones are only hidden, because old appointments refer to them.
  await run("UPDATE services SET active = FALSE WHERE tenant_id = $1", [tenantId]);
  await run("UPDATE staff SET active = FALSE WHERE tenant_id = $1", [tenantId]);

  const serviceIds = new Map<string, number>();
  for (const { key, name, minutes } of services) {
    const [row] = isSaved(key)
      ? await run<{ id: number }>("UPDATE services SET name = $3, minutes = $4, active = TRUE WHERE tenant_id = $1 AND id = $2 RETURNING id", [tenantId, Number(key), name, minutes])
      : await run<{ id: number }>("INSERT INTO services (tenant_id, name, minutes) VALUES ($1, $2, $3) RETURNING id", [tenantId, name, minutes]);
    if (!row) throw new SettingsError("These settings are out of date. Reload the page and try again.");
    serviceIds.set(key, row.id);
  }
  for (const { key, name, weekly_hours: hours, services: does } of staff) {
    const values = [tenantId, name, hours, does && does.map((service) => serviceIds.get(service))];
    const [row] = isSaved(key)
      ? await run("UPDATE staff SET name = $2, weekly_hours = $3, service_ids = $4, active = TRUE WHERE tenant_id = $1 AND id = $5 RETURNING id", [...values, Number(key)])
      : await run("INSERT INTO staff (tenant_id, name, weekly_hours, service_ids) VALUES ($1, $2, $3, $4) RETURNING id", values);
    if (!row) throw new SettingsError("These settings are out of date. Reload the page and try again.");
  }
}

export interface Settings {
  info: BusinessInfo;
  booking: BookingOptions;
}

/** Saves everything or nothing. Throws SettingsError if a change is not possible. */
export async function saveSettings(tenantId: number, { info, booking }: Settings): Promise<Settings> {
  return transaction(async (run) => {
    const saved = await saveBusinessInfo(run, tenantId, info);
    await saveBookingOptions(run, tenantId, booking);
    return { info: saved, booking: await getBookingOptions(tenantId, run) };
  });
}

async function saveBusinessInfo(run: Query, tenantId: number, info: BusinessInfo): Promise<BusinessInfo> {
  const rows = await run<BusinessInfo>(
    `INSERT INTO business_info (tenant_id, ${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (tenant_id) DO UPDATE SET
       business_name = EXCLUDED.business_name, business_hours = EXCLUDED.business_hours,
       weekly_hours = EXCLUDED.weekly_hours, time_zone = EXCLUDED.time_zone, services = EXCLUDED.services,
       address = EXCLUDED.address, phone = EXCLUDED.phone, extra_notes = EXCLUDED.extra_notes,
       custom_instructions = EXCLUDED.custom_instructions, alert_phone = EXCLUDED.alert_phone,
       text_customers = EXCLUDED.text_customers, transcript_days = EXCLUDED.transcript_days, updated_at = NOW()
     RETURNING ${COLUMNS}`,
    [
      tenantId, info.business_name, info.business_hours, info.weekly_hours, info.time_zone, info.services,
      info.address, info.phone, info.extra_notes, info.custom_instructions, info.alert_phone, info.text_customers, info.transcript_days,
    ]
  );
  return rows[0];
}
