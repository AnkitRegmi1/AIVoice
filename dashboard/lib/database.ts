import { readFileSync } from "node:fs";
import pg from "pg";

/** Supabase and RDS sign with their own CA; set DATABASE_CA_CERT to verify the server, not just encrypt. */
function sslOptions(url: string): pg.PoolConfig["ssl"] {
  if (/@?(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url)) return undefined;
  const caPath = process.env.DATABASE_CA_CERT?.trim();
  if (caPath) return { ca: readFileSync(caPath, "utf8"), rejectUnauthorized: true };
  return /amazonaws\.com|supabase\.co/.test(url) ? { rejectUnauthorized: false } : undefined;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

// Kept on globalThis so hot reload in development does not open a new pool on every edit.
const shared = globalThis as typeof globalThis & { dashboardPool?: pg.Pool };

/** Created on first use: `next build` imports this module without a database. */
export function getPool(): pg.Pool {
  if (!shared.dashboardPool) {
    const url = process.env.DATABASE_URL?.trim();
    if (!url) throw new Error("DATABASE_URL is not set");
    const pool = new pg.Pool({
      connectionString: url, ssl: sslOptions(url), max: 5,
      // A database that stops answering must become an error page, not an endless wait.
      connectionTimeoutMillis: 5_000, query_timeout: 10_000,
    });
    pool.on("error", (err) => console.error("Idle database connection failed", err));
    shared.dashboardPool = pool;
  }
  return shared.dashboardPool;
}

/** Errors are thrown, never turned into empty results: "no calls yet" must not mean "database down". */
export async function query<Row extends pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<Row[]> {
  return (await getPool().query<Row>(text, params)).rows;
}
