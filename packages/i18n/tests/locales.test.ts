import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_LOCALE, NAMESPACES, SUPPORTED_LOCALES, resources } from "../src/resources.ts";

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

function flatten(value: unknown, prefix = "", out = new Map<string, string>()): Map<string, string> {
    if (typeof value === "string") out.set(prefix, value);
    else if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
    else throw new Error(`Non-string value at ${prefix}`);
    return out;
}

const baseKey = (key: string) => key.replace(PLURAL_SUFFIX, "");
const placeholders = (text: string) => [...text.matchAll(/\{\{\s*([\w.]+)[^}]*\}\}/g)].map((match) => match[1]).sort();
const tags = (text: string) => [...text.matchAll(/<\/?(\w+)>/g)].map((match) => match[0]).sort();

for (const ns of NAMESPACES) {
    const source = flatten(resources[DEFAULT_LOCALE][ns]);
    const sourceBases = new Map<string, string>();
    for (const [key, text] of source) sourceBases.set(baseKey(key), text);

    for (const locale of SUPPORTED_LOCALES) {
        test(`${locale}/${ns} matches the English keys, placeholders and markup`, () => {
            const target = flatten(resources[locale][ns]);
            const targetBases = new Map<string, string>();
            for (const [key, text] of target) {
                assert.notEqual(text.trim(), "", `${locale}/${ns}: "${key}" is empty`);
                targetBases.set(baseKey(key), text);
            }
            const missing = [...sourceBases.keys()].filter((key) => !targetBases.has(key));
            const extra = [...targetBases.keys()].filter((key) => !sourceBases.has(key));
            assert.deepEqual(missing, [], `${locale}/${ns} is missing keys`);
            assert.deepEqual(extra, [], `${locale}/${ns} has keys that English doesn't`);

            for (const [key, text] of target) {
                const base = baseKey(key);
                const sourceText = source.get(key) ?? source.get(`${base}_other`) ?? sourceBases.get(base)!;
                // A singular may spell out the count. Plural totals must still include it.
                const comparable = (names: string[]) => key.endsWith("_one") ? names.filter((name) => name !== "count") : names;
                assert.deepEqual(comparable(placeholders(text)), comparable(placeholders(sourceText)), `${locale}/${ns}: "${key}" placeholders differ from English`);
                assert.deepEqual(tags(text), tags(sourceText), `${locale}/${ns}: "${key}" markup differs from English`);
            }
            // Every plural key needs an "_other" form, the one form every language has.
            for (const key of target.keys()) {
                if (PLURAL_SUFFIX.test(key)) assert.ok(target.has(`${baseKey(key)}_other`), `${locale}/${ns}: "${baseKey(key)}" has no _other form`);
            }
        });
    }
}
