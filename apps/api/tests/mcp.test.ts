import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CANVAS_EDITS, AGENT_GUIDE_TOPICS, CAPTION_LOOKS, agentGuide, agentPrompts, captionWordSpans, createdApiKeySchema, meResponseSchema, storyResponseSchema, type GenerationJob } from "@fantasmai/contracts";
import { createMockAdapter, createMockChatProvider } from "@fantasmai/model-gateway";
import { ApiError } from "../src/errors.ts";
import { clipCaptions, nearestShape } from "../src/mcp.ts";
import { errorHint } from "../src/mcp-common.ts";
import { viewTimes } from "../src/mcp-files.ts";
import type { Renderer } from "../src/render.ts";
import type { viewStory } from "../src/story-view.ts";
import { setup, type Setup } from "./helpers.ts";
import { short } from "./production-helpers.ts";

/** What agents can do on their own through the hosted MCP server: write and change a story, make all of it, and handle files. */

type ShotView = { id: string; description: string; durationSec: number; characters?: string[]; voiceover?: string; voice?: string; dialogue?: string; keyframeAssetId?: string; voiceAssetId?: string; clipAssetId?: string; transition?: string; hidden?: boolean; otherKeyframes?: string[]; making?: string[]; problem?: string };
type PersonView = { id: string; name: string; description?: string; refAssetIds?: string[]; unusedSheets?: string[]; locked?: boolean };
type StoryView = Omit<ReturnType<typeof viewStory>, "scenes" | "cast"> & { scenes: { id: string; title: string; locationId?: string; shots: ShotView[] }[]; cast: PersonView[] };
/** What a change to one thing answers: that thing, and where the story stands. */
type Changed = { shot?: ShotView; person?: PersonView; story: Omit<StoryView, "scenes" | "cast"> };
type Made = { shotId: string; assetId: string }[];
type Refusal = { error: { code: string; fields?: Record<string, string[]> }; hint?: string };
type Content = { type: string; text?: string; data?: string; mimeType?: string };

async function agent(options: Partial<Parameters<typeof setup>[0]> & object = {}, body: Record<string, unknown> = { name: "Claude" }) {
    const renderer: Renderer = {
        maxConcurrent: 1, captions: true, render: async () => ({ bytes: new Uint8Array([7, 7]), width: 720, height: 1280, durationSec: 9 }),
        sampleFrames: async (_bytes, _type, times) => times.map((time) => new Uint8Array([Math.round(time)])),
    };
    const s = setup({
        chat: { openrouter: createMockChatProvider({ provider: "openrouter" }) }, renderer,
        adapters: (now) => ({
            bfl: createMockAdapter({ provider: "bfl", delayMs: 1000, now }),
            minimax: createMockAdapter({ provider: "minimax", kinds: ["video"], delayMs: 1000, now }),
            "minimax-speech": createMockAdapter({ provider: "minimax-speech", kinds: ["audio"], delayMs: 1000, now }),
        }),
        ...options,
    });
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    await s.services.store.grantCredits(me.user.id, 2000, "adjustment");
    const { secret, key } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", body)).json());
    const client = await connect(s, secret);
    const raw = async (name: string, args: Record<string, unknown> = {}) => await client.callTool({ name, arguments: args }) as unknown as { structuredContent?: unknown; isError?: boolean; content: Content[] };
    const call = async <T>(name: string, args: Record<string, unknown> = {}) => {
        const result = await raw(name, args);
        assert.ok(!result.isError, `${name}: ${result.content[0]?.text}`);
        return result.structuredContent as T;
    };
    const refused = async (name: string, args: Record<string, unknown>) => {
        const result = await raw(name, args);
        assert.ok(result.isError, `${name} should be refused`);
        return JSON.parse(result.content[0]!.text!) as Refusal;
    };
    const settle = async (passes = 2) => { for (let pass = 0; pass < passes; pass++) await s.advance(1000); };
    return { s, me, key, client, raw, call, refused, settle };
}

async function connect(s: Setup, secret: string) {
    const client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL("http://api.test/mcp"), { fetch: async (url, init) => s.app.request(String(url), init), requestInit: { headers: { Authorization: `Bearer ${secret}` } } }));
    return client;
}

const script = (storyId: string) => ({
    storyId, mode: "replace_all", title: "The Last Letter",
    cast: [{ name: "Mia", description: "woman, 28, green raincoat", voice: "wise-woman" }],
    locations: [{ name: "Post office", description: "1950s, brass counters, night" }],
    scenes: [
        { title: "The letter", location: "post office", shots: [
            { description: "Mia pushes the door open", camera: "wide", durationSec: 5, characters: ["mia"], voiceover: "The letter was for someone who died in 1962." },
            { description: "Her hands turn the envelope", durationSec: 4.2, characters: ["Mia"], dialogue: "Mia: This is my name." },
        ] },
        { title: "Outside", shots: [{ description: "Rain on an empty street", durationSec: 6 }] },
    ],
});

test("an agent writes, looks after and finishes a whole story over MCP", async () => {
    const { s, call, refused, settle, key } = await agent();
    const { story: empty } = await call<{ story: StoryView }>("create_story", { idea: "a letter from the past", stylePreset: "cinematic" });
    assert.deepEqual([empty.aspectRatio, empty.scenes.length], ["9:16", 0]);
    assert.match(empty.next, /save_story_script/);

    // Its own script, free: names instead of ids, lengths snapped to the video model's.
    const before = await call<{ credits: { available: number } }>("get_account");
    const saved = await call<{ story: StoryView; note?: string }>("save_story_script", script(empty.id));
    const { story } = saved;
    assert.deepEqual((await call<typeof before>("get_account")).credits, before.credits);
    const [mia] = story.cast, [first, second, third] = story.scenes.flatMap((scene) => scene.shots);
    assert.deepEqual([first!.characters, first!.voice, second!.voice], [["Mia"], "calm-woman", "wise-woman"]);
    assert.deepEqual([story.scenes[0]!.locationId, story.missing], [story.locations[0]!.id, { keyframes: 3, voiceLines: 2, clips: 3 }]);
    assert.deepEqual([first!.durationSec, second!.durationSec], [6, 4]);
    assert.match(saved.note!, /4, 6, 8, 10, 15/, "it says that lengths were rounded");
    assert.match(story.next, /update_story with stylePreset.*make_story_sheet/, "the look is set before any picture is made");
    // The price of all of it is known before anything is made, clips included, though they can't be made yet.
    const ahead = await call<{ count: number; credits: number; note?: string }>("make_story_takes", { storyId: story.id, kind: "clip", estimateOnly: true });
    assert.deepEqual([ahead.count, ahead.credits], [3, story.missingCredits!.clips]);
    assert.match(ahead.note!, /3 of these need their keyframe/);
    assert.equal((await refused("make_story_takes", { storyId: story.id, kind: "clip" })).error.fields?.shotIds?.[0], "empty");
    const unknown = await refused("save_story_script", { storyId: story.id, mode: "add_or_change", scenes: [{ title: "x", shots: [{ description: "y", durationSec: 5, characters: ["Bob"] }] }] });
    assert.deepEqual(unknown.error.fields, { "scenes.0.shots.0.characters": ["not_in_cast: Bob"] });
    assert.match(unknown.hint!, /Add them in cast/);

    // A sheet does nothing until it is picked, and the story says so.
    const sheet = await call<{ job: { id: string } }>("make_story_sheet", { storyId: story.id, target: "character", targetId: mia!.id });
    await settle();
    assert.match((await call<{ next: string }>("get_generation", { id: sheet.job.id })).next, new RegExp(`pick it: update_story_cast .*${mia!.id}.*refAssetIds`));
    const drawn = (await call<{ story: StoryView }>("get_story", { id: story.id })).story;
    assert.equal(drawn.cast[0]!.unusedSheets?.length, 1);
    assert.match(drawn.next, /Mia has a sheet.*update_story_cast/);
    const picked = await call<Changed>("update_story_cast", { storyId: story.id, kind: "character", name: "mia", refAssetIds: drawn.cast[0]!.unusedSheets, locked: true });
    assert.deepEqual([picked.person!.refAssetIds, picked.person!.unusedSheets, picked.person!.description], [drawn.cast[0]!.unusedSheets, undefined, "woman, 28, green raincoat"]);
    assert.ok(!("scenes" in picked.story), "a small change doesn't send the whole story back");
    const locked = await refused("update_story_cast", { storyId: story.id, kind: "character", name: "Mia", description: "a man" });
    assert.match(locked.hint!, /locked: false/);
    assert.match((await refused("update_story_cast", { storyId: story.id, kind: "character", name: "Mia", remove: true })).hint!, /locked: false/);

    // All keyframes at once: the price first, then one batch to follow, charged to this key.
    const plan = await call<{ count: number; credits: number; shotIds: string[] }>("make_story_takes", { storyId: story.id, kind: "keyframe", estimateOnly: true });
    assert.deepEqual([plan.count, plan.shotIds], [3, [first!.id, second!.id, third!.id]]);
    const oneScene = await call<typeof plan>("make_story_takes", { storyId: story.id, kind: "keyframe", sceneId: story.scenes[1]!.id, estimateOnly: true });
    assert.deepEqual(oneScene.shotIds, [third!.id]);
    assert.equal((await refused("make_story_takes", { storyId: story.id, kind: "keyframe", sceneId: "sc_nope" })).error.fields?.sceneId?.[0], "not_found");
    const used = async () => (await call<{ apiKey: { creditsUsed: number } }>("get_account")).apiKey.creditsUsed;
    const spent = await used();
    const started = await call<{ batch: { id: string; status: string }; next: string; estimatedCredits: number }>("make_story_takes", { storyId: story.id, kind: "keyframe" });
    assert.match(started.next, new RegExp(started.batch.id));
    const again = await call<{ batch: { id: string }; existing: boolean }>("make_story_takes", { storyId: story.id, kind: "keyframe" });
    assert.deepEqual([again.batch.id, again.existing], [started.batch.id, true], "asking twice doesn't make them twice");
    await settle(6);
    const made = await call<{ batch: { status: string; done: number }; made: Made }>("get_generation", { id: started.batch.id, waitSeconds: 1 });
    assert.deepEqual([made.batch.status, made.batch.done], ["completed", 3]);
    assert.deepEqual(made.made.map((item) => item.shotId), [first!.id, second!.id, third!.id], "the files to look at come with the result");
    assert.equal(await used() - spent, plan.credits);
    assert.equal((await refused("make_story_takes", { storyId: story.id, kind: "keyframe" })).error.fields?.shotIds?.[0], "empty");
    assert.deepEqual(await call("make_story_takes", { storyId: story.id, kind: "keyframe", estimateOnly: true }).then((nothing) => [(nothing as typeof plan).count, (nothing as typeof plan).credits]), [0, 0]);

    // Changing words keeps what was made; removing made shots has to be meant.
    const { shot: now, story: after } = await call<Changed>("update_story_shot", { storyId: story.id, shotId: third!.id, voiceover: "Nobody lives there now.", transition: "crossfade" });
    assert.ok(now!.keyframeAssetId);
    assert.deepEqual([now!.voiceover, now!.transition, after.missing.voiceLines], ["Nobody lives there now.", "crossfade", 3]);
    const edited = (await call<{ story: StoryView }>("get_story", { id: story.id })).story;
    const lost = await refused("save_story_script", { storyId: story.id, mode: "replace_all", scenes: [{ id: edited.scenes[0]!.id }] });
    assert.match(lost.error.fields!.scenes![0]!, new RegExp(third!.id));
    assert.match(lost.hint!, /removeMadeShots/);
    assert.match((await refused("draft_story_script", { storyId: story.id })).hint!, /save_story_script/);
    assert.match((await refused("draft_story_shots", { storyId: story.id, sceneId: edited.scenes[1]!.id })).hint!, /replaceMadeShots/);
    const reordered = (await call<{ story: StoryView }>("save_story_script", { storyId: story.id, mode: "replace_all", scenes: [
        { id: edited.scenes[1]!.id }, { id: edited.scenes[0]!.id, shots: [{ id: second!.id }, { id: first!.id }, { description: "The street lamp goes out", durationSec: 5 }] },
    ] })).story;
    assert.deepEqual(reordered.scenes.map((scene) => scene.shots.map((shot) => Boolean(shot.keyframeAssetId))), [[true], [true, true, false]]);
    assert.deepEqual(reordered.scenes[1]!.shots.slice(0, 2).map((shot) => shot.id), [second!.id, first!.id]);
    assert.match(reordered.next, /^1 of 4 shots has no keyframe.*3 lines aren't read.*4 clips/, "everything missing is named, not only the first thing");
    await call("update_story_shot", { storyId: story.id, shotId: reordered.scenes[1]!.shots[2]!.id, remove: true });
    assert.equal((await call<{ story: StoryView }>("get_story", { id: story.id })).story.scenes[1]!.shots.length, 2);

    // Look, music and captions; then voices, clips and the finished video.
    const music = await call<{ asset: { id: string; durationSec: number } }>("add_music", { sound: "suspense" });
    assert.equal((await call<typeof music>("add_music", { sound: "suspense" })).asset.id, music.asset.id, "one copy an account");
    const styled = (await call<Changed>("update_story", { storyId: story.id, palette: "teal and amber", musicAssetId: music.asset.id, musicVolume: 0.2, captions: "drama" })).story;
    assert.deepEqual(styled.style, { preset: "cinematic", palette: "teal and amber", musicAssetId: music.asset.id, musicVolume: 0.2, captionStyle: CAPTION_LOOKS.drama });
    assert.equal((await call<Changed>("update_story", { storyId: story.id, musicAssetId: null })).story.style.musicAssetId, undefined);
    assert.equal((await call<Changed>("update_story", { storyId: story.id, avoid: "text" })).story.style.avoid, "text", "fields read as they are written");
    await call("make_story_takes", { storyId: story.id, kind: "voice" });
    await settle(6);
    const clips = await call<{ batch: { id: string } }>("make_story_takes", { storyId: story.id, kind: "clip" });
    await settle(8);
    assert.equal((await call<{ batch: { status: string } }>("get_generation", { id: clips.batch.id })).batch.status, "completed");
    const ready = (await call<{ story: StoryView }>("get_story", { id: story.id })).story;
    assert.deepEqual(ready.missing, { keyframes: 0, voiceLines: 0, clips: 0 });
    assert.match(ready.next, /render_story/);
    const { job, warnings } = await call<{ job: GenerationJob; warnings?: string[] }>("render_story", { storyId: story.id, renderOn: "server" });
    // The mock's clips are 2 s whatever was asked, shorter than the lines over them.
    assert.match(warnings!.join(), /cut off/);
    await settle();
    await s.services.runner.rendersDone();
    const done = await call<{ job: GenerationJob; next: string }>("get_generation", { id: job.id });
    assert.equal(done.job.status, "succeeded");
    assert.match(done.next, /view_files.*post caption.*hashtags.*credits spent and left/, "what the last message holds is said when the video is finished");
    assert.match((await call<{ story: StoryView }>("get_story", { id: story.id })).story.next, /finished video/);

    // One scene, with every other try to pick from; the apps see the same story, and the user's own requests aren't the key's.
    // Two people in one shot would be one voice, and a line without a voice is only captioned: both are said before the user hears it.
    const crowded = await call<Changed>("update_story_shot", { storyId: story.id, shotId: second!.id, dialogue: "Mia: Who are you?\nPostman: I knew her." });
    assert.match(crowded.shot!.problem!, /one voice \(here wise-woman\)/);
    assert.match(crowded.story.next, new RegExp(`problem.*${second!.id}.*make_story_takes kind "voice"`));
    assert.match((await call<{ warnings: string[] }>("render_story", { storyId: story.id, renderOn: "server" })).warnings.join(), new RegExp(`No voice in ${second!.id}`));

    const scene = (await call<{ story: StoryView }>("get_story", { id: story.id, sceneId: ready.scenes[0]!.id, takes: true })).story;
    assert.equal(typeof scene.scenes[1]!.shots, "string");
    assert.equal(storyResponseSchema.parse(await (await s.call(`/v1/stories/${story.id}`)).json()).story.title, "The Last Letter");
    assert.ok(key.id);
});

test("a batch stops with its key's cap, and can be stopped by its id", async () => {
    const { s, call, settle } = await agent({}, { name: "Small", creditLimit: 9 });
    const { story: { id } } = await call<{ story: StoryView }>("create_story", { idea: "a letter" });
    await call("save_story_script", script(id));
    const { batch } = await call<{ batch: { id: string } }>("make_story_takes", { storyId: id, kind: "keyframe" });
    await settle(6);
    const stopped = await call<{ batch: { status: string; errorCode?: string }; next: string }>("get_generation", { id: batch.id });
    assert.equal(stopped.batch.errorCode, "API_KEY_LIMIT_REACHED");
    assert.match(stopped.next, /Not everything was made/);

    const { secret } = createdApiKeySchema.parse(await (await s.post("/v1/api-keys", { name: "Other" })).json());
    const other = await connect(s, secret);
    const batchOf = async (name: string, args: Record<string, unknown>) => (await other.callTool({ name, arguments: args }) as unknown as { structuredContent: { batch: { id: string; status: string } } }).structuredContent.batch;
    const going = await batchOf("make_story_takes", { storyId: id, kind: "voice" });
    const canceled = await batchOf("cancel_generation", { id: going.id });
    assert.equal(canceled.status, "canceled");
});

test("an agent finds, sees and joins the account's files, with captions that time themselves", async () => {
    const { s, me, call, raw, refused, settle } = await agent();
    const { job: still } = await call<{ job: GenerationJob; next: string }>("generate_image", { prompt: "a red bicycle" });
    const { job: line } = await call<{ job: GenerationJob }>("generate_speech", { text: "It was never about the beans" });
    const { job: moving } = await call<{ job: GenerationJob }>("generate_video", { prompt: "waves", durationSec: 6 });
    await settle(3);
    const file = async (id: string) => (await call<{ job: GenerationJob }>("get_generation", { id })).job.results[0]!;
    const [picture, voice, clip] = await Promise.all([file(still.id), file(line.id), file(moving.id)]);

    const found = await call<{ files: { id: string; url: string }[]; nextCursor?: string; next?: string }>("list_files", { query: "bicycle red" });
    assert.deepEqual(found.files.map((entry) => entry.id), [picture.id], "words in any order");
    assert.match((await call<typeof found>("list_files", { query: "red submarine" })).next!, /fewer or other words/);
    assert.equal((await s.app.request(found.files[0]!.url)).status, 200);
    const page = await call<typeof found>("list_files", { limit: 1 });
    assert.ok(page.nextCursor && (await call<typeof found>("list_files", { limit: 1, cursor: page.nextCursor })).files[0]!.id !== page.files[0]!.id);
    const named = await call<typeof found & { missing: string[] }>("list_files", { ids: [clip.id, "a_nope"] });
    assert.deepEqual([named.files.map((entry) => entry.id), named.missing], [[clip.id], ["a_nope"]]);

    const seen = await raw("view_files", { ids: [picture.id, clip.id, voice.id], frames: 2 });
    assert.equal(seen.structuredContent, undefined, "clients that prefer structured content would drop the pictures");
    const images = seen.content.filter((part) => part.type === "image");
    assert.equal(images.length, 3, "the picture and two stills of the clip");
    assert.ok(images.every((part) => part.data && /^image\//.test(part.mimeType!)));
    assert.match(seen.content[0]!.text!, /audio can't be looked at/);
    const nothing = await raw("view_files", { ids: ["m_photo", "a_nope"] });
    assert.equal(nothing.isError, true, "seeing nothing isn't having looked");
    assert.match(nothing.content[0]!.text!, /m_photo: this file is on the user's computer.*view_local_media.*a_nope: this account has no such file/);

    const track = await call<{ asset: { id: string } }>("add_music", { sound: "upbeat" });
    const { job } = await call<{ job: GenerationJob }>("render_video", {
        aspectRatio: "9:16", captionLook: "viral", clipAudio: false, music: { assetId: track.asset.id, volume: 0.2, duck: true }, renderOn: "server",
        clips: [{ assetId: picture.id, durationSec: 4, voiceAssetId: voice.id, caption: "It was never about the beans" }, { assetId: clip.id, caption: "Watch this", crossfade: true }],
    });
    const { request } = (await s.services.store.getJob(job.id, me.user.id))!;
    const render = request as unknown as { captions: { text: string; startSec: number; endSec: number; spokenSec?: number }[]; captionStyle: unknown };
    assert.deepEqual(render.captions.map((cue) => cue.spokenSec), [voice.durationSec, undefined], "the words keep pace with the voice");
    assert.deepEqual(render.captions.map((cue) => cue.text), ["It was never about the beans", "Watch this"]);
    assert.equal(render.captions[0]!.endSec, render.captions[1]!.startSec);
    assert.deepEqual(render.captionStyle, CAPTION_LOOKS.viral);
    const price = await call<{ credits: number; creditsInUsersWebApp: number }>("estimate_cost", { kind: "render", durationSec: 25 });
    assert.deepEqual(price, { ...price, credits: 6, creditsInUsersWebApp: 3 });
    assert.match((await refused("estimate_cost", { kind: "render" })).hint!, /required/);
    // A price needs no prompt, and a length the model doesn't make comes back with the ones it does.
    const odd = await call<{ credits: number; issues: Record<string, string[]>; allowed: { durationsSec: number[] } }>("estimate_cost", { kind: "video", durationSec: 5 });
    assert.deepEqual([odd.issues, odd.allowed.durationsSec], [{ durationSec: ["unsupported"] }, [4, 6, 8, 10, 15]]);
    // An edit or a clip keeps the shape of the picture it starts from.
    await s.services.database.query("UPDATE assets SET width = 720, height = 1280 WHERE id = $1", [picture.id]);
    assert.equal((await call<{ aspectRatio: string }>("estimate_cost", { kind: "image", referenceAssetIds: [picture.id] })).aspectRatio, "9:16");
    assert.equal((await call<{ aspectRatio: string }>("estimate_cost", { kind: "video", firstFrameAssetId: picture.id })).aspectRatio, "9:16");
    assert.equal((await call<{ aspectRatio: string }>("estimate_cost", { kind: "video", firstFrameAssetId: picture.id, aspectRatio: "16:9" })).aspectRatio, "16:9");
    const cut = await call<{ warnings: string[] }>("render_video", { clips: [{ assetId: picture.id, durationSec: 0.5, voiceAssetId: voice.id }], renderOn: "server" });
    assert.match(cut.warnings[0]!, /its end is cut off/);
    const [latest] = (await call<{ jobs: { prompt: string; results: object[] }[] }>("list_generations", { limit: 1 })).jobs;
    assert.ok(latest && !("parentAssetIds" in latest));
    assert.match((await refused("delete_asset", { id: "st_1" })).hint!, /phone app/);
    assert.match((await refused("generate_video", { prompt: "x", referenceAssetIds: [picture.id], firstFrameAssetId: picture.id })).hint!, /not both/);
    // Renders still running would lose their database when the test ends.
    await s.services.runner.rendersDone();
});

test("get_topics gives what staff published, and prompts are ready to use", async () => {
    const { s, call, client } = await agent({ config: { admins: ["dev:boss0001"] } });
    assert.match((await call<{ next: string }>("get_topics")).next, /Nothing is published/);
    const publish = (body: unknown) => s.call("/v1/admin/feed", { method: "POST", user: "boss0001", body: JSON.stringify(body) });
    assert.equal((await publish({ kind: "trend", title: "Matcha at home", genre: "food" })).status, 201);
    assert.equal((await publish({ kind: "news", title: "A new model" })).status, 201);
    assert.deepEqual((await call<{ topics: { title: string }[] }>("get_topics", { genre: "food" })).topics.map((topic) => topic.title), ["Matcha at home"]);
    assert.match((await call<{ next: string }>("get_topics", { genre: "music" })).next, /without it/);

    const { prompts } = await client.listPrompts();
    assert.deepEqual(prompts.map((prompt) => prompt.name), agentPrompts({ cloud: true, local: false }).map((prompt) => prompt.name));
    const text = (await client.getPrompt({ name: "make_short", arguments: { idea: "why cats purr", seconds: "20" } })).messages[0]!.content as { text: string };
    assert.match(text.text, /why cats purr/);
    assert.match(text.text, /plan_video/);
    assert.match(text.text, /wait for my yes/);
    const budgeted = (await client.getPrompt({ name: "make_short", arguments: { idea: "why cats purr", budget: "80" } })).messages[0]!.content as { text: string };
    assert.match(budgeted.text, /at most 80 credits.*start without asking/, "a budget is the yes");
    assert.doesNotMatch(budgeted.text, /wait for my yes/);
});

test("prompts and the guide name only tools that exist where they are used", async () => {
    const { client } = await agent();
    const tools = new Set((await client.listTools()).tools.map((tool) => tool.name));
    const words = (text: string) => [...text.matchAll(/\b(?:get|list|make|render|update|save|draft|use|upload|add|view|generate|create|cancel|delete|estimate|transcribe|read|find|download|preview|remove|study)_[a-z_]+\b/g)].map((match) => match[0]);
    // Words in the guide with the same shape that aren't tools.
    const values = new Set<string>(["add_or_change", ...CANVAS_EDITS]);
    // A tool of the local agent may be named where the guide says that is what it takes.
    for (const topic of AGENT_GUIDE_TOPICS) for (const line of agentGuide(topic, "hosted").split("\n")) for (const word of words(line)) {
        if (!values.has(word) && !/local agent/.test(line)) assert.ok(tools.has(word), `the hosted guide's "${topic}" names ${word}, which isn't a hosted tool`);
    }
    for (const prompt of agentPrompts({ cloud: true, local: false })) for (const word of words(prompt.text(Object.fromEntries(prompt.args.map((arg) => [arg.name, "x"])), false))) assert.ok(tools.has(word), `${prompt.name} names ${word}`);
    for (const word of words(client.getInstructions()!)) assert.ok(tools.has(word), `the instructions name ${word}`);
});

test("every tool has a finished description and says what it changes", async () => {
    const { client } = await agent();
    const { tools } = await client.listTools();
    // A `${…}` in an ordinary string reaches assistants as it is: create_story once told them "at least ${STORY_LIMITS.minTargetSec} s".
    const unfilled = /\$\{|\bundefined\b|\bNaN\b|\[object /;
    for (const tool of tools) {
        assert.doesNotMatch(JSON.stringify(tool), unfilled, tool.name);
        assert.ok(tool.name.length <= 64 && tool.title && tool.description!.length < 2000, tool.name);
        assert.deepEqual(["readOnlyHint", "destructiveHint", "openWorldHint"].filter((hint) => typeof (tool.annotations as Record<string, unknown> | undefined)?.[hint] !== "boolean"), [], `${tool.name} leaves out hints`);
    }
    assert.match(tools.find((tool) => tool.name === "create_story")!.description!, /at least 5 s/);
    for (const text of [client.getInstructions()!, ...AGENT_GUIDE_TOPICS.map((topic) => agentGuide(topic, "hosted"))]) assert.doesNotMatch(text, unfilled);
});

test("tools can be read and answers understood by assistants that know only the basics", async () => {
    const { s } = await agent();
    const { secret } = await (await s.post("/v1/api-keys", { name: "Gemini" })).json() as { secret: string };
    // As Gemini's servers send it, whose documentation says that they pass on no structuredContent.
    const ask = async (method: string, params: Record<string, unknown> = {}) => (await (await s.app.request("http://api.test/mcp", {
        method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", "User-Agent": "Google", "MCP-Protocol-Version": "2025-06-18" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    })).json() as { result: Record<string, unknown> }).result;
    const { tools } = await ask("tools/list") as unknown as { tools: { name: string; inputSchema: object }[] };
    for (const tool of tools) assert.doesNotMatch(JSON.stringify(tool.inputSchema), /"\$(ref|defs)"|"definitions"/, `${tool.name} points to a part of its own schema`);
    const size = tools.reduce((sum, tool) => sum + JSON.stringify(tool.inputSchema).length, 0);
    assert.ok(size < 130_000, `${size} characters of inputs: every assistant reads them all`);
    for (const [name, args] of [["get_account", {}], ["list_models", {}], ["plan_video", short], ["get_video", { id: "pv_none" }]] as const) {
        const { content, structuredContent } = await ask("tools/call", { name, arguments: args }) as { content: { type: string; text: string }[]; structuredContent?: object };
        const text = JSON.parse(content[0]!.text) as object;
        if (structuredContent) assert.deepEqual(text, structuredContent, name);
        assert.ok("next" in text || "error" in text || Object.keys(text).length > 0, name);
    }
});

test("captions fit their clips, errors carry a hint, and stills are spread over a video", () => {
    const lengths = new Map([["v", 10]]);
    assert.deepEqual(clipCaptions([{ assetId: "v", startSec: 2, endSec: 5, caption: "one" }, { assetId: "p", durationSec: 4 }, { assetId: "p", durationSec: 2, caption: "three" }], lengths), [
        { text: "one", startSec: 0, endSec: 3 }, { text: "three", startSec: 7, endSec: 9 },
    ]);
    assert.deepEqual(clipCaptions([{ assetId: "unknown", caption: "x" }], lengths), []);
    assert.match(errorHint(new ApiError("RATE_LIMITED"), 4)!, /4 jobs at a time/);
    assert.equal(errorHint(new ApiError("UNAUTHENTICATED"), 4), undefined);
    assert.match(errorHint(new ApiError("VALIDATION_FAILED", { prompt: ["too_small"] }), 4)!, /missing/);
    const noRenderer = errorHint(new ApiError("MODEL_UNAVAILABLE", { renderOn: ["no_renderer"] }), 4)!;
    assert.match(noRenderer, /can't join videos now/);
    assert.doesNotMatch(noRenderer, /list_models/);
    assert.deepEqual([nearestShape(0.5625, ["16:9", "9:16", "1:1"]), nearestShape(0.8, ["16:9", "9:16", "1:1"]), nearestShape(1.5, ["1:1"])], ["9:16", "1:1", "1:1"]);
    assert.deepEqual(viewTimes(10, 2), [2.5, 7.5]);
    // Four words said in 2 of the 6 seconds the caption shows: the last is lit from the voice's end on, not before or after.
    const starts = (spokenSec?: number) => captionWordSpans({ text: "aaaa bbbb cccc dddd", startSec: 1, endSec: 7, spokenSec }).map((span) => [span.startSec, span.endSec]);
    assert.deepEqual([starts(2), starts().map(([from]) => from)], [[[1, 1.5], [1.5, 2], [2, 2.5], [2.5, 7]], [1, 2.5, 4, 5.5]]);
    assert.deepEqual(starts(12).at(-1), [7, 7], "a word the clip ends before is never lit");
});
