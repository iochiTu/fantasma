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

/** The page's headers: it alone may run WebAssembly and use several cores (Document-Isolation-Policy: Chrome and Edge). */
export const SPEECH_HEADERS = {
    "Content-Security-Policy": "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' https: blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
    "Document-Isolation-Policy": "isolate-and-require-corp",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
};

const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", wasm: "application/wasm" };
export const speechFileType = (name) => TYPES[name.split(".").at(-1)];

/** Every file of the page by name. `runtimeWasm` says where the largest one (14 MB) can be downloaded instead. */
export async function buildSpeechPage() {
    const page = (name) => fileURLToPath(new URL(`./page/${name}`, import.meta.url));
    const result = await build({
        entryPoints: [page("main.ts"), page("worker.ts")],
        // Aliases are looked up from here, wherever the build is started.
        absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
        outdir: "speech", write: false, bundle: true, format: "esm", target: "es2022", platform: "browser", minify: true, legalComments: "inline", logLevel: "warning",
        // Only the processor's version of the runtime: smaller, and faster here than built-in graphics.
        alias: { "onnxruntime-web/webgpu": "onnxruntime-web/wasm" },
        conditions: ["onnxruntime-web-use-extern-wasm"],
    });
    const files = Object.fromEntries(result.outputFiles.map((file) => [file.path.split(/[\\/]/).at(-1), Buffer.from(file.contents)]));
    files["index.html"] = await readFile(page("index.html"));
    files["ort-wasm.js"] = await readFile(join(runtime, "ort-wasm-simd-threaded.mjs"));
    files["ort-wasm.wasm"] = await readFile(join(runtime, "ort-wasm-simd-threaded.wasm"));
    const wasm = files["ort-wasm.wasm"];
    return {
        files,
        runtimeWasm: { url: `https://cdn.jsdelivr.net/npm/onnxruntime-web@${version}/dist/ort-wasm-simd-threaded.wasm`, bytes: wasm.length, sha256: createHash("sha256").update(wasm).digest("hex") },
    };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const { files, runtimeWasm } = await buildSpeechPage();
    for (const [name, body] of Object.entries(files)) console.log(String(body.length).padStart(10), name);
    console.log(runtimeWasm);
}
