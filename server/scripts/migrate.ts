import "dotenv/config";
import { migrate } from "../src/data/migrate.ts";
import { errorMessage } from "../src/errors.ts";

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
try {
  const applied = await migrate({ url, caCert: process.env.DATABASE_CA_CERT?.trim() || null, log: console.log });
  console.log(applied.length ? `${applied.length} migration(s) applied.` : "Already up to date.");
} catch (err) {
  console.error(errorMessage(err));
  process.exit(1);
}
