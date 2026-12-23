import { fileURLToPath } from "node:url";
import { inlineScript } from "../../../packages/story-render/inline-page.mjs";

/** Builds the render page into one HTML file, which build.mjs puts inside the local agent. */
export default {
    root: fileURLToPath(new URL(".", import.meta.url)),
    configFile: false,
    logLevel: "warn",
    base: "./",
    plugins: [inlineScript()],
    worker: { format: "es" },
    build: {
        outDir: fileURLToPath(new URL("../dist/host", import.meta.url)),
        emptyOutDir: true,
        target: "es2022",
        assetsInlineLimit: 100_000_000,
        modulePreload: false,
        cssCodeSplit: false,
        rollupOptions: {
            input: fileURLToPath(new URL("./host.html", import.meta.url)),
            output: { inlineDynamicImports: true },
        },
    },
};
