import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));

/**
 * Puts the page's script into the HTML, so the app ships one self-contained file (assets/render-host.html) that a
 * WebView opens from disk. The render worker is already inside the script (`?worker&inline`).
 */
function inlineScript() {
    return {
        name: "fantasmai-inline-script",
        enforce: "post",
        generateBundle(_options, bundle) {
            const page = Object.values(bundle).find((item) => item.type === "asset" && item.fileName.endsWith(".html"));
            if (!page) throw new Error("render-host: no HTML page in the build");
            let html = String(page.source);
            for (const [fileName, chunk] of Object.entries(bundle)) {
                if (chunk.type !== "chunk") continue;
                const tag = new RegExp(`<script type="module" crossorigin src="[^"]*${fileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"></script>`);
                if (!tag.test(html)) throw new Error(`render-host: no script tag for ${fileName}`);
                const code = chunk.code.replace(/<\/script/gi, "<\\/script");
                html = html.replace(tag, () => `<script type="module">${code}</script>`);
                delete bundle[fileName];
            }
            page.source = html;
        },
    };
}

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
