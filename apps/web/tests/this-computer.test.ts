import assert from "node:assert/strict";
import { test } from "node:test";
import { localJobRequestSchema, type LocalModel, type LocalStatus } from "@fantasmai/contracts";
import { generationCredits } from "../src/cloud/generation-options";
import { isLocalModel, localEntry, localImageJob, localModelValue, localVideoJob, picturesProblem, readyModels } from "../src/cloud/this-computer/models";

const picture: LocalModel = { id: "flux-2-klein", name: "FLUX.2 klein", kind: "image", works: "well", template: "klein", gb: 13, aspectRatios: ["16:9", "9:16", "1:1"], references: 4 };
const silent: LocalModel = { id: "wan-2.2", name: "Wan 2.2", kind: "video", works: "slow", template: "wan", gb: 18, aspectRatios: ["16:9", "9:16"], references: 1, leastSec: 1.5, mostSec: 5, resolutions: ["480p", "720p"] };
const heard: LocalModel = { ...silent, id: "minimax-h3", name: "MiniMax H3", references: 2, leastSec: 5, mostSec: 15, resolutions: ["768p", "480p"], sound: true };
const status = (...models: LocalModel[]): LocalStatus => ({ app: "fantasmai-local", version: 1, comfyui: true, models });

test("only models that can make something now are offered", () => {
    const models = [picture, { ...silent, works: "no" as const }, { ...heard, needs: { what: "comfyui" as const } }];
    assert.deepEqual(readyModels(status(...models)).map(({ id }) => id), ["flux-2-klein"]);
    assert.deepEqual(readyModels(undefined), []);
});

test("a local model looks like one of the catalog, at no credits", () => {
    for (const model of [picture, silent, heard]) {
        const entry = localEntry(model);
        assert.ok(isLocalModel(entry.id) && entry.id === localModelValue(model.id));
        assert.equal(generationCredits(entry, model.kind === "image" ? { kind: "image", count: 4 } : { kind: "video", seconds: "5", resolution: "720p" }), 0);
    }
    assert.equal(isLocalModel("fantasmai::flux-2-klein"), false);
    assert.deepEqual(localEntry(silent).durationsSec, [2, 3, 4, 5]);
    assert.deepEqual([silent, heard].map((model) => localEntry(model).capabilities.includes("image_to_video_first_last")), [false, true]);
});

test("a request keeps to what the model can do", () => {
    const image = localImageJob(picture, "A fox", ["p_1"], { size: "1024x1792", count: 2 });
    assert.deepEqual(localJobRequestSchema.parse(image), { model: "flux-2-klein", prompt: "A fox", aspectRatio: "9:16", references: ["p_1"] });
    const clip = localVideoJob(silent, "She turns", [], { size: "16:9", ratio: "16:9", seconds: "12", resolution: "1080p", generateAudio: false, mode: "frames" });
    localJobRequestSchema.parse(clip);
    assert.equal(clip.seconds, 5);
    assert.ok(silent.resolutions!.includes(clip.resolution!));
    assert.equal(clip.sound, false);
});

test("pictures a model can't work from are refused before they are sent", () => {
    assert.equal(picturesProblem(picture, 5), "tooManyPictures");
    assert.equal(picturesProblem(silent, 2, "frames"), "tooManyPictures");
    assert.equal(picturesProblem(heard, 1, "reference"), "onlyFrames");
    assert.equal(picturesProblem(heard, 2, "frames"), undefined);
});
