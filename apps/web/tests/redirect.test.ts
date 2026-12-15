import { test } from "node:test";
import assert from "node:assert/strict";
import { isSafeRedirect } from "../src/cloud/redirect.ts";

test("the OAuth consent screen goes back to web and app addresses, never to one that runs script on its page", () => {
    for (const url of ["https://claude.ai/api/mcp/auth_callback?code=1", "http://localhost:6274/oauth/callback", "cursor://anysphere.cursor-mcp/oauth/callback", "com.example.app:/cb"]) {
        assert.equal(isSafeRedirect(url), true, url);
    }
    for (const url of [
        "javascript:alert(document.domain)", "JavaScript:alert(1)", " \tjavascript:alert(1)", "java\nscript:alert(1)", "\u0001javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)", "file:///etc/passwd", "blob:https://example.com/1", "about:blank", "not a url", "",
    ]) {
        assert.equal(isSafeRedirect(url), false, JSON.stringify(url));
    }
});
