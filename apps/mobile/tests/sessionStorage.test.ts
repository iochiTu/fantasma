import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkedSecureStorage, type KeyValueStore } from "../src/sessionStorage.ts";

function memory(limit = Infinity): KeyValueStore & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return {
        data,
        async getItem(key) { return data.get(key) ?? null; },
        async setItem(key, value) {
            assert.match(key, /^[A-Za-z0-9._-]+$/, "secure-store keys allow only letters, digits, . - _");
            assert.ok(value.length <= limit, `value of ${value.length} chars is over the limit`);
            data.set(key, value);
        },
        async removeItem(key) { data.delete(key); },
    };
}

const session = JSON.stringify({ access_token: "a".repeat(1500), refresh_token: "r".repeat(40), user: { id: "u", email: "x@example.com", meta: "m".repeat(2500) } });

test("a long session is kept in pieces small enough for the secure store, and read back whole", async () => {
    const secure = memory(2048);
    const storage = chunkedSecureStorage(secure);
    await storage.setItem("sb-project-auth-token", session);
    assert.ok(secure.data.size > 2);
    assert.equal(await storage.getItem("sb-project-auth-token"), session);
});

test("a shorter session replaces a longer one without leaving pieces behind, and sign-out removes it all", async () => {
    const secure = memory(2048);
    const storage = chunkedSecureStorage(secure);
    await storage.setItem("sb-project-auth-token", session);
    await storage.setItem("sb-project-auth-token", "short");
    assert.equal(await storage.getItem("sb-project-auth-token"), "short");
    assert.deepEqual([...secure.data.keys()].sort(), ["sb-project-auth-token.0", "sb-project-auth-token.chunks"]);
    await storage.removeItem("sb-project-auth-token");
    assert.equal(secure.data.size, 0);
    assert.equal(await storage.getItem("sb-project-auth-token"), null);
});

test("a session an older version left in AsyncStorage moves into the secure store", async () => {
    const secure = memory(2048), legacy = memory();
    legacy.data.set("sb-project-auth-token", session);
    const storage = chunkedSecureStorage(secure, legacy);
    assert.equal(await storage.getItem("sb-project-auth-token"), session);
    assert.equal(legacy.data.size, 0);
    assert.equal(await chunkedSecureStorage(secure).getItem("sb-project-auth-token"), session);
});

test("keys with characters the secure store refuses still work", async () => {
    const storage = chunkedSecureStorage(memory(2048));
    await storage.setItem("sb:local/auth token", "v");
    assert.equal(await storage.getItem("sb:local/auth token"), "v");
});

test("operations on one key run one after another", async () => {
    const storage = chunkedSecureStorage(memory(2048));
    await Promise.all([storage.setItem("k", session), storage.removeItem("k"), storage.setItem("k", "last")]);
    assert.equal(await storage.getItem("k"), "last");
});
