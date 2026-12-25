import { createInterface } from "node:readline/promises";
import { hashPassword } from "../lib/auth/access.ts";

const MIN_LENGTH = 12;
const prompt = createInterface({ input: process.stdin, output: process.stderr });
const password = await prompt.question("Dashboard password: ");
prompt.close();
if (password.length < MIN_LENGTH) {
  console.error(`Use at least ${MIN_LENGTH} characters.`);
  process.exit(1);
}
console.log(`DASHBOARD_PASSWORD_HASH=${await hashPassword(password)}`);
