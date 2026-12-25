import { query } from "@/lib/database";

export interface Tenant {
  id: number;
  name: string;
  twilio_phone: string | null;
  created_at: Date;
}

const COLUMNS = "id, name, twilio_phone, created_at";

export async function getTenants(): Promise<Tenant[]> {
  return query<Tenant>(`SELECT ${COLUMNS} FROM tenants ORDER BY created_at DESC`);
}

/** Null when another tenant already uses the phone number. */
export async function createTenant(name: string, twilioPhone: string | null): Promise<Tenant | null> {
  const rows = await query<Tenant>(
    `INSERT INTO tenants (name, twilio_phone) VALUES ($1, $2) ON CONFLICT (twilio_phone) DO NOTHING RETURNING ${COLUMNS}`,
    [name, twilioPhone]
  );
  return rows[0] ?? null;
}
