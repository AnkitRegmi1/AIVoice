import { randomBytes } from "node:crypto";
import pg from "pg";
import { migrate } from "../../src/data/migrate.ts";

const ADMIN_URL = process.env.TEST_DATABASE_URL;
if (!ADMIN_URL && process.env.CI) throw new Error("TEST_DATABASE_URL is required in CI: database tests must not be skipped");

/** Pass as test options: these tests need a real Postgres because Postgres enforces the rules under test. */
export const needsDatabase = { skip: ADMIN_URL ? false : "set TEST_DATABASE_URL to run (see README)" };

async function admin(sql: string): Promise<void> {
  const client = new pg.Client({ connectionString: ADMIN_URL });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

export interface TestDatabase {
  url: string;
  drop: () => Promise<void>;
}

/** A new, empty database, so test files can run in parallel and never touch existing data. */
export async function createTestDatabase({ migrated = true } = {}): Promise<TestDatabase> {
  if (!ADMIN_URL) throw new Error("TEST_DATABASE_URL is not set");
  const name = `aivoice_test_${randomBytes(6).toString("hex")}`;
  await admin(`CREATE DATABASE ${name}`);
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  if (migrated) await migrate({ url: url.toString() });
  return { url: url.toString(), drop: () => admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`) };
}
