import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/** Fly uploads the repository as the build context and the Dockerfiles `COPY . .`, so .dockerignore is what keeps local files home. */
const ignored = readFileSync(new URL("../../../.dockerignore", import.meta.url), "utf8").split("\n").map((line) => line.trim());

test("image builds leave local settings, keys and data out, in every folder", () => {
    for (const pattern of ["**/.env*", "**/.data", "**/supabase/signing_keys.json", "**/supabase/.temp", "**/supabase/.branches", ".claude", ".git", "**/node_modules"]) {
        assert.ok(ignored.includes(pattern), `.dockerignore should list ${pattern}`);
    }
    assert.deepEqual(ignored.filter((line) => line.startsWith("!")), ["!.env.example", "!**/.env.example"], "only the examples come back in");
});
