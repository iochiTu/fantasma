// Bundles the API and the workspace packages it uses (TypeScript sources) into dist/index.js, so the
// production image needs Node and that one file (plus dist/render-bench.js, scripts/render-bench.ts bundled the same way).
// Run with `pnpm --filter @fantasmai/api build`.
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
    // Some bundled CommonJS packages call require() for Node built-ins.
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    logLevel: "info",
});

await bundle("../src/index.ts", "../dist/index.js");
// The render benchmark rides along, so it can measure the image on the machine it runs on: node dist/render-bench.js
await bundle("../scripts/render-bench.ts", "../dist/render-bench.js");
