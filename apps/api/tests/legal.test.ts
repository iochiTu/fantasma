import { test } from "node:test";
import assert from "node:assert/strict";
import { LEGAL_DETAILS, LEGAL_SECTIONS, legalBlocks } from "@fantasmai/contracts";
import { setup } from "./helpers.ts";

test("the privacy policy and terms are public pages in the request's language", async () => {
    const s = await setup();
    const privacy = await s.app.request("/legal/privacy");
    assert.equal(privacy.status, 200);
    assert.match(privacy.headers.get("Content-Type") ?? "", /text\/html/);
    const html = await privacy.text();
    assert.match(html, /<html lang="en"/);
    assert.match(html, /<h1>Privacy Policy<\/h1>/);
    // Every section is there, interpolated, with the contact address as a link and lists as lists.
    for (const key of LEGAL_SECTIONS.privacy) assert.match(html, new RegExp(`<section id="${key}">`));
    // YouTube asks for these as links.
    for (const url of ["https://www.youtube.com/t/terms", "https://policies.google.com/privacy", "https://security.google.com/settings/security/permissions"]) assert.ok(html.includes(`(<a href="${url}" rel="noopener noreferrer">${url}</a>)`), url);
    assert.doesNotMatch(html, /\{\{/);
    assert.match(html, new RegExp(`href="mailto:${LEGAL_DETAILS.email}"`));
    assert.match(html, /<ul><li>Account: /);
    assert.match(html, /href="\.\/terms\?locale=en">Terms of Use</);

    const zh = await (await s.app.request("/legal/terms", { headers: { "Accept-Language": "zh-CN,zh;q=0.9" } })).text();
    assert.match(zh, /<html lang="zh-CN"/);
    assert.match(zh, /<h1>使用条款<\/h1>/);
    const es = await (await s.app.request("/legal/terms?locale=es")).text();
    assert.match(es, /<h1>Términos de uso<\/h1>/);

    assert.equal((await s.app.request("/legal/cookies")).status, 404);
});

test("legal text splits into paragraphs and lists", () => {
    assert.deepEqual(legalBlocks("Intro line\ncontinues.\n• one\n• two\n\nLast."), [
        { kind: "paragraph", text: "Intro line continues." },
        { kind: "list", items: ["one", "two"] },
        { kind: "paragraph", text: "Last." },
    ]);
});
