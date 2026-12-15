import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { workbenchViteConfig } from "../../packages/workbench/vite";

const rootUrl = new URL("./", import.meta.url);

/** Cloud builds never show upstream's BYOK sponsor picker, so strip its ~3 MB of static images from dist/. */
function omitSponsorsInCloudBuild(): Plugin {
    let outDir = resolve(fileURLToPath(rootUrl), "dist");
    return {
        name: "omit-sponsors-in-cloud-build",
        apply: "build",
        configResolved(config) {
            outDir = resolve(config.root, config.build.outDir);
        },
        async closeBundle() {
            if (!process.env.VITE_SUPABASE_URL) return;
            await rm(resolve(outDir, "sponsors"), { recursive: true, force: true });
        },
    };
}

const baseConfig = workbenchViteConfig(rootUrl);

export default {
    ...baseConfig,
    plugins: [...(baseConfig.plugins ?? []), omitSponsorsInCloudBuild()],
};
