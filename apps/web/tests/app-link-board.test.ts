import { test } from "node:test";
import assert from "node:assert/strict";
import { canvasEditSchema, type CanvasEdit } from "@fantasmai/contracts";
import { applyOps } from "@infinite-canvas/shared/canvas/ops/apply";
import type { CanvasGraph, CanvasNodeData } from "@infinite-canvas/shared/canvas/schema/canvas";
import { boardEdits, boardProblems, readBoard, toRun, textHeight, undoneGraph, viewOf, waitsFor, type EditTools } from "../src/cloud/app-link/board.ts";
import { CommandProblem } from "../src/cloud/app-link/problem.ts";

const empty: CanvasGraph = { nodes: [], connections: [] };
function tools(): EditTools {
    let made = 0;
    return {
        newId: () => `n${++made}`, groupTitle: "Group", model: (_kind, id) => (id === "good" ? `group::${id}` : undefined), shapeOf: (shape) => (shape === "9:16" || shape === "2:3" ? { shape: "9:16", width: 135, height: 240 } : null),
        files: new Map([["a_1", { type: "image", title: "Fox", width: 300, height: 200, metadata: { storageKey: "image:1", status: "success" } }]]),
    };
}
const edit = (start: CanvasGraph, edits: Partial<CanvasEdit>[], with_ = tools()) => boardEdits(start, edits.map((item) => canvasEditSchema.parse(item)), with_);
const overlaps = (nodes: readonly CanvasNodeData[]) => nodes.some((a, i) => nodes.some((b, j) => i < j && a.type !== "group" && b.type !== "group"
    && a.position.x < b.position.x + b.width && b.position.x < a.position.x + a.width && a.position.y < b.position.y + b.height && b.position.y < a.position.y + a.height));
const problem = (issue: string, field: string) => (error: unknown) => error instanceof CommandProblem && error.issue === issue && error.field === field;

const board = () => edit(empty, [
    { do: "add_text", id: "title", text: "# Tea house" }, { do: "add_file", id: "fox", file: "a_1" },
    { do: "add_generator", id: "one", kind: "image", prompt: "The fox pours tea", shape: "2:3", references: ["fox"] },
    { do: "add_generator", id: "two", kind: "image", prompt: "The same, at night", references: ["one"] }, { do: "add_text", id: "note", text: "Warm lamps" },
    { do: "arrange", ids: ["one", "two", "note"], as: "row" }, { do: "group", id: "set", ids: ["one", "two"], name: "Fox" },
]);

test("edits become operations that give the same canvas, with the assistant's own names and nothing covered", () => {
    const { graph, ops, ids } = board();
    assert.deepEqual(applyOps(empty, ops), graph);
    assert.ok(!overlaps(graph.nodes));
    assert.equal(graph.nodes.find(({ id }) => id === ids.one)!.metadata!.groupId, ids.set);
    assert.equal(graph.connections.length, 2);
    const items = readBoard(graph, { creditsOf: () => 8, modelId: (model) => model });
    const one = items.find(({ id }) => id === ids.one)!;
    assert.deepEqual([one.state, one.credits, one.uses, one.shape], ["not_made", 8, [ids.fox], "9:16"]);
    assert.equal(items.find(({ id }) => id === ids.fox)!.state, "file");
    const more = edit(graph, [{ do: "add_text", text: "Beside the rest" }], { ...tools(), newId: () => "later" });
    assert.ok(!overlaps(more.graph.nodes));
});

test("what can't be done is refused, naming the edit", () => {
    assert.throws(() => edit(empty, [{ do: "add_file", file: "a_2" }]), problem("no_such_file", "edits.0.file"));
    assert.throws(() => edit(empty, [{ do: "add_text", id: "a", text: "x" }, { do: "add_text", id: "a", text: "y" }]), problem("name_taken", "edits.1.id"));
    assert.throws(() => edit(empty, [{ do: "add_generator", kind: "image", prompt: "x", modelId: "bad" }]), problem("no_such_model", "edits.0.modelId"));
    assert.throws(() => edit(empty, [{ do: "add_text", id: "a", text: "x" }, { do: "add_text", id: "b", text: "y" }, { do: "connect", from: "a", to: "b" }]), problem("cant_connect", "edits.2.to"));
    assert.throws(() => edit(empty, [{ do: "remove", ids: ["gone"] }]), problem("no_such_item", "edits.0.ids"));
});

test("an edit's answer names texts that are cut off and items it covered, not what the user did", () => {
    const { graph } = board();
    assert.deepEqual(boardProblems(empty, graph), []);
    const bad = edit(graph, [{ do: "add_text", id: "low", text: "A long title for the board", fontSize: 32, width: 300, height: 50, x: 5000, y: 0 }, { do: "add_text", text: "On top", x: 5010, y: 10 }], { ...tools(), newId: (() => { let next = 0; return () => `late${++next}`; })() }).graph;
    const problems = boardProblems(graph, bad);
    assert.equal(problems.length, 2);
    assert.match(problems[0]!, /^"A long title for the board" \(late1\) is cut off: it needs a height of \d+$/);
    assert.equal(problems[1], '"On top" (late2) covers "A long title for the board" (late1)');
    assert.deepEqual(boardProblems(bad, bad), []);
});

test("generators run once, after what they are made from", () => {
    const { graph, ids } = board();
    assert.deepEqual(toRun(graph).map(({ id }) => id).sort(), [ids.one, ids.two].sort());
    assert.deepEqual([...waitsFor(graph, [ids.one!, ids.two!])], [[ids.one, []], [ids.two, [ids.one]]]);
    assert.throws(() => toRun(graph, [ids.title!]), problem("not_a_generator", "ids.0"));
    const circle = { ...graph, connections: [...graph.connections, { id: "back", fromNodeId: ids.two!, toNodeId: ids.one! }] };
    assert.deepEqual([...waitsFor(circle, [ids.one!, ids.two!]).values()], [[], []]);
});

test("undo takes back the assistant's change and keeps the user's", () => {
    const { graph: before, ids } = board();
    const { graph: after } = edit(before, [
        { do: "change", id: ids.note, text: "Cold lamps", name: "Light" }, { do: "remove", ids: [ids.fox!] }, { do: "add_text", id: "new", text: "New" }, { do: "ungroup", ids: [ids.set!] },
    ], { ...tools(), newId: () => "added" });
    assert.deepEqual(undoneGraph(before, after, after).nodes.map(({ id }) => id).sort(), before.nodes.map(({ id }) => id).sort());
    const now: CanvasGraph = {
        ...after, nodes: [...after.nodes.map((node) => node.id === ids.note ? { ...node, position: { x: 5000, y: 5000 }, metadata: { ...node.metadata, content: "My own words" } } : node),
            { id: "mine", type: "text", title: "Mine", position: { x: 9000, y: 0 }, width: 100, height: 100, metadata: { content: "mine" } }],
    };
    const undone = undoneGraph(before, after, now), note = undone.nodes.find(({ id }) => id === ids.note)!;
    assert.deepEqual([note.metadata!.content, note.title, note.position.x], ["My own words", before.nodes.find(({ id }) => id === ids.note)!.title, 5000]);
    assert.ok(undone.nodes.some(({ id }) => id === "mine") && undone.nodes.some(({ id }) => id === ids.fox) && !undone.nodes.some(({ id }) => id === "added"));
    assert.equal(undone.connections.length, before.connections.length);
    assert.equal(undone.nodes.find(({ id }) => id === ids.one)!.metadata!.groupId, ids.set);
    applyOps(now, [{ type: "replace_graph", graph: undone }]);
});

test("texts get the room they need, and the view shows the whole board", () => {
    assert.ok(textHeight("word ".repeat(60), 340) > textHeight("word", 340) + 100);
    assert.ok(textHeight("Tea house", 340, 32) > textHeight("Tea house", 340));
    const { graph } = board(), page = { width: 1200, height: 900 }, view = viewOf(graph.nodes, page)!;
    for (const { position, width, height } of graph.nodes) {
        assert.ok(position.x * view.k + view.x >= 39 && (position.x + width) * view.k + view.x <= page.width - 39);
        assert.ok(position.y * view.k + view.y >= 99 && (position.y + height) * view.k + view.y <= page.height - 169);
    }
    assert.equal(viewOf([], page), undefined);
});
