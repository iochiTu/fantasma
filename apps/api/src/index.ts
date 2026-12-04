import { serve } from "@hono/node-server";
import { createApp } from "./app";

const port = Number(process.env.PORT ?? 8787);
const corsOrigins = process.env.CORS_ORIGINS?.split(",").map((origin) => origin.trim()).filter(Boolean);

serve({ fetch: createApp({ corsOrigins }).fetch, port }, (info) => {
    console.log(`[api] listening on http://localhost:${info.port}`);
});
