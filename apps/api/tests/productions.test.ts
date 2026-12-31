import { test } from "node:test";
import assert from "node:assert/strict";
import { meResponseSchema, renderCredits } from "@fantasmai/contracts";
import { createMockChatProvider, GatewayError } from "@fantasmai/model-gateway";
import { MemoryBlobStore } from "../src/blobs.ts";
import { createServices, type ServiceOptions } from "../src/services.ts";
import { quietLog, testDatabase } from "./helpers.ts";
import { provider, prompts, renderer, agent, shot, short } from "./production-helpers.ts";

/** One sentence, one video: planned, started within a limit, carried by the server, changed and stopped (productions.ts). */

test("a short is planned, agreed on once and made while nobody is watching", async () => {
    const { s, me, call, settle, spent, refused } = await agent();
    const plan = await call("plan_video", { ...short, maxCredits: 150 });
    assert.equal(plan.video.status, "planned");
    assert.equal(await spent(), 0, "planning with your own script is free");
    assert.deepEqual(plan.script!.map((item) => item.as), ["AI clip", "moving picture", "moving picture", "moving picture"], "the opening moves first");
    assert.ok(plan.price!.total <= 150);
    assert.deepEqual([plan.price!.pictures, plan.price!.sheets], [32, undefined]);
    assert.deepEqual(plan.versions!.map((item) => item.version), ["pictures", "some_clips", "all_clips"].slice(0, plan.versions!.length));
    assert.ok(plan.versions!.every((item, index, all) => !index || item.credits > all[index - 1]!.credits));
    assert.match(plan.next, new RegExp(`costs ${plan.price!.total} credits`));

    const noLimit = await refused("start_video", { id: plan.video.id });
    assert.deepEqual(noLimit.error.fields, { maxCredits: ["limit_required"] });
    assert.match(noLimit.hint!, /price the user agreed to/);

    const started = await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    assert.deepEqual([started.video.status, started.video.maxCredits], ["running", plan.price!.total]);
    assert.equal((await call("start_video", { id: plan.video.id, maxCredits: 1000 })).video.maxCredits, plan.price!.total, "a second start changes nothing");
    assert.equal((await refused("change_video", { id: plan.video.id, title: "x" })).error.fields?.id?.[0], "still_running");
    assert.match((await refused("get_generation", { id: plan.video.id })).hint!, /get_video/);

    const done = await settle(plan.video.id);
    assert.deepEqual([done.video.status, done.warnings], ["done", undefined], JSON.stringify(done));
    assert.ok(done.video.file?.url && done.video.file.id);
    assert.equal(await spent(), done.video.spentCredits);
    assert.ok(done.video.spentCredits <= plan.price!.total, "the price was not passed");
    assert.match(done.next, /view_files.*hand over all of it/s);

    // It is an ordinary story, with everything in it, and stands among the latest videos for a new chat.
    const story = await s.services.stories.get(me.user.id, done.video.storyId);
    assert.deepEqual([story.title, story.aspect, story.style.captionStyle?.position, Boolean(story.style.musicAssetId)], ["Salt", "9:16", "center", true]);
    assert.equal((await call<{ videos: { id: string; status: string }[] }>("get_video")).videos[0]!.id, plan.video.id);
    assert.equal((await refused("start_video", { id: plan.video.id, maxCredits: 10 })).error.fields?.id?.[0], "already_done");
});

test("without a script our text model writes one, and the options are followed", async () => {
    const { s, me, call } = await agent();
    const plan = await call("plan_video", { brief: "A lighthouse keeper who collects lost shoes", kind: "documentary", targetSec: 60, language: "es", look: { palette: "grey and gold" }, captions: "off", music: "none", voice: "deep-man" });
    const story = await s.services.stories.get(me.user.id, plan.video.storyId);
    assert.deepEqual([story.aspect, story.contentLocale, story.style.palette, story.style.captions, story.style.musicAssetId, story.style.voice], ["16:9", "es", "grey and gold", false, undefined, "deep-man"]);
    assert.ok(story.title && plan.script!.length > 3);
    assert.equal(plan.video.version, "pictures");
    // The whole outline is there, and the plan is for the shots as they were written.
    assert.ok(plan.script!.every((item) => item.as === "moving picture"));
});

test("a plan that is refused leaves nothing behind", async () => {
    const { s, me, refused } = await agent();
    const wrong = await refused("plan_video", { ...short, script: { scenes: [{ shots: [shot("A dog", "Hello.", { pictureAssetId: "as_nope" })] }] } });
    assert.deepEqual(wrong.error.fields, { "script.shots.0": ["not_found"] });
    assert.equal((await s.services.stories.list(me.user.id, 10)).length, 0);
    // Over 25 minutes.
    const long = Array.from({ length: 12 }, () => ({ shots: Array.from({ length: 24 }, (_, index) => shot(`Shot ${index}`, "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen.")) }));
    assert.deepEqual((await refused("plan_video", { ...short, script: { scenes: long } })).error.fields, { script: ["too_long"] });
    assert.equal((await s.services.stories.list(me.user.id, 10)).length, 0);
});

test("a script may use ids of its own, and places it lists nowhere", async () => {
    const { s, me, call, refused } = await agent();
    const long = "A narrow kitchen with green tiles, a gas stove and rain on the only window";
    const plan = await call("plan_video", { ...short, script: {
        cast: [{ id: "mug", name: "White mug", description: "white, round handle", locked: true }, { id: "ida", name: "Ida" }],
        locations: [{ id: "desk", name: "Desk", description: "oak, by a window" }],
        scenes: [
            { location: "desk", shots: [shot("The mug on the desk", "Still warm.", { characters: ["mug", "Ida"] })] },
            { location: "Garden", shots: [shot("The mug outside", "Even here.", { characters: ["White mug"] })] },
            { location: "garden", shots: [shot("Ida drinks", "Six hours.", { characters: ["ida"] })] },
            { location: long, shots: [shot("The mug by the stove", "Good night.", { characters: ["mug"] })] },
        ],
    } });
    const story = await s.services.stories.get(me.user.id, plan.video.storyId);
    const [mug, ida] = story.cast;
    assert.deepEqual([mug!.name, mug!.locked, ida!.name, story.cast.length], ["White mug", true, "Ida", 2]);
    assert.ok(mug!.id !== "mug", "the story's ids are its own");
    assert.deepEqual(story.scenes.map((scene) => scene.shots[0]!.characterIds), [[mug!.id, ida!.id], [mug!.id], [ida!.id], [mug!.id]]);
    const [desk, garden, kitchen] = story.locations;
    assert.deepEqual([desk!.name, desk!.description, garden!.name, story.locations.length], ["Desk", "oak, by a window", "Garden", 3], "one garden, however it is written");
    assert.deepEqual([kitchen!.name.length <= 60, long.startsWith(kitchen!.name), kitchen!.description], [true, true, long]);
    assert.deepEqual(story.scenes.map((scene) => scene.locationId), [desk!.id, garden!.id, garden!.id, kitchen!.id]);

    // The story's own ids go on working, and a new script leaves its places as they are.
    const again = await call("plan_video", { ...short, storyId: story.id, script: { cast: [{ id: ida!.id, description: "60, red glasses" }], scenes: [{ location: "DESK", shots: [shot("Ida at the desk", "Hello.", { characters: [ida!.id] })] }] } });
    const changed = await s.services.stories.get(me.user.id, again.video.storyId);
    assert.deepEqual([changed.cast.length, changed.cast[1]!.description, changed.locations.length, changed.locations[0]!.description], [2, "60, red glasses", 3, "oak, by a window"]);

    // What can't be meant is still refused: nobody by that name, one id for two, and an id the story doesn't have.
    const one = (cast: object[], characters: string[]) => ({ ...short, script: { cast, scenes: [{ shots: [shot("A mug", "Hi.", { characters })] }] } });
    assert.deepEqual((await refused("plan_video", one([{ id: "mug", name: "Mug" }], ["cup"]))).error.fields, { "scenes.0.shots.0.characters": ["not_in_cast: cup"] });
    const twice = await refused("plan_video", one([{ id: "x", name: "Mug" }, { id: "x", name: "Cup" }], ["x"]));
    assert.deepEqual(twice.error.fields, { "cast.1.id": ["used_twice"] });
    assert.match(twice.hint!, /leave the ids out/);
    assert.deepEqual((await refused("plan_video", one([{ id: "ch_nope", description: "red" }], []))).error.fields, { "cast.0.id": ["not_found"] });
});

test("a plan that is too long says what to do, and doing it helps", async () => {
    const { call } = await agent();
    const lines = ["Coffee shouldn't rush you.", "Enjoy it warm for six hours.", "A little more time for it.", "Meet your new daily mug.", "Twenty-nine euros."];
    const plan = await call("plan_video", { brief: "An ad for a mug", kind: "ad", targetSec: 15, script: { scenes: [{ location: "Kitchen", shots: lines.map((line) => shot("The mug", line, { durationSec: 3 })) }] } });
    assert.equal(plan.video.lengthSec, 20);
    assert.match(plan.warnings!.join(" "), /All 5 shots can't be shorter: 4 s is the least.*At most 4 of the 5 shots fit in 15 s/);
    const shorter = await call("change_video", { id: plan.video.id, shots: [{ shot: 4, remove: true }] });
    assert.deepEqual([shorter.video.lengthSec, shorter.warnings], [16, undefined]);
});

test("people in several shots are drawn once and followed; products follow the user's photo", async () => {
    const { s, me, call, settle, media } = await agent();
    const made = await call<{ job: { id: string } }>("generate_image", { prompt: "a blue lamp on white" });
    await s.advance(1000);
    await s.advance(1000);
    const [photo] = await s.services.store.assetsForJobs([made.job.id]);
    media.tasks.length = 0;
    const plan = await call("plan_video", {
        brief: "A lamp for night readers", kind: "ad", version: "pictures",
        script: {
            cast: [{ name: "Ida", description: "woman, 60, red glasses" }, { name: "Lamp", description: "blue reading lamp", refAssetIds: [photo!.id] }],
            scenes: [{ shots: [
                shot("Ida squints at a book in the dark", "Still reading in the dark?", { characters: ["Ida"] }),
                shot("Ida switches on the lamp", "This lamp follows your page.", { characters: ["Ida", "Lamp"] }),
                shot("The lamp alone on a desk", "Nineteen euros.", { characters: ["Lamp"] }),
            ] }],
        },
    });
    assert.equal(plan.price!.sheets, 8, "one drawing of Ida; the lamp has its photo");
    await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    const done = await settle(plan.video.id);
    assert.equal(done.video.status, "done", JSON.stringify(done));
    const story = await s.services.stories.get(me.user.id, plan.video.storyId);
    const [ida, lamp] = story.cast;
    assert.equal(ida!.refAssetIds.length, 1);
    assert.deepEqual(lamp!.refAssetIds, [photo!.id]);
    const pictures = (await s.services.store.jobsByIds(me.user.id, (await s.services.store.listJobs(me.user.id, 50)).filter((job) => job.kind === "image").map((job) => job.id)));
    const second = pictures.find((job) => job.prompt.includes("switches on"))!;
    const first = story.scenes[0]!.shots[0]!.keyframeAssetId!;
    assert.deepEqual((second.request as { referenceAssetIds: string[] }).referenceAssetIds, [ida!.refAssetIds[0]!, photo!.id, first]);
    for (const part of ["Ida (reference image 1): ", "Lamp (reference image 2): ", "reference image 3, which is another shot of this scene.", "Take only its visual style"]) assert.ok(second.prompt.includes(part), `${part} in ${second.prompt}`);
});

test("a scene's pictures follow its first; a new look starts over, and one made again follows the rest", async () => {
    const { s, me, call, settle } = await agent();
    const plan = await call("plan_video", { ...short, version: "pictures" });
    const pictures = async (known: Set<string>) => (await s.services.store.listJobs(me.user.id, 100)).filter((job) => job.kind === "image" && !known.has(job.id));
    const made = async () => (await s.services.stories.get(me.user.id, plan.video.storyId)).scenes[0]!.shots.map((item) => item.keyframeAssetId!);
    /** Which shot's picture each new one follows, by shot. */
    const follows = async (jobs: Awaited<ReturnType<typeof pictures>>, shown: string[]) => short.script.scenes[0]!.shots.map((item) => {
        const job = jobs.find((entry) => entry.prompt.includes(item.description));
        return job && job.parentAssetIds.map((id) => shown.indexOf(id) + 1);
    });
    await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    await s.advance(0);
    assert.equal((await pictures(new Set())).length, 1, "the others wait for the first");
    assert.equal((await settle(plan.video.id)).video.status, "done");
    const first = await made(), firstJobs = await pictures(new Set());
    assert.deepEqual(await follows(firstJobs, first), [[], [1], [1], [1]]);

    const look = await call("change_video", { id: plan.video.id, look: { palette: "grey and gold" } });
    await call("start_video", { id: plan.video.id, maxCredits: look.price!.total });
    assert.equal((await settle(plan.video.id)).video.status, "done");
    const second = await made(), known = new Set(firstJobs.map((job) => job.id)), secondJobs = await pictures(known);
    assert.deepEqual(await follows(secondJobs, second), [[], [1], [1], [1]], "all of them follow the new first picture, and none an old one");

    const again = await call("change_video", { id: plan.video.id, shots: [{ shot: 1, note: "darker" }] });
    await call("start_video", { id: plan.video.id, maxCredits: again.price!.total });
    assert.equal((await settle(plan.video.id)).video.status, "done");
    const third = await pictures(new Set([...known, ...secondJobs.map((job) => job.id)]));
    assert.deepEqual(await follows(third, second), [[2], undefined, undefined, undefined], "the one made again follows those that stay");
});

test("when a scene's first picture can't be made, or only at the second try, the others follow the next", async () => {
    for (const [code, calls] of [["INVALID_INPUT", Infinity], ["PROVIDER_FAILED", 5]] as const) {
        let failed = 0;
        const media = provider((task) => { if ("prompt" in task && task.prompt.includes("Waves on black rocks") && failed++ < calls) throw new GatewayError(code, "no"); });
        const { s, me, call, settle } = await agent({ adapters: media.adapters });
        const plan = await call("plan_video", { ...short, version: "pictures" });
        await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
        const done = await settle(plan.video.id);
        assert.equal(done.video.status, "done", JSON.stringify(done));
        const shots = (await s.services.stories.get(me.user.id, plan.video.storyId)).scenes[0]!.shots, jobs = await s.services.store.listJobs(me.user.id, 100);
        assert.deepEqual([1, 2, 3].map((index) => jobs.find((job) => job.kind === "image" && job.prompt.includes(shots[index]!.description))!.parentAssetIds), [[], [shots[1]!.keyframeAssetId], [shots[1]!.keyframeAssetId]]);
        const again = jobs.find((job) => job.kind === "image" && job.status === "succeeded" && job.prompt.includes(shots[0]!.description));
        assert.deepEqual(again?.parentAssetIds, code === "INVALID_INPUT" ? undefined : [shots[1]!.keyframeAssetId], "so does the first, once it works");
    }
});

test("the limit decides what moves, and is refused when even pictures don't fit", async () => {
    const { call, refused, settle, spent } = await agent();
    const plan = await call("plan_video", { ...short, version: "all_clips" });
    const tooLow = await refused("start_video", { id: plan.video.id, maxCredits: 10 });
    assert.equal(tooLow.error.code, "VIDEO_LIMIT_REACHED");
    assert.match(tooLow.error.fields!.maxCredits![0]!, /needs_at_least: \d+/);
    assert.equal(await spent(), 0);

    // Agreed to less than the plan's price: fewer clips, never more credits.
    const started = await call("start_video", { id: plan.video.id, maxCredits: 130, showPicturesFirst: false });
    const done = await settle(started.video.id);
    assert.equal(done.video.status, "done");
    assert.ok(done.video.spentCredits <= 130 && done.video.spentCredits > 60, `${done.video.spentCredits}`);
    assert.equal(done.script!.filter((item) => item.videoAssetId).length, 1);
});

test("an account or key with too few credits is told before anything starts", async () => {
    const poor = await agent({}, { credits: 20 });
    const plan = await poor.call("plan_video", { ...short, version: "pictures" });
    assert.match(plan.next, /only 20 credits/);
    assert.equal((await poor.refused("start_video", { id: plan.video.id, maxCredits: 500 })).error.code, "INSUFFICIENT_CREDITS");
    const capped = await agent({}, { key: { creditLimit: 15 } });
    const other = await capped.call("plan_video", { ...short, version: "pictures" });
    assert.equal((await capped.refused("start_video", { id: other.video.id, maxCredits: 500 })).error.code, "API_KEY_LIMIT_REACHED");
});

test("an expensive video stops once with its pictures, and goes on when told", async () => {
    const { s, call, settle } = await agent({ pushSender: { send: async (messages: typeof sent) => { sent.push(...messages); return messages.map(() => ({ ok: true })); } } as never });
    const sent: { title: string; body: string; data: unknown }[] = [];
    await s.call("/v1/push/devices", { method: "PUT", body: JSON.stringify({ token: "ExponentPushToken[abc]", platform: "ios", locale: "en" }) });
    const plan = await call("plan_video", { ...short, kind: "drama", version: "all_clips", maxCredits: 900, script: { scenes: [{ shots: Array.from({ length: 9 }, (_, index) => shot(`Scene ${index}: a hallway`, "He hears the same step again, and again.")) }] } });
    assert.ok(plan.price!.total > 500, `${plan.price!.total}`);
    await call("start_video", { id: plan.video.id, maxCredits: 900 });
    const waiting = await settle(plan.video.id);
    assert.deepEqual([waiting.video.status, waiting.video.step], ["waiting", "clips"]);
    assert.ok(waiting.script!.every((item) => item.pictureAssetId && !item.videoAssetId));
    assert.match(waiting.next, /ask once whether to go on/);
    assert.ok(waiting.price!.clips! > 400);
    assert.ok(sent.some((message) => /waiting for you/.test(message.title)), JSON.stringify(sent));
    // The same limit still counts from the beginning.
    const resumed = await call("start_video", { id: plan.video.id });
    assert.deepEqual([resumed.video.status, resumed.video.maxCredits], ["running", 900]);
    const done = await settle(plan.video.id, 100);
    assert.equal(done.video.status, "done", JSON.stringify(done));
    assert.ok(done.script!.every((item) => item.videoAssetId));
    assert.ok(done.video.spentCredits <= 900);
});

test("a refused picture is described again once, then a neighbour's is shown; a failed one gets one more try", async () => {
    let broken = 0;
    const media = provider((task) => {
        if (!("prompt" in task)) return;
        if (task.prompt.includes("a duel")) throw new GatewayError("MODERATION_BLOCKED", "refused");
        if (task.prompt.includes("a harbour") && broken++ < 1) throw new GatewayError("PROVIDER_FAILED", "hiccup");
    });
    const moderator = { checkPrompt: async (text: string) => ({ allowed: !text.includes("mock:unsafe") }) };
    const { call, settle, spent } = await agent({ adapters: media.adapters, moderator });
    const plan = await call("plan_video", { ...short, version: "pictures", script: { scenes: [{ shots: [
        shot("A quiet square", "It was a quiet town."), shot("mock:unsafe two men argue", "Until that night."), shot("a duel at dawn", "They met at dawn."), shot("a harbour", "And the ships left."),
    ] }] } });
    await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    const done = await settle(plan.video.id);
    assert.equal(done.video.status, "done", JSON.stringify(done));
    assert.equal(done.script![1]!.shows, "two men argue", "the refused words are gone");
    assert.equal(done.script![2]!.pictureAssetId, done.script![1]!.pictureAssetId, "the shot that stays refused shows its neighbour's picture");
    assert.notEqual(done.script![3]!.pictureAssetId, done.script![2]!.pictureAssetId);
    assert.ok(done.warnings!.some((warning) => /Shot 2: the safety check refused it, so it shows something else/.test(warning)) && done.warnings!.some((warning) => /Shot 3: shows its neighbour's picture/.test(warning)), JSON.stringify(done.warnings));
    assert.ok(await spent() <= plan.price!.total);
    assert.ok(prompts(media.tasks).filter((prompt) => prompt.includes("a duel")).length <= 2, "nothing is tried without end");
});

test("clips that fail become moving pictures, and a video no picture can be made for says so", async () => {
    const media = provider((task) => { if ("prompt" in task && (task as { firstFrameUrl?: string; durationSec?: number }).durationSec) throw new GatewayError("PROVIDER_FAILED", "down"); });
    const { call, settle, spent } = await agent({ adapters: media.adapters });
    const plan = await call("plan_video", { ...short, maxCredits: 200 });
    await call("start_video", { id: plan.video.id, maxCredits: 200 });
    const done = await settle(plan.video.id);
    assert.equal(done.video.status, "done");
    assert.match(done.warnings!.join(" "), /Shot 1: a slowly moving picture, because its clip couldn't be made/);
    assert.ok(await spent() < plan.price!.total - 40, "the failed clip wasn't charged");

    const dark = provider((task) => { if ("prompt" in task) throw new GatewayError("PROVIDER_FAILED", "down"); });
    const nothing = await agent({ adapters: dark.adapters });
    const other = await nothing.call("plan_video", { ...short, version: "pictures" });
    await nothing.call("start_video", { id: other.video.id, maxCredits: 200 });
    const failed = await nothing.settle(other.video.id);
    assert.deepEqual([failed.video.status, failed.video.errorCode], ["failed", "PROVIDER_FAILED"]);
    assert.match(failed.next, /start_video with this id tries the rest again/);
    assert.equal(await nothing.spent(), 0);
});

test("a stop cancels what runs, keeps what is made, and can go on", async () => {
    const { s, me, call, settle } = await agent();
    const plan = await call("plan_video", { ...short, version: "pictures" });
    await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    const stopped = await call("stop_video", { id: plan.video.id });
    assert.equal(stopped.video.status, "stopped");
    const balance = await s.services.store.balance(me.user.id);
    assert.equal(balance.held, 0);
    const spentNow = stopped.video.spentCredits;
    await s.advance(5000);
    await s.advance(5000);
    assert.equal((await call("get_video", { id: plan.video.id })).video.spentCredits, spentNow, "nothing starts after a stop");
    await call("start_video", { id: plan.video.id });
    const done = await settle(plan.video.id);
    assert.deepEqual([done.video.status, done.video.spentCredits <= plan.price!.total], ["done", true]);
});

test("a change costs only what it touches", async () => {
    const { call, settle, spent, media, refused } = await agent();
    const plan = await call("plan_video", { ...short, version: "pictures" });
    await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    const first = await settle(plan.video.id);
    const before = await spent();
    media.tasks.length = 0;
    const changed = await call("change_video", { id: plan.video.id, shots: [{ shot: 2, note: "darker, at night" }, { shot: 4, voiceover: "The salt never leaves." }] });
    assert.deepEqual([changed.video.status, changed.price!.pictures, changed.price!.voices], ["planned", 8, 1]);
    assert.equal(await spent(), before);
    assert.equal((await refused("change_video", { id: plan.video.id, shots: [{ shot: 9, note: "x" }] })).error.fields?.["shots.0"]?.[0], "no_such_shot");
    await call("start_video", { id: plan.video.id, maxCredits: changed.price!.total });
    const second = await settle(plan.video.id);
    assert.equal(second.video.status, "done", JSON.stringify(second));
    assert.equal(await spent() - before, second.video.spentCredits);
    assert.ok(second.video.spentCredits <= changed.price!.total);
    assert.equal(media.tasks.length, 2, "one picture and one line");
    assert.match(prompts(media.tasks).join("\n"), /darker, at night/);
    assert.notEqual(second.script![1]!.pictureAssetId, first.script![1]!.pictureAssetId);
    assert.equal(second.script![0]!.pictureAssetId, first.script![0]!.pictureAssetId);
    assert.notEqual(second.video.file!.id, first.video.file!.id);
});

test("a copy in another language keeps the pictures and the first video", async () => {
    const { s, me, call, settle, media, refused } = await agent();
    const plan = await call("plan_video", { ...short, version: "pictures" });
    await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    const first = await settle(plan.video.id);
    media.tasks.length = 0;
    const partly = await refused("change_video", { id: plan.video.id, copyInLanguage: "es", shots: [{ shot: 1, voiceover: "Hola." }] });
    assert.deepEqual(partly.error.fields, { shots: ["untranslated: 2, 3, 4"] });
    const lines = ["El mar guarda sal para enterrar ciudades.", "La lluvia la saca de las rocas.", "Los ríos la bajan cada día.", "El agua se va. La sal se queda."];
    const copy = await call("change_video", { id: plan.video.id, copyInLanguage: "es", title: "Sal", shots: lines.map((voiceover, index) => ({ shot: index + 1, voiceover })) });
    assert.notEqual(copy.video.id, plan.video.id);
    assert.deepEqual([copy.price!.pictures, copy.price!.clips], [undefined, undefined]);
    await call("start_video", { id: copy.video.id, maxCredits: copy.price!.total });
    const done = await settle(copy.video.id);
    assert.equal(done.video.status, "done", JSON.stringify(done));
    assert.deepEqual(done.script!.map((item) => item.pictureAssetId), first.script!.map((item) => item.pictureAssetId));
    assert.deepEqual(done.script!.map((item) => item.voiceover), lines);
    assert.equal(media.tasks.length, 4, "only the four lines were made");
    assert.equal((await s.services.stories.get(me.user.id, first.video.storyId)).contentLocale, "en");
    assert.equal((await call("get_video", { id: plan.video.id })).video.file!.id, first.video.file!.id);
});

test("the user's computer joins it; the server steps in when it doesn't, unless it needs the computer's files", async () => {
    const { s, call, settle } = await agent();
    const plan = await call("plan_video", { ...short, version: "pictures" });
    await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total, joinOn: "computer" });
    let now = await call("get_video", { id: plan.video.id });
    for (let pass = 0; pass < 20 && now.video.step !== "render"; pass++) { await s.advance(3000); now = await call("get_video", { id: plan.video.id }); }
    assert.ok(now.joinOnComputer, JSON.stringify(now));
    const joined = await call("stop_video", { id: plan.video.id, joinedOnComputerSec: 14.2 });
    assert.deepEqual([joined.video.status, joined.video.onUsersComputer, joined.video.lengthSec], ["done", true, 14.2]);

    const late = await call("plan_video", { ...short, version: "pictures" });
    await call("start_video", { id: late.video.id, maxCredits: late.price!.total, joinOn: "computer" });
    const done = await settle(late.video.id, 200);
    assert.deepEqual([done.video.status, Boolean(done.video.file)], ["done", true]);

    // One that takes long there says so, and the server goes on waiting.
    const slow = await call("plan_video", { ...short, version: "pictures" });
    await call("start_video", { id: slow.video.id, maxCredits: slow.price!.total, joinOn: "computer" });
    for (let pass = 0; pass < 200; pass++) {
        await s.advance(3000);
        if (pass % 20 === 0) await call("start_video", { id: slow.video.id, joiningOnComputer: true });
    }
    assert.ok((await call("get_video", { id: slow.video.id })).joinOnComputer, "ten minutes later it is still the computer's");
    assert.deepEqual([(await settle(slow.video.id, 200)).video.status, Boolean((await call("get_video", { id: slow.video.id })).video.file)], ["done", true]);

    const own = await call("plan_video", { ...short, version: "pictures", script: { scenes: [{ shots: [shot("Waves", "The sea."), shot("My clip of the pier", undefined, { videoOnComputer: true })] }] } });
    assert.deepEqual([own.price!.pictures, own.price!.joining], [8, undefined]);
    await call("start_video", { id: own.video.id, maxCredits: own.price!.total });
    const waits = await settle(own.video.id, 200);
    assert.deepEqual([waits.video.status, waits.video.step, waits.joinOnComputer?.ownShots.length], ["waiting", "render", 1]);
    assert.equal((await call("stop_video", { id: own.video.id, joinedOnComputerSec: 9 })).video.status, "done");
});

test("one too long for the server is joined in the user's web app, and waits for it", async () => {
    const { s, me, call, settle, spent } = await agent({}, { credits: 5000 });
    const line = "Every one of these lines takes a good ten seconds to say, so that thirty two of them together last for more than five minutes in the end.";
    const plan = await call("plan_video", { brief: "The long way home", kind: "documentary", targetSec: 360, script: { scenes: [0, 1].map(() => ({ shots: Array.from({ length: 16 }, (_, index) => shot(`Milestone ${index}`, line)) })) } });
    assert.ok(plan.video.lengthSec > 300, String(plan.video.lengthSec));
    assert.equal(plan.price!.joining, renderCredits(plan.video.lengthSec * 1.1), "the web app's price");
    assert.ok(plan.warnings!.some((text) => /user's computer.*Tell the user/s.test(text)), JSON.stringify(plan.warnings));

    const started = await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total, showPicturesFirst: false });
    assert.match(started.next, /open web app or by the local app/);
    const waits = await settle(plan.video.id, 400);
    assert.deepEqual([waits.video.status, waits.video.step], ["waiting", "render"], JSON.stringify(waits.video));
    assert.match(waits.next, /safe in the account.*Put videos together on this computer.*start_video/s);
    const before = await spent();

    // The user opens it, and the assistant goes on.
    const connected = () => s.services.deviceJobs.connected(me.user.id, "tab-aaaaaaaa", "1080p");
    await connected();
    await call("start_video", { id: plan.video.id });
    await s.advance(3000);
    const [job] = await s.services.deviceJobs.waiting(me.user.id);
    assert.ok(job, "it waits for the tab");
    // Never for the server, however long that takes.
    for (let minute = 0; minute < 15; minute++) await s.advance(60_000);
    const { request } = await s.services.deviceJobs.claim(me.user.id, job.id, "tab-aaaaaaaa");
    assert.equal(request.clips.length, 32);
    assert.equal((await s.post(`/v1/renders/device/${job.id}/finish`, { deviceId: "tab-aaaaaaaa" })).status, 200);
    const done = await settle(plan.video.id);
    assert.deepEqual([done.video.status, done.video.onUsersComputer], ["done", true], JSON.stringify(done.video));
    assert.ok(done.video.lengthSec > 300);
    assert.ok(await spent() > before && done.video.spentCredits <= plan.price!.total);
});

test("two servers at once make every part once and stay within the limit", async () => {
    const media = provider();
    let clock = Date.parse("2026-12-04T10:00:00Z");
    const now = () => clock;
    const database = testDatabase();
    const { testConfig } = await import("../src/config.ts");
    const { createApp } = await import("../src/app.ts");
    const options: ServiceOptions = { config: testConfig(), database, adapters: media.adapters(now), chat: { openrouter: createMockChatProvider({ provider: "openrouter" }) }, renderer, now, blobs: new MemoryBlobStore(), log: quietLog, pushSender: null, identities: null };
    const servers = [createServices(options), createServices(options)];
    const apps = servers.map((services) => createApp(services));
    const headers = { Authorization: "Bearer dev_alice01", "Content-Type": "application/json" };
    const me = meResponseSchema.parse(await (await apps[0]!.request("/v1/me", { headers })).json());
    await servers[0]!.store.grantCredits(me.user.id, 2000, "adjustment");
    const user = (await servers[0]!.store.getUser(me.user.id))!;
    const plan = await servers[0]!.productions.plan(user, { ...short, version: "all_clips" }, { locale: "en" });
    const limit = 220;
    await Promise.all(servers.map((services) => services.productions.start(user, { id: plan.id, maxCredits: limit, showPicturesFirst: false }, { locale: "en" })));
    for (let pass = 0; pass < 80; pass++) {
        clock += 3000;
        await Promise.all(servers.flatMap((services) => [services.runner.tick(), services.productions.advanceAll()]));
        if ((await servers[1]!.productions.get(user.id, plan.id)).status !== "running") break;
    }
    const row = await servers[1]!.productions.get(user.id, plan.id);
    assert.equal(row.status, "done", JSON.stringify(row));
    const usage = await servers[0]!.store.productionUsage(plan.id);
    assert.ok(usage.spent <= limit && usage.held === 0, JSON.stringify(usage));
    const jobs = await servers[0]!.store.listJobs(user.id, 100);
    const count = (kind: string) => jobs.filter((job) => job.kind === kind).length;
    assert.deepEqual([count("image"), count("audio"), count("render")], [4, 4, 1]);
    assert.equal(count("video"), row.plan.clipShotIds.length);
});

test("a server that stopped mid-work is replaced once its lease ends", async () => {
    const { s, me, call, settle } = await agent();
    const plan = await call("plan_video", { ...short, version: "pictures" });
    await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    assert.ok(await s.services.productions.db.claim(plan.video.id, "a server that died", 60_000));
    await s.advance(3000);
    const stuck = await s.services.productions.get(me.user.id, plan.video.id);
    assert.equal(stuck.step, "pictures");
    assert.equal((await settle(plan.video.id)).video.status, "done");
});

test("disconnecting the assistant stops its videos, and an account takes them with it", async () => {
    const { s, me, key, call } = await agent();
    const plan = await call("plan_video", { ...short, version: "pictures" });
    await call("start_video", { id: plan.video.id, maxCredits: plan.price!.total });
    assert.equal((await s.call(`/v1/api-keys/${key.id}`, { method: "DELETE" })).status, 204);
    await s.advance(3000);
    assert.equal((await s.services.productions.get(me.user.id, plan.video.id)).status, "stopped");
    assert.equal((await s.call("/v1/me", { method: "DELETE", body: JSON.stringify({ confirm: true }) })).status, 200);
    assert.equal((await s.services.database.query("SELECT id FROM productions")).rows.length, 0);
});

test("the next episode keeps the people and the look of the last", async () => {
    const { s, me, call, settle } = await agent();
    const first = await call("plan_video", { brief: "Two sisters run a night bakery", kind: "drama", targetSec: 20, version: "pictures", look: { palette: "amber" }, script: { cast: [{ name: "Ana", description: "tall, 30" }], scenes: [{ shots: [shot("Ana opens the door", undefined, { characters: ["Ana"], dialogue: "Ana: We're late." }), shot("Ana lights the oven", undefined, { characters: ["Ana"], dialogue: "Ana: Again." })] }] } });
    await call("start_video", { id: first.video.id, maxCredits: first.price!.total });
    await settle(first.video.id);
    const next = await call("plan_video", { brief: "The oven breaks", kind: "drama", targetSec: 20, version: "pictures", previousStoryId: first.video.storyId, script: { scenes: [{ shots: [shot("Ana stares at the cold oven", undefined, { characters: ["Ana"], dialogue: "Ana: No." }), shot("Ana kicks the oven", undefined, { characters: ["Ana"] })] }] } });
    const [before, after] = await Promise.all([first, next].map((video) => s.services.stories.get(me.user.id, video.video.storyId)));
    assert.deepEqual([after!.cast[0]!.refAssetIds, after!.style.palette, after!.style.musicAssetId], [before!.cast[0]!.refAssetIds, "amber", before!.style.musicAssetId]);
    assert.equal(next.price!.sheets, undefined, "Ana is drawn already");
});

