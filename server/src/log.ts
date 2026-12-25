/** The part of Fastify's logger this app uses, so tests can pass a plain object. */
export interface Log {
  info(details: object, message?: string): void;
  warn(details: object, message?: string): void;
  error(details: object, message?: string): void;
  child(bindings: Record<string, unknown>): Log;
}
