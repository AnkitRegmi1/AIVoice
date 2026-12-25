import "dotenv/config";
import { buildApp } from "./app.ts";
import { ConfigError, loadConfig } from "./config.ts";

let config;
try {
  config = loadConfig();
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  console.error(err.message);
  process.exit(1);
}

const { app, shutdown } = await buildApp(config);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => shutdown().then(() => process.exit(0), (err) => {
    app.log.error({ err }, "Shutdown failed");
    process.exit(1);
  }));
}
await app.listen({ port: config.port, host: "0.0.0.0" });
