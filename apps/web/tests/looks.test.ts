import assert from "node:assert/strict";
import { test } from "node:test";
import { changedLook, draftOf } from "../src/cloud/looks/draft";

test("only what changed in a look is sent, and what was emptied is taken away", () => {
    const before = draftOf({ name: "Bakery", usual: false, brand: { handle: "@bakery", colors: { accent: "#22C55E" }, voice: "deep-man", closing: { title: "Open from 7", line: "bakery.example" } } });
    assert.deepEqual(changedLook(before, before), {});
    assert.deepEqual(changedLook(before, { ...before, handle: " ", accentColor: "#112233", usual: true }), { usual: true, handle: null, accentColor: "#112233" });
    assert.deepEqual(changedLook(before, { ...before, closingText: "" }), { closingText: null, closingLine: null });
    assert.deepEqual(changedLook(before, { ...before, name: "  " }), {}, "a look keeps a name");
    assert.deepEqual(changedLook(draftOf(), { ...draftOf(), name: "Bikes", handle: "@bikes" }), { name: "Bikes", handle: "@bikes" });
});
