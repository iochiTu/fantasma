// Bundles the API and the workspace packages it uses (TypeScript sources) into dist/index.js, so the
// production image needs Node and that one file (plus dist/render-bench.js, scripts/render-bench.ts bundled the same way).
// Run with `pnpm --filter @fantasmai/api build`.
import { execFileSync } from "node:child_process";
import { cpSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const bundle = (source, output) => build({
    entryPoints: [fileURLToPath(new URL(source, import.meta.url))],
    outfile: fileURLToPath(new URL(output, import.meta.url)),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    sourcemap: true,
    legalComments: "linked",
    // PGlite is only loaded without DATABASE_URL, which production refuses; pg-native is optional in pg.
    external: ["@electric-sql/pglite", "pg-native"],
    // Some bundled CommonJS packages call require() for Node built-ins. The import gets a name no bundled module uses:
    // the banner is pasted in as is, and a package importing createRequire itself (Sentry does) would clash with it.
    banner: { js: "import { createRequire as __bannerCreateRequire } from 'node:module'; const require = __bannerCreateRequire(import.meta.url);" },
    logLevel: "info",
});

await bundle("../src/index.ts", "../dist/index.js");
// The page assistants show in the chat (src/video-card.ts) is read from beside the bundle.
cpSync(fileURLToPath(new URL("../src/video-card", import.meta.url)), fileURLToPath(new URL("../dist/video-card", import.meta.url)), { recursive: true });
// The render benchmark rides along, so it can measure the image on the machine it runs on: node dist/render-bench.js
await bundle("../scripts/render-bench.ts", "../dist/render-bench.js");

// esbuild doesn't check that the bundle parses as a module (a banner pasted in as is can clash with a bundled import),
// so Node does, here and in CI, rather than the server failing to start after a deploy.
for (const output of ["../dist/index.js", "../dist/render-bench.js"]) {
    execFileSync(process.execPath, ["--check", fileURLToPath(new URL(output, import.meta.url))], { stdio: "inherit" });
}
