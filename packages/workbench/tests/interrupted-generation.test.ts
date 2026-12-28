import assert from "node:assert/strict";
import { test } from "node:test";
import type { CanvasNodeData } from "@infinite-canvas/shared/canvas/schema/canvas";
import { initializeStorage } from "../src/services/storage/runtime";
import { createMemoryStorage } from "./helpers/storage";

initializeStorage(createMemoryStorage());
const { resetInterruptedGeneration } = await import("../src/lib/canvas/canvas-generation-helpers");

const image = (id: string) => ({ id, status: "loading" as const, content: "", naturalWidth: 0, naturalHeight: 0, bytes: 0, mimeType: "" });
const node = (id: string, type: string, metadata: CanvasNodeData["metadata"]): CanvasNodeData => ({ id, type, title: id, position: { x: 0, y: 0 }, width: 100, height: 100, metadata: { status: "loading", ...metadata } });
const task = (nodeId: string, slotId?: string) => ({ taskId: `task:${nodeId}:${slotId}`, projectId: "p1", nodeId, slotId, sourceId: nodeId });
const nodes = () => [
    node("picture", "image", { images: [image("a"), image("b")], tasks: [task("picture", "a")] }),
    node("voice", "audio", { tasks: [task("voice")] }),
    node("untracked", "audio", {}),
];

test("with tasks that can be picked up, only what has none is marked as stopped", () => {
    const [picture, voice, untracked] = resetInterruptedGeneration(nodes(), "p1", false, true);
    assert.equal(picture.metadata?.status, "loading");
    assert.equal(picture.metadata?.tasks?.length, 1);
    assert.deepEqual(picture.metadata?.images?.map((item) => item.status), ["loading", "error"]);
    assert.equal(voice.metadata?.status, "loading");
    assert.equal(untracked.metadata?.status, "error");
});

test("without them (own-key mode) everything still running is marked as stopped", () => {
    for (const item of resetInterruptedGeneration(nodes(), "p1", false)) {
        assert.equal(item.metadata?.status, "error");
        assert.ok(!item.metadata?.tasks?.length);
    }
});

test("a copied canvas doesn't follow the original's tasks", () => {
    assert.equal(resetInterruptedGeneration(nodes(), "p2", false, true)[1].metadata?.status, "error");
});
