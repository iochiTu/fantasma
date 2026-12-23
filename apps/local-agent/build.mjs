// Builds the local agent into one file that needs only Node.js: dist/fantasmai-local.mjs, with the render page inside it.
// Run with `pnpm --filter @fantasmai/local-agent build`; the web app's build runs it too and serves the file.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build as buildScript } from "esbuild";
import { build as buildPage } from "vite";
import pageConfig from "./host/vite.config.mjs";

export async function buildLocalAgent() {
    await buildPage(pageConfig);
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
        // Some bundled CommonJS packages call require() for Node built-ins.
        banner: { js: "import { createRequire as __bannerCreateRequire } from 'node:module'; const require = __bannerCreateRequire(import.meta.url);" },
        logLevel: "warning",
    });
    execFileSync(process.execPath, ["--check", outfile], { stdio: "inherit" });
    return outfile;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(await buildLocalAgent());
