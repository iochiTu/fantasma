/**
 * Puts the page's script into the HTML, so a host ships one self-contained file:
 * the phone's assets/render-host.html, which a WebView opens from disk, and the local agent's render page. The render worker is already inside the script (`?worker&inline`).
 */
export function inlineScript() {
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
