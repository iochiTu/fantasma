import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { packsFromEnv, paymentsFromEnv } from "./billing";
import { S3BlobStore, s3SettingsFromEnv } from "./blobs";
import { adaptersFromEnv, chatProvidersFromEnv, textModelsFromEnv } from "./catalog";
import { loadConfig } from "./config";
import { allowAllModerator } from "./jobs";
import { moderatorFromEnv } from "./moderation";
import { createServices } from "./services";

const config = loadConfig();
const s3 = s3SettingsFromEnv(process.env);
console.log(s3 ? `[api] files: bucket "${s3.bucket}" at ${new URL(s3.endpoint).host}`
    : `[api] files: local disk (${config.dataDir ?? "in memory"})${config.production ? "; set S3_* for R2, or keep this on a persistent volume" : ""}`);
const textModels = textModelsFromEnv(process.env);
const chat = chatProvidersFromEnv(process.env, textModels);
const services = createServices({
    config,
    adapters: adaptersFromEnv(process.env),
    chat,
    textModels,
    moderator: moderatorFromEnv(process.env, chat, textModels["text-fast"]) ?? allowAllModerator,
    payments: paymentsFromEnv(process.env),
    packs: packsFromEnv(process.env),
    blobs: s3 ? new S3BlobStore(s3) : undefined,
});
services.runner.start();

const server = serve({ fetch: createApp(services).fetch, port: config.port }, (info) => {
    const auth = config.auth.mode === "supabase" ? `Supabase Auth at ${config.auth.url}` : "development sign-in (Bearer dev_<id>)";
    console.log(`[api] listening on http://localhost:${info.port} (sign-in: ${auth}; data: ${config.dataDir ?? "in memory"})`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
        services.runner.stop();
        server.close(() => process.exit(0));
    });
}
