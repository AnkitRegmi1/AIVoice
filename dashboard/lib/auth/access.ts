import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

/** Who may use the dashboard. Everything is refused unless the environment explicitly allows it. */

const SCRYPT: ScryptOptions = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 32;

type Env = Record<string, string | undefined>;

const normalize = (email: string | null | undefined) => email?.trim().toLowerCase() ?? "";

export function isAdmin(email: string | null | undefined, env: Env = process.env): boolean {
  const admin = normalize(env.ADMIN_EMAIL);
  return admin !== "" && normalize(email) === admin;
}

export function isAllowed(email: string | null | undefined, env: Env = process.env): boolean {
  const allowed = (env.ALLOWED_EMAILS ?? "").split(",").map(normalize).filter(Boolean);
  return isAdmin(email, env) || allowed.includes(normalize(email));
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, SCRYPT, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** Format: scrypt:<salt>:<key>. No "$", which .env loaders would try to expand. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString("base64url")}:${(await derive(password, salt)).toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  const [scheme, salt, key] = stored?.trim().split(":") ?? [];
  if (scheme !== "scrypt" || !salt || !key) return false;
  const expected = Buffer.from(key, "base64url");
  const actual = await derive(password, Buffer.from(salt, "base64url"));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
