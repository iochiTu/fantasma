import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { THIS_COMPUTER_ADDRESS } from "@fantasmai/contracts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const headers = read("../../../deploy/fly/web-security-headers.conf");
const policy = /Content-Security-Policy "([^"]+)"/.exec(headers)?.[1] ?? "";
const directive = (name: string) => policy.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name} `)) ?? "";

test("every inline script in index.html is allowed by its hash, and nothing else inline is", () => {
    const inline = [...read("../index.html").matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
    assert.ok(inline.length > 0);
    const scriptSrc = directive("script-src");
    for (const body of inline) {
        const hash = createHash("sha256").update(body).digest("base64");
        assert.ok(scriptSrc.includes(`'sha256-${hash}'`), `index.html changed an inline script: put 'sha256-${hash}' in deploy/fly/web-security-headers.conf`);
    }
    assert.ok(!scriptSrc.includes("'unsafe-inline'") && !scriptSrc.includes("'unsafe-eval'"));
});

test("scripts load only from the app's own origin: no third-party host, which could serve an attacker's code", () => {
    const sources = directive("script-src").split(/\s+/).slice(1);
    assert.deepEqual(sources.filter((source) => source !== "'self'" && !/^'sha256-[A-Za-z0-9+/]+=*'$/.test(source)), []);
});

test("of plain http addresses, only the local app on the visitor's own computer may be asked", () => {
    assert.deepEqual(directive("connect-src").split(/\s+/).filter((source) => source.startsWith("http:")), [THIS_COMPUTER_ADDRESS]);
});

test("the app can't be framed and plugins and base tags can't be injected", () => {
    assert.equal(directive("frame-ancestors"), "frame-ancestors 'none'");
    assert.equal(directive("object-src"), "object-src 'none'");
    assert.equal(directive("base-uri"), "base-uri 'self'");
    assert.match(headers, /X-Frame-Options "DENY"/);
});

test("the speech page's headers are the same in nginx as in development, and only it may run WebAssembly", async () => {
    const { SPEECH_HEADERS } = await import("../../../packages/transcribe/build.mjs");
    const nginx = read("../../../deploy/fly/web-nginx.conf");
    const location = /location \/speech\/ \{([\s\S]*?)\n {4}\}/.exec(nginx)?.[1] ?? "";
    for (const [name, value] of Object.entries(SPEECH_HEADERS)) assert.ok(location.includes(`add_header ${name} "${value}"`), name);
    assert.ok(!policy.includes("wasm-unsafe-eval"));
    assert.ok(!/unsafe-inline|'unsafe-eval'/.test(location));
});
