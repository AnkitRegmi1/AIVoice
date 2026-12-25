/** Anything can be thrown, so read a message without assuming it is an Error. */
export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
