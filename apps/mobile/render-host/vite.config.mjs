import { fileURLToPath } from "node:url";
import { inlineScript } from "../../../packages/story-render/inline-page.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));

export default {
    root: here,
    logLevel: "warn",
    base: "./",
    plugins: [inlineScript()],
    worker: { format: "es" },
    build: {
        outDir: fileURLToPath(new URL("../assets", import.meta.url)),
        emptyOutDir: false,
        target: "es2022",
        assetsInlineLimit: 100_000_000,
        modulePreload: false,
        cssCodeSplit: false,
        rollupOptions: {
            input: fileURLToPath(new URL("./render-host.html", import.meta.url)),
            output: { inlineDynamicImports: true },
        },
    },
};
