import { query } from "@/lib/database";

/** Wrong passwords allowed in any 15 minutes. */
export const LIMITS = {
  /** One email from one address: someone mistyping, or guessing. */
  emailAtAddress: 5,
  /** One address, whatever emails it tries. */
  address: 20,
  /** One email from everywhere, for guesses spread over many addresses. */
  email: 30,
};
const WINDOW = "INTERVAL '15 minutes'";

export type Attempt = { allowed: true; succeeded: () => Promise<void> } | { allowed: false };

/** The last entry is the one added by the proxy in front of this server. Anything before it can be made up. */
export function clientAddress(forwardedFor: string | undefined): string {
  return forwardedFor?.split(",").at(-1)?.trim().slice(0, 64) || "unknown";
}

/**
 * Call before checking a password. The attempt is written first and counted second, so a burst of
 * guesses sent together cannot slip through before any of them is counted.
 */
export async function startAttempt(emailAsTyped: string, address: string): Promise<Attempt> {
  const email = emailAsTyped.trim().toLowerCase().slice(0, 320);
  await query("DELETE FROM sign_in_attempts WHERE attempted_at < NOW() - INTERVAL '1 day'");
  const [{ id }] = await query<{ id: string }>("INSERT INTO sign_in_attempts (email, address) VALUES ($1, $2) RETURNING id", [email, address]);
  const [counts] = await query<Record<keyof typeof LIMITS, number>>(
    `SELECT COUNT(*) FILTER (WHERE email = $1 AND address = $2)::int AS "emailAtAddress",
            COUNT(*) FILTER (WHERE address = $2)::int AS address,
            COUNT(*) FILTER (WHERE email = $1)::int AS email
     FROM sign_in_attempts WHERE attempted_at > NOW() - ${WINDOW}`,
    [email, address]
  );
  if (counts.emailAtAddress > LIMITS.emailAtAddress || counts.address > LIMITS.address || counts.email > LIMITS.email) {
    // Refused attempts do not count, or someone who keeps trying would never be let back in.
    await query("DELETE FROM sign_in_attempts WHERE id = $1", [id]);
    return { allowed: false };
  }
  return {
    allowed: true,
    succeeded: async () => { await query("DELETE FROM sign_in_attempts WHERE email = $1 AND address = $2", [email, address]); },
  };
}
