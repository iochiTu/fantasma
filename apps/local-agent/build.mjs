// Builds the local agent into one file that needs only Node.js: dist/fantasmai-local.mjs, with the render page inside it.
// Run with `pnpm --filter @fantasmai/local-agent build`; the web app's build runs it too and serves the file.
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { SPEECH_HEADERS, buildSpeechPage, speechFileType } from "../../packages/transcribe/build.mjs";
import { build as buildScript } from "esbuild";
import { build as buildPage } from "vite";
import pageConfig from "./host/vite.config.mjs";

/**
 * `contactUrl`: a public page about this app, sent with its name to the sites it downloads from. Wikimedia, where the free
 * videos come from, answers 200 requests a minute from an app that names one and 10 from others. Left out: none is sent.
 * `webUrl`: the web app `open_app` opens.
 */
export async function buildLocalAgent({ contactUrl = process.env.VITE_AGENT_CONTACT_URL, webUrl = process.env.VITE_WEB_URL } = {}) {
    await buildPage(pageConfig);
    // The speech page goes in as text, but for its two runtimes, 14 and 9 MB (src/speech.ts downloads each when it is first needed).
    const { files, downloads } = await buildSpeechPage();
    await writeFile(fileURLToPath(new URL("./dist/host/speech.json", import.meta.url)), JSON.stringify({
        headers: SPEECH_HEADERS, downloads,
        files: Object.fromEntries(Object.entries(files).filter(([name]) => !name.endsWith(".wasm")).map(([name, body]) => [name, { type: speechFileType(name), body: body.toString("utf8") }])),
    }));
    const outfile = fileURLToPath(new URL("./dist/fantasmai-local.mjs", import.meta.url));
    await buildScript({
        entryPoints: [fileURLToPath(new URL("./src/index.ts", import.meta.url))],
        outfile,
        bundle: true,
        platform: "node",
        format: "esm",
        target: "node22",
        loader: { ".html": "text" },
        legalComments: "inline",
        define: { __CONTACT_URL__: JSON.stringify(contactUrl ?? ""), __WEB_URL__: JSON.stringify(webUrl ?? "") },
        // Some bundled CommonJS packages call require() for Node built-ins.
        banner: { js: "import { createRequire as __bannerCreateRequire } from 'node:module'; const require = __bannerCreateRequire(import.meta.url);" },
        logLevel: "warning",
    });
    execFileSync(process.execPath, ["--check", outfile], { stdio: "inherit" });
    return outfile;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(await buildLocalAgent());
