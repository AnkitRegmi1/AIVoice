import { readFileSync } from "node:fs";
import pg from "pg";

export type QueryResult = pg.QueryResult;

/** Anything that can run one SQL statement: the pool, or a connection inside a transaction. */
export interface Queryable {
  query(text: string, params?: unknown[]): Promise<QueryResult>;
}

export interface Database extends Queryable {
  transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const isLocal = (url: string) => /@?(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
const requiresTls = (url: string) => /amazonaws\.com|supabase\.co/.test(url);

/**
 * TLS settings for a connection string. Supabase and RDS sign with their own CA, so without
 * DATABASE_CA_CERT the connection is encrypted but the server's identity is not verified.
 */
export function sslOptions(url: string, caCertPath: string | null = null) {
  if (isLocal(url)) return undefined;
  if (caCertPath) return { ca: readFileSync(caCertPath, "utf8"), rejectUnauthorized: true };
  return requiresTls(url) ? { rejectUnauthorized: false } : undefined;
}

export function createDatabase(
  { url, caCert = null, poolMax = 10 }: { url: string; caCert?: string | null; poolMax?: number },
  { onError = () => {} }: { onError?: (err: Error) => void } = {}
): Database {
  const pool = new pg.Pool({
    connectionString: url,
    ssl: sslOptions(url, caCert),
    max: poolMax,
    // A caller is waiting on the line: fail in seconds rather than hang.
    connectionTimeoutMillis: 5_000,
    query_timeout: 5_000,
  });
  // An idle connection dropping must not crash the process mid-call.
  pool.on("error", onError);

  return {
    query: (text, params) => pool.query(text, params),
    async transaction<T>(work: (tx: Queryable) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work(client);
        await client.query("COMMIT");
        client.release();
        return result;
      } catch (err) {
        // If ROLLBACK also fails the connection is broken: destroy it instead of reusing it.
        const broken = await client.query("ROLLBACK").then(() => undefined, (rollbackError: Error) => rollbackError);
        client.release(broken);
        throw err;
      }
    },
    close: () => pool.end(),
  };
}
