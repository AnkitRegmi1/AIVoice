import path from "node:path";
import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";

const here = import.meta.dirname;

// Next only loads .env files from dashboard/; also read the repo root so both services can share one.
loadEnvConfig(path.resolve(here, ".."));
loadEnvConfig(here);

const nextConfig: NextConfig = {
  output: "standalone",
  turbopack: { root: here },
  // These use native Node.js APIs that do not survive bundling.
  serverExternalPackages: ["pg", "pdf-parse", "pdfjs-dist"],
  // pdf-parse loads these at runtime by name, so the standalone build cannot see that it needs them.
  outputFileTracingIncludes: {
    "/api/documents": ["pdf-parse/dist", "pdfjs-dist/legacy/build", "@napi-rs"].map((dir) => `./node_modules/${dir}/**/*`),
  },
  // Addresses from before the redesign.
  redirects: async () => [
    { source: "/inbox", destination: "/calls", permanent: false },
    { source: "/business", destination: "/settings", permanent: false },
  ],
};

export default nextConfig;
