import { test } from "node:test";
import assert from "node:assert/strict";
import { keyframeTake, pictureToFollow, pictureToWaitFor, storySchema, type Scene, type Shot, type Story } from "../src/index.ts";

/** Which pictures a shot is drawn after, and that the prompt names each by the number the model gets it under. */

function story({ shots, place = true, style = ["s1"] }: { shots: (Partial<Shot> & { id: string })[]; place?: boolean; style?: string[] }): { story: Story; scene: Scene; shot: (id: string) => Shot } {
    const made = storySchema.parse({
        id: "st", title: "", format: "short", aspect: "9:16", targetSec: 30, contentLocale: "en", style: { preset: "anime", negative: "fog", refAssetIds: style },
        cast: [{ id: "c1", name: "Rojo", description: "", refAssetIds: ["r1", "r2"] }, { id: "c2", name: "Azul", description: "an owl", refAssetIds: ["a1"] }, { id: "c3", name: "Mia", description: "a girl in a red coat" }],
        locations: [{ id: "l1", name: "Forest", description: "tall pines", refAssetIds: ["p1"] }],
        scenes: [{ id: "sc", order: 0, title: "Night", locationId: place ? "l1" : undefined, shots: shots.map((shot, order) => ({ order, description: `What ${shot.id} shows`, durationSec: 4, ...shot })) }],
    });
    const scene = made.scenes[0]!;
    return { story: made, scene, shot: (id) => scene.shots.find((item) => item.id === id)! };
}
const take = (made: ReturnType<typeof story>, id: string, options: Partial<Parameters<typeof keyframeTake>[3]> = {}) => keyframeTake(made.story, made.scene, made.shot(id), { maxRefs: 8, ...options });

test("each reference image is named by its number, in the order the model gets them", () => {
    const made = story({ shots: [{ id: "one", keyframeAssetId: "k1", characterIds: ["c1", "c3"] }, { id: "two", characterIds: ["c2", "c1", "c3"], camera: "close-up" }] });
    const { refs, prompt } = take(made, "two");
    assert.deepEqual(refs, ["r1", "a1", "p1", "k1", "s1", "r2"], "one of each first: people in the story's order, the place, the scene's picture, the style");
    for (const part of [
        "Camera: close-up\nShot: What two shows", "Scene: Night", "Place: Forest (reference image 3): tall pines",
        "Characters: Rojo (reference images 1, 6): Rojo; Azul (reference image 2): an owl; Mia: a girl in a red coat",
        "Keep each character's face, hair, body and clothes, and the place's layout, objects and colors, exactly as in their own reference images",
        "not an edit of reference image 4, which is another shot of this scene. The camera has moved since: frame this one as asked above (close-up)",
        "the same place, with the same objects, materials, light and colors", "Anyone who is in both shots looks and is dressed the same. Add nobody who isn't in the shot above.",
        "(as in reference image 5: only the style, not what is in it)", "Avoid: fog",
    ]) assert.ok(prompt.includes(part), `${part} in ${prompt}`);
});

test("a model that takes few images gets one of each first, and only those are named", () => {
    const made = story({ shots: [{ id: "one", keyframeAssetId: "k1" }, { id: "two", characterIds: ["c1", "c2"] }] });
    const few = take(made, "two", { maxRefs: 2 });
    assert.deepEqual(few.refs, ["r1", "a1"]);
    assert.ok(few.prompt.includes("Rojo (reference image 1)") && few.prompt.includes("Azul (reference image 2)") && few.prompt.includes("Place: Forest: tall pines"), few.prompt);
    assert.ok(!/another shot of this scene|reference images? [3-9]|as in reference/.test(few.prompt), few.prompt);
    const none = take(made, "two", { maxRefs: 0 });
    assert.deepEqual(none.refs, []);
    assert.ok(!/reference/i.test(none.prompt), none.prompt);
});

test("an image with two roles is sent once and named in both; a character's own image is never called only a style", () => {
    const made = story({ shots: [{ id: "one", keyframeAssetId: "r1" }, { id: "two", characterIds: ["c1"] }], style: ["r1"], place: false });
    const { refs, prompt } = take(made, "two");
    assert.deepEqual(refs, ["r1", "r2"]);
    assert.ok(prompt.includes("Rojo (reference images 1, 2)") && prompt.includes("reference image 1, which is another shot of this scene") && !prompt.includes("only the style"), prompt);
});

test("shots of a scene without a place share its look, not where it happens", () => {
    const made = story({ shots: [{ id: "one", keyframeAssetId: "k1" }, { id: "two" }], place: false, style: [] });
    const { refs, prompt } = take(made, "two");
    assert.deepEqual(refs, ["k1"]);
    assert.ok(prompt.includes("Take only its visual style and color treatment: the place, light, framing and poses are this shot's own"), prompt);
    assert.ok(!prompt.includes("same place") && !prompt.includes("own reference images"), prompt);
});

test("a place without an image of its own isn't said to have one, or the scene's picture is copied for it, camera view and all", () => {
    const made = story({ shots: [{ id: "one", keyframeAssetId: "k1" }, { id: "two", characterIds: ["c2"] }] });
    made.story.locations[0]!.refAssetIds = [];
    const { refs, prompt } = take(made, "two");
    assert.deepEqual(refs, ["a1", "k1", "s1"]);
    assert.ok(prompt.includes("Keep each character's face, hair, body and clothes, exactly as in their own") && !prompt.includes("the place's layout"), prompt);
    assert.ok(prompt.includes("frame this one as asked above, from another position"), "a shot without a camera of its own");
});

test("a scene follows its first picture, which itself follows nothing", () => {
    const made = story({ shots: [{ id: "one" }, { id: "two", keyframeAssetId: "k2", hidden: true }, { id: "three", keyframeAssetId: "k3" }, { id: "four", keyframeAssetId: "k4" }] });
    const follows = (id: string, has?: (shot: Shot) => boolean) => pictureToFollow(made.scene, { id }, has)?.id;
    assert.deepEqual(["one", "two", "three", "four"].map((id) => follows(id)), ["three", "three", undefined, "three"], "a shot left out of the video doesn't lead");
    assert.ok(!take(made, "three").refs.some((id) => id.startsWith("k")), "drawing the main picture again gives the scene another look");
    assert.ok(take(made, "one", { outdated: ["three"] }).refs.includes("k4"));
    assert.ok(!take(made, "one", { outdated: ["three", "four"] }).refs.some((id) => id.startsWith("k")));
});

test("a model that may take no images gets the scene's picture only beside others", () => {
    const shots = [{ id: "one", keyframeAssetId: "k1" }, { id: "two" }, { id: "three", characterIds: ["c2"] }];
    const bare = story({ shots, place: false, style: [] });
    assert.deepEqual(take(bare, "two", { mayTakeNone: true }), { refs: [], prompt: take(bare, "two", { maxRefs: 0 }).prompt });
    assert.deepEqual(take(bare, "three", { mayTakeNone: true }).refs, ["a1", "k1"]);
    assert.deepEqual(take(story({ shots, place: false }), "two", { mayTakeNone: true }).refs, ["k1", "s1"]);
});

test("the rest of a scene waits for its main picture while that is coming; when it fails, the next one leads", () => {
    const made = story({ shots: [{ id: "one" }, { id: "two" }, { id: "three" }] });
    const waits = (coming: string[], from = made, failed: string[] = []) => ["one", "two", "three"].map((id) => pictureToWaitFor(from.scene, { id },
        (shot) => coming.includes(shot.id) ? "coming" : shot.keyframeAssetId ? "there" : failed.includes(shot.id) ? "failed" : undefined)?.id);
    assert.deepEqual(waits(["one", "two", "three"]), [undefined, "one", "one"]);
    assert.deepEqual(waits(["two", "three"], made, ["one"]), ["two", undefined, "two"], "the first failed");
    const long = story({ shots: ["one", "two", "three", "four"].map((id) => ({ id })) });
    assert.deepEqual(waits(["three", "four"], long, ["one", "two"]), [undefined, undefined, undefined], "after two failures nobody waits");
    assert.equal(pictureToWaitFor(long.scene, { id: "four" }, (shot) => shot.id === "one" ? "failed" : shot.id === "two" ? "failed" : "coming"), undefined);
    assert.deepEqual(waits(["three"]), ["three", "three", undefined]);
    assert.deepEqual(waits([]), [undefined, undefined, undefined]);
    const begun = story({ shots: [{ id: "one", keyframeAssetId: "k1" }, { id: "two" }, { id: "three" }] });
    assert.deepEqual(waits(["two", "three"], begun), [undefined, undefined, undefined], "the main picture is there");
    assert.deepEqual(waits(["one", "two", "three"], begun), [undefined, "one", "one"], "it is being drawn again");
});
