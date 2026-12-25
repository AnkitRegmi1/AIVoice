import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { after, before } from "node:test";
import pg from "pg";
import { getPool } from "@/lib/database";

const ADMIN_URL = process.env.TEST_DATABASE_URL;
if (!ADMIN_URL && process.env.CI) throw new Error("TEST_DATABASE_URL is required in CI: database tests must not be skipped");

/** Pass as test options. */
export const needsDatabase = { skip: ADMIN_URL ? false : "set TEST_DATABASE_URL to run (see README)" };

const MIGRATIONS = new URL("../../../server/migrations/", import.meta.url);

async function run(url: string, work: (client: pg.Client) => Promise<unknown>) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

/**
 * Points the dashboard's own connection at a new database with the voice server's real tables, for one
 * test file. The database in .env is never used: DATABASE_URL is always replaced.
 */
export function setUpTestDatabase() {
  delete process.env.DATABASE_URL;
  if (!ADMIN_URL) return;
  const name = `aivoice_dashboard_test_${randomBytes(6).toString("hex")}`;
  before(async () => {
    await run(ADMIN_URL, (client) => client.query(`CREATE DATABASE ${name}`));
    const url = new URL(ADMIN_URL);
    url.pathname = `/${name}`;
    await run(url.toString(), async (client) => {
      for (const file of (await readdir(MIGRATIONS)).filter((file) => file.endsWith(".sql")).sort()) {
        await client.query(await readFile(new URL(file, MIGRATIONS), "utf8"));
      }
    });
    process.env.DATABASE_URL = url.toString();
  });
  after(async () => {
    if (!process.env.DATABASE_URL) return;
    await getPool().end();
    await run(ADMIN_URL, (client) => client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
  });
}
