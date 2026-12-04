import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { adaptersFromEnv } from "./catalog";
import { loadConfig } from "./config";
import { createServices } from "./services";

const config = loadConfig();
const services = createServices({ config, adapters: adaptersFromEnv(process.env) });
services.runner.start();

const server = serve({ fetch: createApp(services).fetch, port: config.port }, (info) => {
    console.log(`[api] listening on http://localhost:${info.port} (data: ${config.dataDir ?? "in memory"})`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
        services.runner.stop();
        server.close(() => process.exit(0));
    });
}
