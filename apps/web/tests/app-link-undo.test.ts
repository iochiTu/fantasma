import assert from "node:assert/strict";
import { test } from "node:test";
import { undone } from "../src/cloud/app-link/undo";

const list = (...ids: string[]) => ids.map((id) => ({ id, text: id }));

test("what the assistant changed goes back, and what the user changed since stays", () => {
    const before = { title: "Old", style: { voice: "a", music: "x" }, shots: list("1", "2", "3") }, after = { title: "New", style: { voice: "b", music: "x" }, shots: [{ id: "1", text: "agent" }, ...list("2", "4", "3")] };
    assert.deepEqual(undone(before, after, after), before);
    const now = { ...after, title: "Mine", style: { voice: "b", music: "y" }, shots: [{ id: "1", text: "agent" }, { id: "2", text: "mine" }, ...list("4", "3", "5")] };
    assert.deepEqual(undone(before, after, now), { title: "Mine", style: { voice: "a", music: "y" }, shots: [{ id: "1", text: "1" }, { id: "2", text: "mine" }, ...list("3", "5")] });
});

test("things taken out come back in their place, an order changed goes back, and the user's own order stays", () => {
    assert.deepEqual(undone(list("1", "2", "3"), list("1", "3"), list("1", "3", "9")), list("1", "2", "3", "9"));
    assert.deepEqual(undone(list("1", "2"), list("2"), []), list("1"), "one the user deleted since stays deleted");
    assert.deepEqual(undone(list("1", "2", "3"), list("3", "2", "1"), list("3", "2", "1", "4")), list("1", "2", "3", "4"));
    assert.deepEqual(undone(list("1", "2", "3"), list("3", "2", "1"), list("2", "3", "1")), list("2", "3", "1"));
});

test("something new that the user wrote in stays when they are asked for", () => {
    const now = [{ id: "1", text: "mine" }, ...list("2")];
    assert.deepEqual(undone([], list("1", "2"), now, (item, was) => item.text !== was.text), [{ id: "1", text: "mine" }]);
    assert.deepEqual(undone({ a: 1 } as object, { a: 1, b: 2 }, { a: 1, b: 2, c: 3 }), { a: 1, c: 3 });
});
