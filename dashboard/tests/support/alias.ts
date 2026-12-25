import { existsSync } from "node:fs";
import { registerHooks } from "node:module";

/** Lets tests load modules that use the "@/" shorthand, which only Next.js understands. */
const root = new URL("../../", import.meta.url);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!specifier.startsWith("@/")) return nextResolve(specifier, context);
    const file = [".ts", ".tsx"].map((extension) => new URL(specifier.slice(2) + extension, root)).find((url) => existsSync(url));
    return nextResolve(file?.href ?? specifier, context);
  },
});
