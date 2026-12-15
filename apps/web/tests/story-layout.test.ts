import { test } from "node:test";
import assert from "node:assert/strict";
import { clippableShots, continuesFrom, shotNeedsKeyframe, shotNeedsVoice, storySchema, storyShots } from "@fantasmai/contracts";
import { storyCanvasGraph, type LayoutMedia } from "../src/cloud/stories/layout.ts";

const take = (id: string, status: "running" | "succeeded", assetId?: string) => ({ id, kind: "image" as const, modelId: "m", prompt: "p", status, credits: 1, selected: false, ...(assetId ? { assetId } : {}) });

const story = storySchema.parse({
    id: "s1", projectId: null, title: "The Kite", idea: "a kite", logline: "A girl chases her kite.", format: "short", aspect: "16:9", targetSec: 30, contentLocale: "en",
    style: { musicAssetId: "m1" },
    render: { id: "r", kind: "video", modelId: "render", prompt: "", status: "succeeded", credits: 2, selected: false, assetId: "render" },
    scenes: [
        { id: "a", order: 0, title: "Beach", summary: "On the beach.", shots: [
            { id: "a1", order: 0, description: "wide", durationSec: 4, keyframeAssetId: "k1", clipAssetId: "c1", voiceAssetId: "v1", voiceover: "It was windy." },
            { id: "a2", order: 1, description: "close", durationSec: 4, transition: "continue", takes: [take("t1", "running")] },
            { id: "a3", order: 2, description: "sky", durationSec: 4, transition: "continue" },
        ] },
        { id: "b", order: 1, title: "Home", shots: [{ id: "b1", order: 0, description: "door", durationSec: 4, dialogue: "Mia: Home!" }] },
        { id: "c", order: 2, title: "Empty", shots: [] },
    ],
});

test("batches: what still needs a keyframe, a line or a clip", () => {
    const shots = storyShots(story);
    assert.deepEqual(shots.filter(shotNeedsKeyframe).map((shot) => shot.id), ["a3", "b1"], "a1 has one, a2's is running");
    assert.deepEqual(shots.filter(shotNeedsVoice).map((shot) => shot.id), ["b1"]);
    assert.equal(continuesFrom(shots, shots[1]!)?.id, "a1");
    assert.equal(continuesFrom(shots, shots[0]!), undefined);
    // a2 and a3 continue a chain that starts from a1's clip; b1 has no keyframe.
    assert.deepEqual([...clippableShots(shots)], ["a1", "a2", "a3"]);
});

test("the story is laid out as canvas nodes, a group per scene", () => {
    const media = new Map<string, LayoutMedia>([
        ["k1", { kind: "image", storageKey: "img-k1", width: 1280, height: 720, bytes: 10, mimeType: "image/png" }],
        ["c1", { kind: "video", storageKey: "vid-c1", width: 1280, height: 720, bytes: 20, mimeType: "video/mp4", durationMs: 4000 }],
        ["v1", { kind: "audio", storageKey: "aud-v1", bytes: 12, mimeType: "audio/mpeg", durationMs: 2500 }],
        ["m1", { kind: "audio", storageKey: "aud-m1", bytes: 40, mimeType: "audio/mpeg", durationMs: 60000 }],
        ["render", { kind: "video", storageKey: "vid-r", bytes: 30, mimeType: "video/mp4" }],
    ]);
    let next = 0;
    const graph = storyCanvasGraph(story, media, {
        scene: (number, title) => `Scene ${number} · ${title}`, shot: (number) => `Shot ${number}`, render: "Final video",
        voice: (number) => `Shot ${number} · Voice`, music: "Music",
    }, () => `n${next++}`);
    const groups = graph.nodes.filter((node) => node.type === "group");
    assert.deepEqual(groups.map((group) => group.title), ["Scene 1 · Beach"], "Home has one shot card only, Empty none: no group");
    const images = graph.nodes.filter((node) => node.type === "image");
    const videos = graph.nodes.filter((node) => node.type === "video");
    const audios = graph.nodes.filter((node) => node.type === "audio");
    assert.equal(images.length, 1);
    assert.equal(images[0]!.metadata?.storageKey, "img-k1");
    assert.equal(images[0]!.width, 340);
    assert.deepEqual(videos.map((node) => node.metadata?.storageKey).sort(), ["vid-c1", "vid-r"]);
    assert.deepEqual(audios.map((node) => node.metadata?.storageKey).sort(), ["aud-m1", "aud-v1"]);
    const texts = graph.nodes.filter((node) => node.type === "text").map((node) => node.metadata?.content);
    assert.ok(texts.includes("The Kite\n\nA girl chases her kite."));
    assert.ok(texts.includes("wide\n\nIt was windy."));
    assert.ok(texts.includes("door\n\nHome!"), "the line without the speaker's name");
    // Under the beach scene's group: its summary, a1's keyframe, clip, voice and card, and the a2 and a3 cards.
    const group = groups[0]!;
    const members = graph.nodes.filter((node) => node.metadata?.groupId === group.id);
    assert.equal(members.length, 7);
    // Nothing overlaps: the scene below starts under the group.
    const home = graph.nodes.find((node) => node.metadata?.content === "door\n\nHome!")!;
    assert.ok(home.position.y >= group.position.y + group.height);
});
