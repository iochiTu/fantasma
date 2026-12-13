import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { packsFromEnv, paymentsFromEnv } from "./billing";
import { storeBillingFromEnv } from "./iap";
import { S3BlobStore, s3SettingsFromEnv } from "./blobs";
import { adaptersFromEnv, chatProvidersFromEnv, modelDefinitionsFromEnv, routesFromEnv, textModelsFromEnv } from "./catalog";
import { loadConfig } from "./config";
import { openDatabase } from "./db";
import { allowAllModerator } from "./jobs";
import { moderatorFromEnv } from "./moderation";
import { ffmpegRendererFromEnv } from "./render";
import { createServices } from "./services";

const config = loadConfig();
const s3 = s3SettingsFromEnv(process.env);
if (config.production && !s3 && !process.env.DATA_DIR) {
    throw new Error("[api] Set S3_* in production: files kept on the server's own disk are lost when it is replaced. To keep them on a persistent volume instead, set DATA_DIR to its path.");
}
console.log(s3 ? `[api] files: bucket "${s3.bucket}" at ${new URL(s3.endpoint).host}`
    : `[api] files: local disk (${config.dataDir ?? "in memory"})${config.production ? "; set S3_* for R2, or keep this on a persistent volume" : ""}`);
// Opened and migrated before serving, so a wrong DATABASE_URL stops the server here.
const database = await openDatabase({ url: config.databaseUrl, ca: config.databaseCaCert, dataDir: config.dataDir });
console.log(config.databaseUrl ? `[api] database: Postgres at ${new URL(config.databaseUrl).host}`
    : `[api] database: embedded Postgres (PGlite) in ${config.dataDir ? `${config.dataDir}/pglite` : "memory"}; set DATABASE_URL for a server`);
const ffmpeg = ffmpegRendererFromEnv(process.env);
console.log(ffmpeg ? `[api] renders: FFmpeg ${ffmpeg.version}${ffmpeg.renderer.captions ? "" : " (no libass: captions off)"}`
    : "[api] renders: off (install FFmpeg, or set FFMPEG_PATH)");
const textModels = textModelsFromEnv(process.env);
const models = modelDefinitionsFromEnv(process.env);
if (models.length) console.log(`[api] models from settings: ${models.map((model) => model.id).join(", ")}`);
const chat = chatProvidersFromEnv(process.env, textModels);
const services = createServices({
    config,
    database,
    adapters: adaptersFromEnv(process.env),
    routes: routesFromEnv(process.env, models),
    models,
    chat,
    textModels,
    moderator: moderatorFromEnv(process.env, chat, textModels["text-fast"]) ?? allowAllModerator,
    payments: paymentsFromEnv(process.env),
    packs: packsFromEnv(process.env),
    storeBilling: storeBillingFromEnv(process.env),
    blobs: s3 ? new S3BlobStore(s3) : undefined,
    renderer: ffmpeg?.renderer ?? null,
});
services.runner.start();

const server = serve({ fetch: createApp(services).fetch, port: config.port }, (info) => {
    const auth = config.auth.mode === "supabase" ? `Supabase Auth at ${config.auth.url}` : "development sign-in (Bearer dev_<id>)";
    console.log(`[api] listening on http://localhost:${info.port} (sign-in: ${auth}; data: ${config.dataDir ?? "in memory"})`);
});

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
        if (stopping) return;
        stopping = true;
        services.runner.stop();
        // Killed renders start over on the next server; wait for them to let go of their temp files.
        // Live job streams never end by themselves: drop open connections, then close the database cleanly
        // (the embedded one must be closed before `tsx watch` starts the next process on the same files).
        server.close();
        if ("closeAllConnections" in server) server.closeAllConnections();
        void Promise.all([services.runner.rendersDone(), services.push.idle()]).then(() => database.close()).finally(() => process.exit(0));
    });
}
