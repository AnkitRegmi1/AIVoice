import assert from "node:assert/strict";
import type { Server } from "node:net";

/** A stand-in with only the methods a test needs. Calling any other method fails the test. */
export const stub = <T extends object>(methods: Partial<T>): T => methods as T;

/** The value, or a failed test if it is missing. */
export function must<T>(value: T | null | undefined, message = "expected a value"): T {
  assert.ok(value !== null && value !== undefined, message);
  return value;
}

export function portOf(server: Pick<Server, "address">): number {
  const address = server.address();
  assert.ok(address && typeof address === "object", "the server is not listening");
  return address.port;
}
