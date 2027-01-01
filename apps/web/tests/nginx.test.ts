import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const at = (path: string) => new URL(path, import.meta.url);

test("a page that shares its address with a folder of the build is still the app when it is opened directly or reloaded", () => {
    const nginx = readFileSync(at("../../../deploy/fly/web-nginx.conf"), "utf8");
    const pages = new Set([...readFileSync(at("../src/router.tsx"), "utf8").matchAll(/path: "\/([^/":]+)/g)].map((match) => match[1]));
    assert.ok(pages.has("assets") && pages.has("projects"));
    // Vite's own folder, the speech page's, and everything copied as it is.
    const folders = ["assets", "speech", ...readdirSync(at("../../../packages/workbench/public"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name)];
    for (const name of folders.filter((folder) => pages.has(folder)))
        assert.ok(nginx.includes(`location ~ ^/${name}/?$ {\n        rewrite ^ /index.html last;`), `/${name} is a page and a folder: give it a location in deploy/fly/web-nginx.conf`);
});
