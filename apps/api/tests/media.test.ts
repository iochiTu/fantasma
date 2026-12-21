import { test } from "node:test";
import assert from "node:assert/strict";
import { readUpTo } from "../src/media.ts";

test("a download that doesn't say how long it is stops once it is too long", async () => {
    let sent = 0, canceled = false;
    const endless = () => new Response(new ReadableStream<Uint8Array>({
        pull(controller) { sent++; controller.enqueue(new Uint8Array(10).fill(sent)); },
        cancel() { canceled = true; },
    }));
    assert.equal(await readUpTo(endless(), 35), undefined);
    assert.ok(canceled && sent <= 6, `stopped after ${sent} pieces`);
    assert.deepEqual(await readUpTo(new Response("hello"), 5), new Uint8Array(Buffer.from("hello")));
    assert.deepEqual(await readUpTo(new Response(null), 5), new Uint8Array());
});
