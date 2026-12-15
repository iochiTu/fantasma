#!/usr/bin/env node
// Counts lines with hard-coded CJK text (outside comments) in UI source, so untranslated strings can be
// tracked down to zero and new ones can't sneak in.
//   node scripts/i18n-report.mjs                  per-file report
//   node scripts/i18n-report.mjs --check          fail if any file has more than scripts/i18n-baseline.json allows
//   node scripts/i18n-report.mjs --write-baseline record the current counts as the new ceiling
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const baselinePath = join(root, "scripts/i18n-baseline.json");
const roots = ["apps/web/src", "apps/admin/src", "packages/workbench/src", "packages/plugin-sdk/src", "apps/mobile/app", "apps/mobile/src", "apps/api/src", "packages/shared/src", "packages/model-runtime/src", "packages/server/src", "apps/cli/src", "apps/cli/ui/src", ...pluginSources()];
/** Each optional plugin's sources (they ship their own message files under src/locales). */
function pluginSources() {
    const dir = join(root, "plugins");
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => `plugins/${entry.name}/src`);
}
const CJK = /[㐀-鿿豈-﫿]/;

function* files(dir) {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) { if (entry.name !== "node_modules") yield* files(path); }
        else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) yield path;
    }
}

/** Blanks out comments while keeping strings and line breaks, so line numbers stay put. */
function stripComments(source) {
    let out = "", i = 0, quote = null;
    while (i < source.length) {
        const c = source[i], next = source[i + 1];
        if (quote) {
            out += c;
            if (c === "\\") { out += next ?? ""; i += 2; continue; }
            if (c === quote) quote = null;
            i++;
        } else if (c === "/" && next === "/") {
            while (i < source.length && source[i] !== "\n") i++;
        } else if (c === "/" && next === "*") {
            const end = source.indexOf("*/", i + 2);
            const block = source.slice(i, end === -1 ? source.length : end + 2);
            out += block.replace(/[^\n]/g, "");
            i += block.length;
        } else {
            if (c === "\"" || c === "'" || c === "`") quote = c;
            out += c;
            i++;
        }
    }
    return out;
}

const counts = {};
for (const dir of roots) {
    for (const path of files(join(root, dir))) {
        const lines = stripComments(readFileSync(path, "utf8")).split("\n").filter((line) => CJK.test(line)).length;
        if (lines) counts[relative(root, path).replaceAll("\\", "/")] = lines;
    }
}
const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
const args = new Set(process.argv.slice(2));

if (args.has("--write-baseline")) {
    writeFileSync(baselinePath, JSON.stringify(Object.fromEntries(Object.entries(counts).sort()), null, 2) + "\n");
    console.log(`Baseline written: ${total} lines in ${Object.keys(counts).length} files.`);
} else if (args.has("--check")) {
    // Plugins ship their own catalogs (src/locales/<locale>.json); every locale needs the same keys as English.
    const keys = (value, prefix = "") => Object.entries(value).flatMap(([key, item]) => typeof item === "string" ? [prefix + key] : keys(item, `${prefix}${key}.`));
    const mismatched = [];
    for (const source of pluginSources()) {
        const dir = join(root, source, "locales");
        if (!existsSync(join(dir, "en.json"))) continue;
        const english = new Set(keys(JSON.parse(readFileSync(join(dir, "en.json"), "utf8"))));
        for (const file of readdirSync(dir).filter((name) => name.endsWith(".json") && name !== "en.json")) {
            const other = new Set(keys(JSON.parse(readFileSync(join(dir, file), "utf8"))));
            const missing = [...english].filter((key) => !other.has(key)), extra = [...other].filter((key) => !english.has(key));
            if (missing.length || extra.length) mismatched.push(`  ${source}/locales/${file}: missing ${missing.join(", ") || "none"}; extra ${extra.join(", ") || "none"}`);
        }
    }
    if (mismatched.length) {
        console.error("Plugin message catalogs differ from English:");
        for (const line of mismatched) console.error(line);
        process.exit(1);
    }
    const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")) : {};
    const worse = Object.entries(counts).filter(([file, n]) => n > (baseline[file] ?? 0));
    if (worse.length) {
        console.error("New hard-coded CJK text. Move it into packages/i18n/locales and use t():");
        for (const [file, n] of worse) console.error(`  ${file}: ${n} (allowed ${baseline[file] ?? 0})`);
        process.exit(1);
    }
    const baselineTotal = Object.values(baseline).reduce((sum, n) => sum + n, 0);
    console.log(`OK: ${total} lines left (baseline ${baselineTotal}). Run --write-baseline after translating to lower the ceiling.`);
} else {
    for (const [file, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(5), file);
    console.log(`${total} lines with hard-coded CJK text in ${Object.keys(counts).length} files.`);
}
