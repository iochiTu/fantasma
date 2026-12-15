// Bundles the API and the workspace packages it uses (TypeScript sources) into dist/index.js, so the
// production image needs Node and that one file. Run with `pnpm --filter @fantasmai/api build`.
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

await build({
    entryPoints: [fileURLToPath(new URL("../src/index.ts", import.meta.url))],
    outfile: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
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
