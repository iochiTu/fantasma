// Builds the speech page (page/) into plain files, for the web app (served at /speech/) and the local agent.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const runtime = dirname(require.resolve("onnxruntime-web/wasm"));
const { version } = JSON.parse(await readFile(join(runtime, "../package.json"), "utf8"));
const vision = dirname(require.resolve("@mediapipe/tasks-vision"));
const audio = dirname(require.resolve("@mediapipe/tasks-audio"));
const { version: audioVersion } = JSON.parse(await readFile(join(audio, "package.json"), "utf8"));
const { version: visionVersion } = JSON.parse(await readFile(join(vision, "package.json"), "utf8"));

/** The page's headers: it alone may run WebAssembly and use several cores (Document-Isolation-Policy: Chrome and Edge). */
export const SPEECH_HEADERS = {
    "Content-Security-Policy": "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' https: blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
    "Document-Isolation-Policy": "isolate-and-require-corp",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
};

const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", wasm: "application/wasm" };
export const speechFileType = (name) => TYPES[name.split(".").at(-1)];

const download = (url, body) => ({ url, bytes: body.length, sha256: createHash("sha256").update(body).digest("hex") });

/** Every file of the page by name. `downloads` says where the largest ones (14, 9.5 and 6.4 MB) can be had instead. */
export async function buildSpeechPage() {
    const page = (name) => fileURLToPath(new URL(`./page/${name}`, import.meta.url));
    const options = {
        // Aliases are looked up from here, wherever the build is started.
        absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
        outdir: "speech", write: false, bundle: true, target: "es2022", platform: "browser", minify: true, legalComments: "inline", logLevel: "warning",
    };
    const results = await Promise.all([build({
        ...options, entryPoints: [page("main.ts"), page("worker.ts")], format: "esm",
        // Only the processor's version of the runtime: smaller, and faster here than built-in graphics.
        alias: { "onnxruntime-web/webgpu": "onnxruntime-web/wasm" },
        conditions: ["onnxruntime-web-use-extern-wasm"],
        // MediaPipe loads its runtime with importScripts, which only a plain script has.
    }), build({ ...options, entryPoints: [page("faces.ts"), page("sounds.ts")], format: "iife" })]);
    const files = Object.fromEntries(results.flatMap(({ outputFiles }) => outputFiles).map((file) => [file.path.split(/[\\/]/).at(-1), Buffer.from(file.contents)]));
    files["index.html"] = await readFile(page("index.html"));
    files["ort-wasm.js"] = await readFile(join(runtime, "ort-wasm-simd-threaded.mjs"));
    files["ort-wasm.wasm"] = await readFile(join(runtime, "ort-wasm-simd-threaded.wasm"));
    files["vision.js"] = await readFile(join(vision, "wasm/vision_wasm_internal.js"));
    files["vision.wasm"] = await readFile(join(vision, "wasm/vision_wasm_internal.wasm"));
    files["audio.js"] = await readFile(join(audio, "wasm/audio_wasm_internal.js"));
    files["audio.wasm"] = await readFile(join(audio, "wasm/audio_wasm_internal.wasm"));
    return {
        files,
        downloads: {
            "ort-wasm.wasm": download(`https://cdn.jsdelivr.net/npm/onnxruntime-web@${version}/dist/ort-wasm-simd-threaded.wasm`, files["ort-wasm.wasm"]),
            "vision.wasm": download(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${visionVersion}/wasm/vision_wasm_internal.wasm`, files["vision.wasm"]),
            "audio.wasm": download(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-audio@${audioVersion}/wasm/audio_wasm_internal.wasm`, files["audio.wasm"]),
        },
    };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const { files, downloads } = await buildSpeechPage();
    for (const [name, body] of Object.entries(files)) console.log(String(body.length).padStart(10), name);
    console.log(downloads);
}
