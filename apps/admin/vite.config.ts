import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** The admin portal: a plain single-page app that talks to the API's /v1/admin routes. */
export default defineConfig({
    plugins: [react()],
    server: { port: 3200, strictPort: true },
    build: { sourcemap: true },
});
