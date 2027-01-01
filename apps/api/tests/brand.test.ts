import { test } from "node:test";
import assert from "node:assert/strict";
import { CLOSING_CARD_SEC, renderSize, storyShots, type Brand } from "@fantasmai/contracts";
import { breakLines, closingCard, coverPicture, drawPictureArgs, textWidth, type DrawnPicture } from "../src/cards.ts";
import { pictureToAss, type Renderer } from "../src/render.ts";
import { agent, renderer, short, type Video } from "./production-helpers.ts";

/** The user's look on every video, covers, templates, openings, series and the check (AGENT_PLATFORM_PLAN.md, part 5). */

/** A PNG signature and IHDR header: enough to be recognized and measured. */
const PNG = (() => {
    const bytes = Buffer.alloc(64);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(bytes);
    bytes.write("IHDR", 12, "ascii");
    bytes.writeUInt32BE(400, 16);
    bytes.writeUInt32BE(160, 20);
    return new Uint8Array(bytes);
})();

type Extra = Video & { openings?: { opening: number; voiceover?: string; shows: string; inTheScript?: boolean }[]; script: { as: string; shows: string; voiceover?: string }[] };
type Saved = { brand: Record<string, unknown> | null; next: string };

/** A renderer that notes what it is asked to draw. */
function drawing() {
    const drawn: { picture: DrawnPicture; files: string[] }[] = [];
    const drawer: Renderer = { ...renderer, drawPicture: async (picture, files) => { drawn.push({ picture, files: Object.entries(files).flatMap(([name, file]) => file ? [name] : []) }); return PNG; } };
    return { drawn, drawer };
}
const words = (picture: DrawnPicture) => picture.words.map((item) => item.text.replace(/\n/g, " "));

test("a brand is saved once, changed part by part, and is on every new video", async () => {
    const { drawn, drawer } = drawing();
    const { s, me, call, refused, settle } = await agent({ renderer: drawer });
    assert.equal((await call<Saved>("save_brand")).brand, null);
    const { asset: logo } = await call<{ asset: { id: string } }>("upload_image", { data: Buffer.from(PNG).toString("base64") });
    const saved = await call<Saved>("save_brand", { handle: "@tide_talks", logoAssetId: logo.id, accentColor: "#22C55E", voice: "deep-man", closingText: "One tide a day" });
    assert.deepEqual(saved.brand, { handle: "@tide_talks", logoAssetId: logo.id, accentColor: "#22C55E", voice: "deep-man", closingText: "One tide a day" });
    assert.deepEqual((await call<{ brand: unknown }>("get_account")).brand, saved.brand, "every assistant sees it");

    const plan = await call<Extra>("plan_video", short);
    assert.deepEqual([plan.script.length, plan.script.at(-1)!.as], [5, "closing card"]);
    assert.deepEqual(words(drawn[0]!.picture), ["One tide a day", "@tide_talks"]);
    assert.deepEqual(drawn[0]!.files, ["logo"]);
    const story = await s.services.stories.get(me.user.id, plan.video.storyId), last = storyShots(story).at(-1)!;
    assert.deepEqual([story.style.watermark, story.style.logoAssetId, story.style.voice, story.style.captionStyle?.highlightColor, last.durationSec], ["@tide_talks", logo.id, "deep-man", "#22C55E", CLOSING_CARD_SEC]);
    assert.ok(!plan.warnings?.some((item) => /Shot 5|shots 5/i.test(item)), JSON.stringify(plan.warnings));

    // Planned again as a story, its card is still a card, and there is only one.
    const again = await call<Extra>("plan_video", { brief: "Again", storyId: plan.video.storyId, brand: true, version: "all_clips" });
    assert.deepEqual(again.script.map((item) => item.as), ["AI clip", "AI clip", "AI clip", "AI clip", "closing card"]);
    assert.equal((await call<Extra>("plan_video", { brief: "Again", storyId: plan.video.storyId })).script.at(-1)!.as, "closing card");

    // Drawn once for the same words, and left out where it isn't wanted.
    await call("plan_video", short);
    assert.equal(drawn.length, 1);
    const plain = await call<Extra>("plan_video", { ...short, brand: false });
    const without = await s.services.stories.get(me.user.id, plain.video.storyId);
    assert.deepEqual([plain.script.length, without.style.watermark, without.style.logoAssetId], [4, undefined, undefined]);
    // What is asked for goes before what is saved.
    const asked = await call<Extra>("plan_video", { ...short, voice: "calm-woman" });
    assert.equal((await s.services.stories.get(me.user.id, asked.video.storyId)).style.voice, "calm-woman");

    // It is made with the card, which costs nothing and never moves.
    await call("start_video", { id: plan.video.id, maxCredits: 2000, version: "all_clips" });
    const done = await settle(plan.video.id) as Extra;
    assert.equal(done.video.status, "done", JSON.stringify(done));
    assert.deepEqual(done.script.map((item) => item.as), ["video", "video", "video", "video", "closing card"]);
    // The card stands in the scene from the beginning, and no shot is drawn to look like it.
    const pictures = (await s.services.store.listJobs(me.user.id, 50)).filter((item) => item.kind === "image"), card = last.keyframeAssetId!;
    assert.deepEqual([pictures.length, pictures.filter((item) => item.parentAssetIds.length === 1).length, pictures.some((item) => item.parentAssetIds.includes(card))], [4, 3, false]);
    const job = (await s.services.store.listJobs(me.user.id, 50)).find((item) => item.kind === "render")!;
    assert.equal((job.request as { logoAssetId?: string }).logoAssetId, logo.id);

    const less = await call<Saved>("save_brand", { logoAssetId: null, closingText: "" });
    assert.deepEqual(less.brand, { handle: "@tide_talks", accentColor: "#22C55E", voice: "deep-man" });
    assert.deepEqual((await refused("save_brand", { closingLine: "tide.example" })).error.fields, { closingText: ["required"] });
    assert.match((await refused("save_brand", { logoAssetId: "as_nothing" })).hint!, /No such id/);
});

test("a deleted logo drops out, and an account's brand goes with it", async () => {
    const { s, me, call } = await agent();
    const { asset } = await call<{ asset: { id: string } }>("upload_image", { data: Buffer.from(PNG).toString("base64") });
    await call("save_brand", { logoAssetId: asset.id, handle: "@a" });
    await call("delete_asset", { id: asset.id });
    assert.deepEqual((await call<Saved>("save_brand")).brand, { handle: "@a" });
    assert.equal((await s.call("/v1/me", { method: "DELETE", body: JSON.stringify({ confirm: true }), headers: { "Content-Type": "application/json" } })).ok, true);
    assert.equal((await s.services.database.query("SELECT 1 FROM brands WHERE user_id = $1", [me.user.id])).rows.length, 0);
});

test("a server that can't draw words says so instead of leaving a card without them", async () => {
    const { call, refused } = await agent();
    await call("save_brand", { closingText: "See you" });
    const plan = await call<Extra>("plan_video", short);
    assert.equal(plan.script.length, 4);
    const row = await call<Extra>("get_video", { id: plan.video.id, script: true });
    assert.ok([...(plan.warnings ?? []), ...(row.warnings ?? [])].some((item) => /closing card is missing/.test(item)), JSON.stringify([plan.warnings, row.warnings]));
    const { asset } = await call<{ asset: { id: string } }>("upload_image", { data: Buffer.from(PNG).toString("base64") });
    assert.match((await refused("make_cover", { pictureAssetId: asset.id, title: "Salt" })).hint!, /web app/);
});

test("a cover takes one of the video's pictures, its shape and the user's color", async () => {
    const { drawn, drawer } = drawing();
    const { call, refused, settle } = await agent({ renderer: drawer });
    await call("save_brand", { handle: "@tide_talks", accentColor: "#22C55E" });
    const plan = await call<Extra>("plan_video", short);
    assert.deepEqual((await refused("make_cover", { id: plan.video.id, title: "Why so salty?" })).error.fields, { shot: ["no_picture_yet"] });
    await call("start_video", { id: plan.video.id, maxCredits: 500 });
    await settle(plan.video.id);
    const { cover } = await call<{ cover: { id: string; url: string } }>("make_cover", { id: plan.video.id, shot: 2, title: "Why so salty?", badge: "Part 1" });
    assert.ok(cover.id && cover.url);
    assert.deepEqual([words(drawn[0]!.picture), drawn[0]!.files, drawn[0]!.picture.height > drawn[0]!.picture.width], [["Part 1", "Why so salty?", "@tide_talks"], ["picture"], true]);
    assert.deepEqual((await refused("make_cover", { id: plan.video.id, shot: 9, title: "x" })).error.fields, { shot: ["no_such_shot"] });
    assert.deepEqual((await refused("make_cover", { title: "x" })).error.fields, { id: ["required"] });
});

test("a cover wears the look of its video, not the usual one, and stays on the video's page", async () => {
    const { drawn, drawer } = drawing();
    const { s, call, settle } = await agent({ renderer: drawer });
    await call("save_brand", { handle: "@usual", accentColor: "#22C55E" });
    await call("save_brand", { name: "Second", handle: "@second", accentColor: "#3366FF" });
    const made = async (args: Record<string, unknown>) => {
        const plan = await call<Extra>("plan_video", { ...short, ...args });
        await call("start_video", { id: plan.video.id, maxCredits: 500 });
        await settle(plan.video.id);
        return plan.video;
    };
    const second = await made({ brandName: "Second" }), plain = await made({ brand: false });
    const linesOf = async (args: Record<string, unknown>) => { await call("make_cover", { title: "Salt", ...args }); return words(drawn.at(-1)!.picture); };
    assert.deepEqual(await linesOf({ id: second.id }), ["Salt", "@second"]);
    assert.deepEqual(await linesOf({ id: second.storyId }), ["Salt", "@second"], "by its story too");
    assert.deepEqual(await linesOf({ id: plain.id }), ["Salt"], "a video without a look has none on its cover");
    assert.deepEqual(await linesOf({ id: plain.id, brand: true }), ["Salt", "@usual"], "unless it is asked for");

    // What the assistant made last is what the user finds on the page.
    const { cover } = await call<{ cover: { id: string } }>("make_cover", { id: second.id, title: "Why so salty?" });
    const { video } = await (await s.call(`/v1/videos/${second.storyId}`)).json() as { video: { cover?: { id: string; prompt?: string } } };
    assert.deepEqual([video.cover?.id, video.cover?.prompt], [cover.id, "Why so salty?"]);
});

test("a template brings its kind, length, shape and voice; what is said goes first", async () => {
    const { s, me, call } = await agent();
    const plan = await call<Video & { video: { kind: string; aspectRatio: string } }>("plan_video", { brief: "How a lock works", template: "explainer" });
    const story = await s.services.stories.get(me.user.id, plan.video.storyId);
    assert.deepEqual([plan.video.kind, plan.video.aspectRatio, story.targetSec], ["explainer", "16:9", 30]);
    const tall = await call<Video & { video: { aspectRatio: string } }>("plan_video", { ...short, template: "news", aspectRatio: "1:1", kind: "documentary" });
    assert.deepEqual([(tall.video as { kind?: string }).kind, tall.video.aspectRatio], ["documentary", "1:1"]);
});

const others = [{ voiceover: "What if the sea ran out of salt?" }, { voiceover: "You drink this every summer.", description: "A child swallowing a wave, laughing, bright noon" }];

test("three openings are compared, and only the chosen one is made", async () => {
    const { s, me, call, refused, settle } = await agent();
    const plan = await call<Extra>("plan_video", { ...short, openings: others });
    assert.deepEqual(plan.openings!.map(({ opening, inTheScript }) => [opening, inTheScript]), [[1, true], [2, undefined], [3, undefined]]);
    assert.equal(plan.openings![1]!.shows, plan.script[0]!.shows, "only the words differ");
    assert.match(plan.next, /openings side by side/);
    assert.match((await refused("start_video", { id: plan.video.id, maxCredits: 500, opening: 5 })).hint!, /no opening with that number/);

    // A change of shot 1 belongs to the opening that is in the script.
    const changed = await call<Extra>("change_video", { id: plan.video.id, shots: [{ shot: 1, voiceover: "Salt could bury every city." }] });
    assert.equal(changed.openings![0]!.voiceover, "Salt could bury every city.");

    await call("start_video", { id: plan.video.id, maxCredits: 500, opening: 3 });
    const first = storyShots(await s.services.stories.get(me.user.id, plan.video.storyId))[0]!;
    assert.deepEqual([first.voiceover, first.description], [others[1]!.voiceover, others[1]!.description]);
    const done = await settle(plan.video.id);
    assert.equal(done.video.status, "done");

    // Another one afterwards is a copy, which pays only for what is new.
    assert.match((await refused("start_video", { id: plan.video.id, maxCredits: 500, opening: 2 })).hint ?? "", /.+/);
    const copy = await call<Extra>("change_video", { id: plan.video.id, copy: true, shots: [{ shot: 1, voiceover: others[0]!.voiceover }] });
    assert.notEqual(copy.video.id, plan.video.id);
    assert.equal(copy.script[0]!.voiceover, others[0]!.voiceover);
    assert.deepEqual(copy.script.slice(1).map((item) => (item as { pictureAssetId?: string }).pictureAssetId), done.script!.slice(1).map((item) => item.pictureAssetId), "the same pictures");
    assert.equal(copy.price!.pictures, undefined);
    assert.equal((await call<Extra>("get_video", { id: plan.video.id, script: true })).script[0]!.voiceover, others[1]!.voiceover, "the first one stays");
});

test("the first opening may be named where there is no other", async () => {
    const { call } = await agent();
    const plan = await call<Extra>("plan_video", short);
    assert.equal((await call("start_video", { id: plan.video.id, maxCredits: 500, opening: 1 })).video.status, "running");
});

test("an opening over the user's own picture only changes the words", async () => {
    const { call, refused } = await agent();
    const { asset } = await call<{ asset: { id: string } }>("upload_image", { data: Buffer.from(PNG).toString("base64") });
    const [scene] = short.script.scenes, shots = [{ ...scene!.shots[0], pictureAssetId: asset.id }, ...scene!.shots.slice(1)];
    const own = { ...short, script: { ...short.script, scenes: [{ shots }] } };
    assert.deepEqual((await refused("plan_video", { ...own, openings: others })).error.fields, { openings: ["opening_shows_file"] });
    assert.equal((await call<Extra>("plan_video", { ...own, openings: [others[0]] })).openings!.length, 2);
    assert.equal((await call<{ videos: unknown[] }>("get_video")).videos.length, 1, "the refused plan left nothing behind");
});

const episode = (n: number) => ({ title: `Night ${n}`, hook: `Hook ${n}`, premise: `The keeper finds shoe number ${n}.`, cliffhanger: `Whose is number ${n + 1}?` });

test("an opening leaves the length of the user's own video alone", async () => {
    const { s, me, call } = await agent();
    const [scene] = short.script.scenes, shots = [{ ...scene!.shots[0], videoOnComputer: true, durationSec: 7 }, ...scene!.shots.slice(1)];
    const plan = await call<Extra>("plan_video", { ...short, script: { ...short.script, scenes: [{ shots }] }, openings: [others[0]] });
    const first = async () => storyShots(await s.services.stories.get(me.user.id, plan.video.storyId))[0]!;
    const before = (await first()).durationSec;
    await call("start_video", { id: plan.video.id, maxCredits: 500, opening: 2 });
    assert.deepEqual([(await first()).durationSec, (await first()).voiceover], [before, others[0]!.voiceover]);
});

test("a season goes on from episode to episode with the same look", async () => {
    const { s, me, call, settle } = await agent();
    const season = { title: "Lost shoes", episodes: [episode(1), episode(2)] };
    const first = await call<Extra>("plan_video", { ...short, kind: "documentary", season, look: { palette: "grey and gold" }, voice: "deep-man", targetSec: 24 });
    assert.deepEqual((first.video as { episode?: number }).episode, 1);
    await call("start_video", { id: first.video.id, maxCredits: 900 });
    const done = await settle(first.video.id);
    assert.match(done.next, /episode 1 of 2 of "Lost shoes".*"Night 2".*previousVideoId/);

    const second = await call<Extra>("plan_video", { brief: "Go on", previousVideoId: first.video.id });
    const story = await s.services.stories.get(me.user.id, second.video.storyId);
    assert.deepEqual([(second.video as { episode?: number }).episode, (second.video as { kind?: string }).kind, story.style.voice, story.style.palette, story.targetSec],
        [2, "documentary", "deep-man", "grey and gold", 24]);
    assert.match((await call<Extra>("get_video", { id: second.video.id, script: true })).next, /./);
});

test("the check names the shot, why people leave there and what to do", async () => {
    const { call, refused } = await agent();
    type Check = { score: number; findings: { shot?: number; shotId?: string; problem: string; fix: string }[]; next: string };
    const good = await call<Extra>("plan_video", short);
    assert.deepEqual((await call<Check>("check_video", { id: good.video.id })).findings, []);
    const [scene] = short.script.scenes;
    const bad = await call<Extra>("plan_video", { ...short, music: "none", captions: "off", script: { ...short.script, scenes: [{ shots: [{ description: "Waves" }, ...scene!.shots.slice(1, 3), { description: "The sea" }] }] } });
    const check = await call<Check>("check_video", { id: bad.video.id });
    assert.deepEqual(check.findings.map(({ shot }) => shot), [1, 4, undefined, undefined]);
    assert.match(check.next, /change_video/);
    const story = await call<Check>("check_video", { id: bad.video.storyId });
    assert.ok(story.findings[0]!.shotId);
    assert.match(story.next, /update_story_shot/);
    assert.match((await refused("check_video", { id: "story/abc" })).hint!, /browser/);
});

test("words are broken where people would break them and stay inside the picture", () => {
    assert.deepEqual(breakLines("Fresh bread every day", 7), ["Fresh bread", "every day"]);
    assert.deepEqual(breakLines("她早就知道真相，了", 7), ["她早就知道真相，", "了"], "a comma doesn't start a line");
    assert.ok(breakLines("Donaudampfschifffahrtsgesellschaft", 6).length > 1);
    const brand: Pick<Brand, "closing" | "handle"> = { closing: { title: "W".repeat(90) }, handle: "@" + "m".repeat(59) };
    for (const aspect of ["9:16", "16:9", "1:1"] as const) {
        const size = renderSize(aspect, "1080p");
        for (const drawn of [closingCard(size, { ...brand, colors: undefined }, true), coverPicture(size, { title: "漢".repeat(90), badge: "Part 2", line: brand.handle, theme: "viral", hasLogo: true })]) {
            for (const { text, size: letters, y } of drawn.words) {
                for (const line of text.split("\n")) assert.ok(textWidth(line) * letters <= size.width * 0.95, `${aspect}: ${line}`);
                assert.ok(y > 0 && y < size.height);
            }
        }
    }
});

test("words can't become FFmpeg or subtitle commands", () => {
    const drawn = closingCard(renderSize("9:16", "720p"), { closing: { title: "{\\p1}a;b,c'd" }, handle: "@x", colors: undefined }, false);
    const ass = pictureToAss(drawn, "Noto Sans, CJK");
    assert.doesNotMatch(ass, /\{\\p1\}/);
    assert.equal(ass.split("\n").filter((line) => line.startsWith("Dialogue:")).length, 2);
    assert.ok(!drawPictureArgs(drawn, { words: "words.ass", output: "out.png" }).join(" ").includes("a;b"), "words only ever stand in the subtitle file");
});
