import { readdir, readFile } from "node:fs/promises";
import pg from "pg";
import { errorMessage } from "../errors.ts";
import { sslOptions } from "./database.ts";

const MIGRATIONS = new URL("../../migrations/", import.meta.url);
const LOCK_ID = 7_261_001;

/**
 * Apply migrations that have not run yet, in filename order, each in its own transaction.
 * 000-007 are safe to re-run, so databases created before tracking existed catch up normally.
 */
export async function migrate({ url, caCert = null, log = () => {} }: {
  url: string;
  caCert?: string | null;
  log?: (message: string) => void;
}): Promise<string[]> {
  const client = new pg.Client({ connectionString: url, ssl: sslOptions(url, caCert) });
  await client.connect();
  try {
    // Two deploys starting together must not run the same migration.
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await client.query("ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY");
    const { rows } = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
    const applied = new Set(rows.map((row) => row.name));
    const pending = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql") && !applied.has(name)).sort();

    for (const name of pending) {
      const sql = await readFile(new URL(name, MIGRATIONS), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${name} failed: ${errorMessage(err)}`, { cause: err });
      }
      log(`applied ${name}`);
    }
    return pending;
  } finally {
    await client.end();
  }
}
