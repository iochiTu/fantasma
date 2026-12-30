import { test } from "node:test";
import assert from "node:assert/strict";
import { STORY_LIMITS, animaticPlan, apiErrorSchema, clipPrompt, keyframeTake, resolveScript, sheetPrompt, styleLine, storyRenderPlan, assetSchema, generationJobListSchema, generationJobResponseSchema, meResponseSchema, shotVoiceLine, storyBatchResponseSchema, storyDraftResponseSchema, storyListResponseSchema, storyOutlineDraftResponseSchema, storyShotsDraftResponseSchema, storyHasRunningTakes, storyResponseSchema, storySheetResponseSchema, storyTakeResponseSchema, type StoryRecord } from "@fantasmai/contracts";
import { createMockAdapter, createMockChatProvider, type ChatProvider, type ChatRequest } from "@fantasmai/model-gateway";
import { parseScript, parseShots, sceneCountFor, shotCountFor, StoryService } from "../src/stories.ts";
import type { Renderer, RenderInput } from "../src/render.ts";
import { fakeAdapter, GatewayError, quietLog, setup, type Setup } from "./helpers.ts";

/** A text provider that answers each request with the next of `replies`. */
function fakeChat(...replies: string[]): ChatProvider & { requests: ChatRequest[] } {
    const requests: ChatRequest[] = [];
    return {
        provider: "openrouter",
        mode: "live",
        requests,
        async complete(request) {
            requests.push(request);
            const content = replies[Math.min(requests.length - 1, replies.length - 1)];
            return { id: `gen-${requests.length}`, object: "chat.completion", model: request.model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1500, completion_tokens: 600 } };
        },
        async *stream() { throw new Error("not used"); },
    };
}

const mockChat = () => ({ openrouter: createMockChatProvider({ provider: "openrouter" }) });
const withVideo = (now: () => number) => ({ bfl: createMockAdapter({ provider: "bfl", now }), minimax: fakeAdapter("minimax", ["video"]) });

const json = (init: RequestInit & { user?: string }, body: unknown): RequestInit & { user?: string } => ({ ...init, body: JSON.stringify(body) });
const story = async (res: Response) => {
    assert.ok(res.ok, `${res.status} ${await res.clone().text()}`);
    return storyResponseSchema.parse(await res.json()).story;
};
const draft = async (res: Response) => {
    assert.equal(res.status, 200, await res.clone().text());
    return storyDraftResponseSchema.parse(await res.json());
};
const errorOf = async (res: Response) => apiErrorSchema.parse(await res.json()).error;
const create = (s: Setup, body: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
    s.call("/v1/stories", json({ method: "POST", headers }, { idea: "a fox who wants to touch the moon", ...body }));

test("stories are made, listed, read, renamed and deleted by their owner only", async () => {
    const s = setup({ chat: mockChat() });
    const created = await story(await create(s, { targetSec: 300, aspect: "9:16" }, { "Accept-Language": "es" }));
    assert.equal(created.version, 1);
    assert.equal(created.title, "");
    assert.equal(created.contentLocale, "es", "the script is written in the request's language unless the client says otherwise");
    assert.equal(created.step, "idea");
    assert.equal(created.projectId, null);
    assert.deepEqual(created.scenes, []);
    assert.equal(created.style.preset, "cinematic");

    const renamed = await story(await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, { version: 1, title: "El zorro", step: "cast" })));
    assert.equal(renamed.version, 2);
    assert.equal(renamed.title, "El zorro");
    assert.equal(renamed.step, "cast");

    const listed = storyListResponseSchema.parse(await (await s.call("/v1/stories")).json()).stories;
    assert.deepEqual(listed.map((item) => [item.id, item.title, item.targetSec, item.shotCount]), [[created.id, "El zorro", 300, 0]]);

    // Someone else sees nothing and can't touch it; an API key reads stories but can't change them (agents.test.ts).
    assert.equal(storyListResponseSchema.parse(await (await s.call("/v1/stories", { user: "bob00001" })).json()).stories.length, 0);
    assert.equal((await s.call(`/v1/stories/${created.id}`, { user: "bob00001" })).status, 404);
    assert.equal((await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH", user: "bob00001" }, { version: 2, title: "Mine" }))).status, 404);
    assert.equal((await s.call(`/v1/stories/${created.id}`, { method: "DELETE", user: "bob00001" })).status, 404);
    const key = await (await s.post("/v1/api-keys", { name: "agent" })).json() as { secret: string };
    assert.equal((await s.app.request("/v1/stories", { headers: { Authorization: `Bearer ${key.secret}` } })).status, 200);
    assert.equal((await s.app.request(`/v1/stories/${created.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${key.secret}` } })).status, 403);

    assert.equal((await s.call(`/v1/stories/${created.id}`, { method: "DELETE" })).status, 204);
    assert.equal((await s.call(`/v1/stories/${created.id}`)).status, 404);
});

test("a stale version is refused with STORY_CHANGED, in the request's language", async () => {
    const s = setup({ chat: mockChat() });
    const created = await story(await create(s));
    await story(await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, { version: 1, logline: "Phone edit" })));
    const res = await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH", headers: { "Accept-Language": "es" } }, { version: 1, logline: "Web edit" }));
    assert.equal(res.status, 409);
    const error = await errorOf(res);
    assert.equal(error.code, "STORY_CHANGED");
    assert.match(error.message, /historia/);
    assert.equal((await story(await s.call(`/v1/stories/${created.id}`))).logline, "Phone edit");

    // A draft with a stale version is refused before anything is spent.
    assert.equal((await errorOf(await s.post(`/v1/stories/${created.id}/script/draft`, { version: 1 }))).code, "STORY_CHANGED");
});

test("without a text provider, development drafts a free outline and free shots from the idea", async () => {
    const s = setup({ chat: mockChat() });
    const created = await story(await create(s, { targetSec: 180 }));
    const outlined = await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: 1 }));
    assert.equal(outlined.credits, 0);
    const script = outlined.story;
    assert.equal(script.version, 2);
    assert.equal(script.step, "script");
    assert.equal(script.title, "a fox who wants to touch the moon");
    assert.equal(script.scenes.length, sceneCountFor(180));
    assert.deepEqual(script.cast.map((character) => character.name), ["Mock hero"]);
    assert.ok(script.scenes.every((scene) => scene.shots.length === 0 && scene.targetSec === 36));

    const [first] = script.scenes;
    const shot = await draft(await s.post(`/v1/stories/${created.id}/scenes/${first.id}/shots/draft`, { version: 2 }));
    const shots = shot.story.scenes[0].shots;
    assert.equal(shots.length, shotCountFor(36));
    assert.ok(shots.every((item) => item.durationSec === 6 && item.characterIds[0] === script.cast[0].id));
    assert.deepEqual(shots.map((item) => item.order), [0, 1, 2, 3, 4, 5]);
    const [summary] = storyListResponseSchema.parse(await (await s.call("/v1/stories")).json()).stories;
    assert.deepEqual([summary.sceneCount, summary.shotCount, summary.durationSec], [5, 6, 36]);

    assert.equal((await s.post(`/v1/stories/${created.id}/scenes/sc_nope/shots/draft`, { version: 3 })).status, 404);
});

const scriptJson = JSON.stringify({
    title: "El zorro y la luna",
    logline: "Un zorro intenta tocar la luna.",
    cast: [{ name: "Rojo", description: "Un zorro rojo pequeño con una bufanda azul" }, { name: "Búho", description: "Un búho gris y viejo" }],
    locations: [{ name: "La madriguera", description: "Una madriguera bajo un roble, de noche" }, { name: "La colina", description: "Una colina nevada bajo la luna llena" }, { name: "" }],
    scenes: [
        { title: "La noche", summary: "Rojo mira la luna desde su madriguera.", targetSec: 20, location: "la madriguera" },
        { title: "La colina", summary: "Rojo sube la colina nevada; Búho le advierte.", targetSec: "lots", location: "La colina" },
        { title: "", summary: "untitled scenes are dropped" },
    ],
});

const shotsJson = JSON.stringify({
    shots: [
        { description: "Rojo asoma la cabeza de la madriguera", camera: "primer plano", durationSec: 5, characters: ["rojo"], dialogue: "", voiceover: "Cada noche miraba la luna.", transition: "cut" },
        { description: "La luna llena sobre el bosque nevado", camera: "plano general", durationSec: 30, characters: ["Nadie"], transition: "fade" },
        { description: "Búho observa desde una rama", camera: "contrapicado", durationSec: 7, characters: ["Búho", "Rojo"], dialogue: "Búho: No llegarás.", transition: "continue" },
    ],
});

test("the text model writes the outline, then each scene's shots, charged by tokens", async () => {
    const chat = fakeChat(scriptJson, shotsJson, scriptJson);
    const s = setup({ chat: { openrouter: chat }, adapters: withVideo });
    const created = await story(await create(s, { targetSec: 60 }, { "Accept-Language": "es" }));
    const outlined = await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: 1 }));
    assert.ok(outlined.credits > 0);
    const script = outlined.story;
    assert.equal(script.title, "El zorro y la luna");
    assert.equal(script.logline, "Un zorro intenta tocar la luna.");
    assert.deepEqual(script.cast.map((character) => character.name), ["Rojo", "Búho"]);
    assert.deepEqual(script.scenes.map((scene) => [scene.title, scene.targetSec]), [["La noche", 20], ["La colina", 30]], "a scene without a usable length gets an even share");
    assert.deepEqual(script.locations.map((location) => location.name), ["La madriguera", "La colina"], "nameless places are dropped");
    assert.deepEqual(script.scenes.map((scene) => scene.locationId), script.locations.map((location) => location.id), "scenes name their place, whatever its case");
    const [system] = chat.requests[0].messages;
    assert.match(String(system.content), /in Spanish/);
    assert.match(String(system.content), /About 2 scenes/);
    assert.deepEqual(chat.requests[0].response_format, { type: "json_object" });

    const [rojo, buho] = script.cast;
    const second = script.scenes[1];
    const shotted = await draft(await s.post(`/v1/stories/${created.id}/scenes/${second.id}/shots/draft`, { version: 2, note: "más primeros planos", videoModelId: "minimax-h3" }));
    assert.ok(shotted.credits > 0);
    const shots = shotted.story.scenes[1].shots;
    assert.deepEqual(shots.map((shot) => shot.durationSec), [6, 15, 8], "snapped to the video model's lengths");
    assert.deepEqual(shots.map((shot) => shot.characterIds), [[rojo.id], [], [buho.id, rojo.id]], "names become cast ids; unknown names are dropped");
    assert.deepEqual(shots.map((shot) => shot.transition), ["cut", "cut", "continue"]);
    assert.equal(shots[0].dialogue, undefined, "empty dialogue is none");
    assert.equal(shots[0].voiceover, "Cada noche miraba la luna.");
    const shotPrompt = String(chat.requests[1].messages[0].content);
    assert.match(shotPrompt, /scene 2, "La colina"/);
    assert.match(shotPrompt, /más primeros planos/);
    assert.match(shotPrompt, /- Rojo: Un zorro rojo/);
    assert.match(shotPrompt, /takes place here.*La colina: Una colina nevada/);
    assert.match(shotPrompt, /2\. La colina \[La colina\]/);

    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    assert.equal(me.credits.balance, 100 - outlined.credits - shotted.credits);

    // Drafting the outline again keeps the cast (and the title and logline the story now has) and replaces the scenes.
    const again = await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: 3 }));
    assert.deepEqual(again.story.cast.map((character) => character.id), [rojo.id, buho.id]);
    assert.deepEqual(again.story.locations.map((location) => location.id), script.locations.map((location) => location.id), "and the locations, matched by name");
    assert.deepEqual(again.story.scenes.map((scene) => scene.locationId), script.locations.map((location) => location.id));
    assert.match(String(chat.requests[2].messages[0].content), /locations already exist/);
    assert.ok(again.story.scenes.every((scene) => scene.shots.length === 0 && !script.scenes.some((old) => old.id === scene.id)));
    assert.match(String(chat.requests[2].messages[0].content), /cast is already chosen/);
});

test("a story the client keeps is drafted from the request and nothing is saved, charged like a stored one", async () => {
    const chat = fakeChat(scriptJson, shotsJson);
    const s = setup({ chat: { openrouter: chat }, adapters: withVideo });
    const kept = { idea: "a fox who wants to touch the moon", aspect: "9:16", targetSec: 60, contentLocale: "es", cast: [], locations: [{ id: "lo_den", name: "la madriguera", description: "Bajo un roble" }] };
    const res = await s.post("/v1/stories/drafts/script", { story: kept });
    assert.equal(res.status, 200, await res.clone().text());
    const outline = storyOutlineDraftResponseSchema.parse(await res.json());
    assert.ok(outline.credits > 0);
    assert.equal(outline.title, "El zorro y la luna");
    assert.deepEqual(outline.newCast.map((character) => character.name), ["Rojo", "Búho"]);
    assert.ok(outline.newCast.every((character) => character.id.startsWith("ch_")));
    assert.deepEqual(outline.newLocations.map((location) => location.name), ["La colina"], "a place the story has is matched by name, not added");
    assert.equal(outline.scenes[0].locationId, "lo_den");
    assert.equal(outline.scenes[1].locationId, outline.newLocations[0].id);
    assert.match(String(chat.requests[0].messages[0].content), /in Spanish/);
    assert.match(String(chat.requests[0].messages[0].content), /a 9:16 video story/);
    assert.equal(storyListResponseSchema.parse(await (await s.call("/v1/stories")).json()).stories.length, 0, "nothing is stored");

    const scenes = outline.scenes.map((scene, order) => ({ ...scene, order }));
    const cast = outline.newCast;
    const shotsRes = await s.post("/v1/stories/drafts/shots", { story: { ...kept, cast, locations: [...kept.locations, ...outline.newLocations], scenes }, sceneId: scenes[1].id, note: "más primeros planos", videoModelId: "minimax-h3" });
    assert.equal(shotsRes.status, 200, await shotsRes.clone().text());
    const drafted = storyShotsDraftResponseSchema.parse(await shotsRes.json());
    assert.ok(drafted.credits > 0);
    assert.deepEqual(drafted.shots.map((shot) => shot.durationSec), [6, 15, 8]);
    assert.deepEqual(drafted.shots.map((shot) => shot.characterIds), [[cast[0].id], [], [cast[1].id, cast[0].id]]);
    assert.ok(drafted.shots.every((shot) => shot.id.startsWith("sh_")));
    assert.match(String(chat.requests[1].messages[0].content), /scene 2, "La colina"/);
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    assert.equal(me.credits.balance, 100 - outline.credits - drafted.credits);

    assert.equal((await s.post("/v1/stories/drafts/shots", { story: { ...kept, scenes }, sceneId: "sc_nope" })).status, 404);
    assert.equal((await errorOf(await s.post("/v1/stories/drafts/script", { story: { ...kept, idea: "" } }))).code, "VALIDATION_FAILED");
});

test("unusable replies fail, and ideas, notes and drafts go through moderation", async () => {
    const prose = setup({ chat: { openrouter: fakeChat("Sure! Scene one: a fox…") } });
    const created = await story(await create(prose));
    assert.equal((await errorOf(await prose.post(`/v1/stories/${created.id}/script/draft`, { version: 1 }))).code, "PROVIDER_FAILED");
    assert.equal((await story(await prose.call(`/v1/stories/${created.id}`))).version, 1, "nothing was written");

    const moderator = { checkPrompt: async (text: string) => ({ allowed: !text.includes("forbidden") }) };
    const blockedIdea = setup({ chat: { openrouter: fakeChat(scriptJson) }, moderator });
    const bad = await story(await create(blockedIdea, { idea: "something forbidden" }));
    assert.equal((await errorOf(await blockedIdea.post(`/v1/stories/${bad.id}/script/draft`, { version: 1 }))).code, "MODERATION_BLOCKED");

    const blockedDraft = setup({ chat: { openrouter: fakeChat(scriptJson.replace("bufanda azul", "forbidden"), shotsJson) }, moderator });
    const fox = await story(await create(blockedDraft));
    assert.equal((await errorOf(await blockedDraft.post(`/v1/stories/${fox.id}/script/draft`, { version: 1 }))).code, "MODERATION_BLOCKED");

    const blockedNote = setup({ chat: { openrouter: fakeChat(scriptJson, shotsJson) }, moderator });
    const outlined = (await draft(await blockedNote.post(`/v1/stories/${(await story(await create(blockedNote))).id}/script/draft`, { version: 1 }))).story;
    const res = await blockedNote.post(`/v1/stories/${outlined.id}/scenes/${outlined.scenes[0].id}/shots/draft`, { version: 2, note: "make it forbidden" });
    assert.equal((await errorOf(res)).code, "MODERATION_BLOCKED");
});

test("an edited script keeps the ids it names, moves shots between scenes and deletes what it leaves out", async () => {
    const s = setup({ chat: mockChat() });
    const created = await story(await create(s, { targetSec: 120 }));
    let current: StoryRecord = (await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: 1 }))).story;
    for (const scene of current.scenes.slice(0, 2)) {
        current = (await draft(await s.post(`/v1/stories/${created.id}/scenes/${scene.id}/shots/draft`, { version: current.version }))).story;
    }
    const [a, b, c] = current.scenes;
    const hero = current.cast[0].id;
    const moved = a.shots[0];
    const other = await story(await create(s, {}, {}));
    const body = {
        version: current.version,
        scenes: [
            // b first now, with a's first shot moved into it and a brand-new shot.
            { id: b.id, title: "B, renamed", summary: b.summary, shots: [
                { id: moved.id, description: "moved here", durationSec: 4, characterIds: [hero, "ch_gone"], dialogue: "" },
                ...b.shots.map((shot) => ({ ...shot, takes: undefined })),
                { description: "a new shot", durationSec: 8, voiceover: "New line" },
            ] },
            { id: a.id, title: a.title, shots: a.shots.slice(1).map((shot) => ({ id: shot.id, description: shot.description, durationSec: shot.durationSec })) },
            // An id from another story (or made up) doesn't take anything over: it becomes a new scene.
            { id: other.id, title: "New scene" },
        ],
    };
    const edited = await story(await s.call(`/v1/stories/${created.id}/script`, json({ method: "PUT" }, body)));
    assert.equal(edited.version, current.version + 1);
    assert.deepEqual(edited.scenes.map((scene) => scene.title), ["B, renamed", a.title, "New scene"]);
    assert.deepEqual(edited.scenes.slice(0, 2).map((scene) => scene.id), [b.id, a.id]);
    assert.notEqual(edited.scenes[2].id, other.id);
    assert.ok(!edited.scenes.some((scene) => scene.id === c.id), "scenes left out are deleted");
    const [bShots, aShots] = [edited.scenes[0].shots, edited.scenes[1].shots];
    assert.equal(bShots[0].id, moved.id);
    assert.deepEqual(bShots[0].characterIds, [hero], "ids not in the cast are dropped");
    assert.equal(bShots[0].dialogue, undefined);
    assert.deepEqual(bShots.slice(1, -1).map((shot) => shot.id), b.shots.map((shot) => shot.id));
    assert.match(bShots.at(-1)!.id, /^sh_/);
    assert.deepEqual(aShots.map((shot) => shot.id), a.shots.slice(1).map((shot) => shot.id));
    assert.deepEqual(edited.scenes.flatMap((scene) => scene.shots.map((shot) => shot.order)), [...bShots.keys(), ...aShots.keys()]);

    // Taking a character out of the cast takes them out of the shots too.
    const recast = await story(await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, { version: edited.version, cast: [{ name: "Someone new" }] })));
    assert.notEqual(recast.cast[0].id, hero);
    assert.deepEqual(recast.scenes[0].shots[0].characterIds, []);

    const tooMany = { version: recast.version, scenes: Array.from({ length: 14 }, (_, index) => ({ title: `S${index}`, shots: Array.from({ length: 22 }, () => ({ description: "x", durationSec: 4 })) })) };
    assert.equal((await s.call(`/v1/stories/${created.id}/script`, json({ method: "PUT" }, tooMany))).status, 422);
});

test("scenes happen in locations: drafted, reused, switched, and saved together with new ones", async () => {
    const s = setup({ chat: mockChat() });
    const created = await story(await create(s, { targetSec: 180 }));
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    await s.services.store.createAsset({ id: "a_place", userId: me.user.id, kind: "image", contentType: "image/png", storageKey: `${me.user.id}/a_place.png`, bytes: 10, source: "upload", parentAssetIds: [] });
    const script = (await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: 1 }))).story;
    const [home, away] = script.locations;
    assert.deepEqual(script.locations.map((location) => location.name), ["Mock place 1", "Mock place 2"]);
    assert.deepEqual(script.scenes.map((scene) => scene.locationId), [home.id, home.id, home.id, away.id, away.id]);

    // The phone adds a place and moves a scene to it in one save; scenes may also share a place or have none.
    const scenes = script.scenes.map((scene) => ({ id: scene.id, title: scene.title, summary: scene.summary, locationId: scene.locationId }));
    scenes[1].locationId = "new_1";
    scenes[2].locationId = "lo_unknown";
    const saved = await story(await s.call(`/v1/stories/${created.id}/script`, json({ method: "PUT" }, {
        version: 2,
        locations: [{ id: home.id, name: "Home", description: "A burrow", refAssetIds: ["a_place"] }, { id: "new_1", name: "The moon" }],
        cast: [{ id: script.cast[0].id, name: "Hero", description: "A red fox", refAssetIds: ["a_place"] }],
        scenes,
    })));
    assert.deepEqual(saved.cast.map((character) => [character.id, character.name, character.refAssetIds]), [[script.cast[0].id, "Hero", ["a_place"]]], "the cast saves with the script");
    const [kept, moon] = saved.locations;
    assert.equal(kept.id, home.id, "a location the story has keeps its id");
    assert.deepEqual([kept.name, kept.refAssetIds], ["Home", ["a_place"]]);
    assert.match(moon.id, /^lo_/, "a new one gets a real id");
    assert.deepEqual(saved.scenes.map((scene) => scene.locationId), [home.id, moon.id, undefined, undefined, undefined], "unknown and removed places are dropped");

    // Renaming a location keeps its scenes; a removed one leaves them without a place.
    const renamed = await story(await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, { version: 3, locations: [{ id: moon.id, name: "The Moon" }] })));
    assert.deepEqual(renamed.scenes.map((scene) => scene.locationId), [undefined, moon.id, undefined, undefined, undefined]);
    const res = await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, { version: 4, locations: [{ name: "X", refAssetIds: ["a_someone_elses"] }] }));
    assert.deepEqual((await errorOf(res)).fields, { "locations.0.refAssetIds": ["not_found"] });

    // A reference image deleted from the library drops out of the story.
    const back = await story(await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, { version: 4, locations: [{ id: moon.id, name: "The Moon", refAssetIds: ["a_place"] }] })));
    assert.deepEqual(back.locations[0].refAssetIds, ["a_place"]);
    await s.services.database.query("DELETE FROM assets WHERE id = 'a_place'", []);
    assert.deepEqual((await story(await s.call(`/v1/stories/${created.id}`))).locations[0].refAssetIds, []);
});

test("reference images must be the user's own images", async () => {
    const s = setup({ chat: mockChat() });
    const created = await story(await create(s));
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    await s.services.store.createAsset({ id: "a_mine", userId: me.user.id, kind: "image", contentType: "image/png", storageKey: `${me.user.id}/a_mine.png`, bytes: 10, source: "upload", parentAssetIds: [] });
    const styled = await story(await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, { version: 1, style: { preset: "anime", refAssetIds: ["a_mine"] }, cast: [{ name: "Rojo", refAssetIds: ["a_mine"] }] })));
    assert.deepEqual(styled.style.refAssetIds, ["a_mine"]);
    assert.deepEqual(styled.cast[0].refAssetIds, ["a_mine"]);
    const res = await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, { version: 2, cast: [{ name: "Rojo", refAssetIds: ["a_someone_elses"] }] }));
    assert.deepEqual((await errorOf(res)).fields, { "cast.0.refAssetIds": ["not_found"] });
    assert.equal((await create(s, { targetSec: 5000 })).status, 422);
});

test("deleting the account deletes its stories", async () => {
    const s = setup({ chat: mockChat() });
    const created = await story(await create(s));
    await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: 1 }));
    assert.equal((await s.call("/v1/me", json({ method: "DELETE" }, { confirm: true }))).status, 200);
    const rows = await s.services.database.query("SELECT (SELECT count(*) FROM stories) AS stories, (SELECT count(*) FROM story_scenes) AS scenes", []);
    assert.deepEqual([Number(rows.rows[0].stories), Number(rows.rows[0].scenes)], [0, 0]);
});

test("outline and shot replies are tidied", () => {
    assert.equal(parseScript("no json here", 60), null);
    assert.equal(parseScript(JSON.stringify({ scenes: [] }), 60), null);
    const many = parseScript(JSON.stringify({ scenes: Array.from({ length: 40 }, (_, n) => ({ title: `S${n}`, targetSec: 9999 })) }), 600);
    assert.equal(many?.scenes.length, 30);
    assert.equal(many?.scenes[0].targetSec, STORY_LIMITS.maxTargetSec);
    const cast = [{ id: "ch_1", name: "Rojo", description: "", refAssetIds: [] }];
    assert.equal(parseShots(JSON.stringify({ shots: [{ description: "  " }] }), [6], cast), null);
    const shots = parseShots(JSON.stringify({ shots: [{ description: "x".repeat(2000), durationSec: "?", characters: [" ROJO ", "Rojo", 5] }] }), [4, 6, 8], cast);
    assert.equal(shots?.[0].description.length, 1000);
    assert.equal(shots?.[0].durationSec, 6);
    assert.deepEqual(shots?.[0].characterIds, ["ch_1"]);
    assert.deepEqual([sceneCountFor(30), sceneCountFor(600), shotCountFor(1), shotCountFor(1000)], [1, 15, 1, 24]);
    const record = { scenes: [], cast: [], locations: [] } as unknown as StoryRecord;
    const resolved = resolveScript(record, [{ id: "x", title: "T", summary: "", shots: [{ id: "x", description: "d", camera: "", durationSec: 4, characterIds: [], transition: "cut" }] }]);
    assert.notEqual(resolved[0].id, resolved[0].shots[0].id, "unknown ids are replaced, never reused");
});

/** A PNG signature and IHDR header: enough to be stored as an image. */
function png(width = 64, height = 64) {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
}

test("reference sheets: generated as takes, picked as reference images, locked", async () => {
    const s = setup({ chat: mockChat() });
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    const photo = assetSchema.parse((await (await s.call("/v1/assets", { method: "POST", body: png(), headers: { "Content-Type": "application/octet-stream" } })).json()).asset);
    const created = await story(await create(s, { aspect: "9:16" }));
    const drafted = (await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: created.version }))).story;
    const hero = drafted.cast[0];
    assert.equal(hero.locked, false);
    assert.deepEqual(hero.takes, []);
    const styled = await story(await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, {
        version: drafted.version, style: { ...drafted.style, palette: "teal and orange", negative: "blurry" },
        cast: [{ id: hero.id, name: hero.name, description: "A small red fox", refAssetIds: [photo.id] }],
    })));

    const sheet = (body: Record<string, unknown>, user?: string) => s.post(`/v1/stories/${created.id}/sheets`, body, user);
    const res = await sheet({ target: "character", targetId: hero.id, note: "a red scarf" });
    assert.equal(res.status, 202, await res.clone().text());
    const started = storySheetResponseSchema.parse(await res.json());
    assert.equal(started.story.version, styled.version, "a sheet doesn't change the story");
    const take = started.story.cast[0].takes[0];
    assert.deepEqual([take.id, take.selected, take.credits, take.modelId], [started.takeId, false, 8, "flux-2-pro"]);
    assert.ok(take.status === "queued" || take.status === "running");

    // The job draws the character three ways, from the look, the photo and the style; characters are 16:9.
    const [job] = await s.services.store.listJobs(me.user.id, 10);
    assert.deepEqual(job.parentAssetIds, [photo.id]);
    assert.equal(job.request.kind === "image" && job.request.aspectRatio, "16:9");
    for (const part of ["Character reference sheet", "Mock hero: A small red fox", "teal and orange", "Also: a red scarf", "Avoid: blurry", "as in the reference images"]) {
        assert.ok(job.prompt.includes(part), `${part} in ${job.prompt}`);
    }
    await s.advance(1000);
    await s.advance(1000);
    const done = await story(await s.call(`/v1/stories/${created.id}`));
    const finished = done.cast[0].takes[0];
    assert.equal(finished.status, "succeeded");
    assert.ok(finished.assetId);
    assert.equal(generationJobResponseSchema.parse(await (await s.call(`/v1/generations/${job.id}`)).json()).job.results[0].id, finished.assetId);

    // Picking it adds its image to the references; locking stops more sheets, and a script save keeps the lock.
    const picked = await story(await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, {
        version: done.version, cast: [{ id: hero.id, name: hero.name, description: "A small red fox", refAssetIds: [photo.id, finished.assetId], locked: true }],
    })));
    assert.equal(picked.cast[0].locked, true);
    assert.equal(picked.cast[0].takes[0].selected, true);
    const locked = await sheet({ target: "character", targetId: hero.id });
    assert.equal(locked.status, 422);
    assert.deepEqual((await errorOf(locked)).fields, { targetId: ["locked"] });
    const saved = await story(await s.call(`/v1/stories/${created.id}/script`, json({ method: "PUT" }, {
        version: picked.version, cast: [{ id: hero.id, name: hero.name, description: "A small red fox", refAssetIds: [photo.id, finished.assetId] }],
        scenes: picked.scenes.map((scene) => ({ id: scene.id, title: scene.title, summary: scene.summary, locationId: scene.locationId })),
    })));
    assert.equal(saved.cast[0].locked, true);
    assert.equal(saved.cast[0].takes.length, 1, "takes are kept beside the cast, not in it");

    // A place is drawn empty, framed like the story; unknown targets and other people's stories are not found.
    const place = saved.locations[0];
    assert.equal((await sheet({ target: "location", targetId: place.id })).status, 202);
    const [placeJob] = await s.services.store.listJobs(me.user.id, 10);
    assert.equal(placeJob.request.kind === "image" && placeJob.request.aspectRatio, "9:16");
    assert.ok(placeJob.prompt.includes("no people") && placeJob.prompt.includes(`Place: ${place.name}`));
    assert.deepEqual(placeJob.parentAssetIds, []);
    assert.equal((await sheet({ target: "location", targetId: hero.id })).status, 404);
    assert.equal((await sheet({ target: "character", targetId: hero.id }, "bob00001")).status, 404);
    assert.equal((await sheet({ target: "scene", targetId: hero.id })).status, 422);

    // Deleting the sheet's image takes it out of the references and the takes.
    assert.equal((await s.call(`/v1/assets/${finished.assetId}`, { method: "DELETE" })).status, 204);
    const after = await story(await s.call(`/v1/stories/${created.id}`));
    assert.deepEqual(after.cast[0].refAssetIds, [photo.id]);
    assert.deepEqual(after.cast[0].takes, []);
});

test("sheet prompts follow the style bible", () => {
    assert.equal(styleLine({ preset: "anime", palette: "", lighting: "dusk", lens: "", negative: "", refAssetIds: [] }), "anime film, clean line art, cel shading, painted backgrounds; lighting: dusk");
    assert.equal(styleLine({ preset: "paper cut-out", palette: "pastel", lighting: "", lens: "", negative: "", refAssetIds: [] }), "paper cut-out; palette: pastel");
    const record = { style: { preset: "cinematic", palette: "", lighting: "", lens: "", negative: "", refAssetIds: [] } } as unknown as StoryRecord;
    const prompt = sheetPrompt(record, "character", { name: "Rojo", description: "" }, { withRefs: false });
    assert.ok(prompt.includes("Character: Rojo: Rojo"));
    assert.ok(!prompt.includes("reference images") && !prompt.includes("Avoid"));
});

test("keyframes: drawn from the shot, its cast, place and style; the newest is used until one is picked", async () => {
    const s = setup({ chat: mockChat() });
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    const upload = async () => assetSchema.parse((await (await s.call("/v1/assets", { method: "POST", body: png(), headers: { "Content-Type": "application/octet-stream" } })).json()).asset).id;
    const [face, side, room, look] = [await upload(), await upload(), await upload(), await upload()];
    const created = await story(await create(s, { aspect: "9:16", targetSec: 60 }));
    const outlined = (await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: created.version }))).story;
    const scene = outlined.scenes[0];
    const shotted = (await draft(await s.post(`/v1/stories/${created.id}/scenes/${scene.id}/shots/draft`, { version: outlined.version }))).story;
    const hero = shotted.cast[0];
    const place = shotted.locations.find((location) => location.id === scene.locationId)!;
    const ready = await story(await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, {
        version: shotted.version, style: { ...shotted.style, refAssetIds: [look] },
        cast: [{ id: hero.id, name: hero.name, description: "A small red fox", refAssetIds: [face, side] }],
        locations: shotted.locations.map((location) => ({ id: location.id, name: location.name, description: location.description, refAssetIds: location.id === place.id ? [room] : [] })),
    })));
    const shot = ready.scenes[0].shots[0];
    assert.deepEqual(shot.characterIds, [hero.id]);
    assert.equal(shot.keyframeAssetId, undefined);

    const keyframe = (shotId: string, body: Record<string, unknown> = {}, user?: string) => s.post(`/v1/stories/${created.id}/shots/${shotId}/keyframes`, body, user);
    const res = await keyframe(shot.id, { note: "low sun" });
    assert.equal(res.status, 202, await res.clone().text());
    const started = storyTakeResponseSchema.parse(await res.json());
    assert.equal(started.story.version, ready.version, "a keyframe doesn't change the story");
    assert.equal(started.story.scenes[0].shots[0].takes[0].id, started.takeId);
    assert.ok(storyHasRunningTakes(started.story));

    // One image of each reference first (character, place, style), then the rest; framed like the story.
    const [job] = await s.services.store.listJobs(me.user.id, 10);
    assert.deepEqual(job.parentAssetIds, [face, room, look, side]);
    assert.equal(job.request.kind === "image" && job.request.aspectRatio, "9:16");
    for (const part of ["Keyframe for a shot", `Shot: ${shot.description}`, `Camera: ${shot.camera}`, `Place: ${place.name} (reference image 2): ${place.description}`,
        `Characters: ${hero.name} (reference images 1, 4): A small red fox`, "Also: low sun", "No text", "as in their own reference images", "as in reference image 3: only the style"]) {
        assert.ok(job.prompt.includes(part), `${part} in ${job.prompt}`);
    }
    await s.advance(1000);
    await s.advance(1000);
    const first = (await story(await s.call(`/v1/stories/${created.id}`))).scenes[0].shots[0];
    assert.equal(first.takes[0].status, "succeeded");
    assert.equal(first.keyframeAssetId, first.takes[0].assetId, "the only keyframe is used without picking");
    assert.equal(first.takes[0].selected, true);

    // A newer one takes over until one is picked; a pick changes the story (and needs its version).
    await keyframe(shot.id);
    await s.advance(1000);
    await s.advance(1000);
    const two = await story(await s.call(`/v1/stories/${created.id}`));
    const [newer, older] = two.scenes[0].shots[0].takes;
    assert.equal(two.scenes[0].shots[0].keyframeAssetId, newer.assetId);
    const pick = (shotId: string, body: Record<string, unknown>, user?: string) => s.call(`/v1/stories/${created.id}/shots/${shotId}`, json({ method: "PATCH", user }, body));
    const picked = await story(await pick(shot.id, { version: two.version, keyframeAssetId: older.assetId }));
    assert.equal(picked.version, two.version + 1);
    assert.equal(picked.scenes[0].shots[0].keyframeAssetId, older.assetId);
    assert.deepEqual(picked.scenes[0].shots[0].takes.map((take) => take.selected), [false, true]);
    assert.equal((await errorOf(await pick(shot.id, { version: two.version, keyframeAssetId: newer.assetId }))).code, "STORY_CHANGED");
    assert.equal((await pick("sh_nope", { version: picked.version, keyframeAssetId: newer.assetId })).status, 404);
    assert.equal((await pick(shot.id, { version: picked.version, keyframeAssetId: "a_nope" })).status, 422);
    assert.equal((await pick(shot.id, { version: picked.version, keyframeAssetId: newer.assetId }, "bob00001")).status, 404);
    assert.equal((await keyframe("sh_nope")).status, 404);
    assert.equal((await keyframe(shot.id, {}, "bob00001")).status, 404);

    // Saving the script keeps the pick; deleting the picked image falls back to the newest keyframe.
    const saved = await story(await s.call(`/v1/stories/${created.id}/script`, json({ method: "PUT" }, {
        version: picked.version,
        scenes: picked.scenes.map((entry) => ({ id: entry.id, title: entry.title, summary: entry.summary, locationId: entry.locationId, shots: entry.shots.map((item) => ({
            id: item.id, description: `${item.description}!`, camera: item.camera, durationSec: item.durationSec, characterIds: item.characterIds, transition: item.transition,
        })) })),
    })));
    assert.equal(saved.scenes[0].shots[0].keyframeAssetId, older.assetId);
    assert.equal((await s.call(`/v1/assets/${older.assetId}`, { method: "DELETE" })).status, 204);
    const after = (await story(await s.call(`/v1/stories/${created.id}`))).scenes[0].shots[0];
    assert.equal(after.keyframeAssetId, newer.assetId);
    assert.deepEqual(after.takes.map((take) => take.id), [newer.id]);
});

test("voice lines and the animatic: each shot's line read aloud, then keyframes and lines rendered together", async () => {
    const renders: RenderInput[] = [];
    let captions = true;
    const renderer: Renderer = {
        maxConcurrent: 1,
        get captions() { return captions; },
        async render(input) {
            renders.push(input);
            return { bytes: new Uint8Array([7, 7]), width: 1280, height: 720, durationSec: 9.6 };
        },
    };
    const speech = (now: () => number) => createMockAdapter({ provider: "minimax-speech", kinds: ["audio"], delayMs: 1000, now });
    const s = setup({ chat: mockChat(), renderer, adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 1000, now }), "minimax-speech": speech(now) }) });
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    const created = await story(await create(s, { targetSec: 60, contentLocale: "es" }));
    const outlined = (await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: created.version }))).story;
    const scene = outlined.scenes[0];
    const shotted = (await draft(await s.post(`/v1/stories/${created.id}/scenes/${scene.id}/shots/draft`, { version: outlined.version }))).story;
    const shots = shotted.scenes[0].shots;
    assert.ok(shots.length >= 2);
    const [first, second] = shots;

    // A line: the voiceover, then the dialogue without the speaker's name. A shot without one can't be read.
    const lined = await story(await s.call(`/v1/stories/${created.id}/script`, json({ method: "PUT" }, {
        version: shotted.version,
        scenes: shotted.scenes.map((entry) => ({ id: entry.id, title: entry.title, summary: entry.summary, locationId: entry.locationId, shots: entry.shots.map((item, index) => ({
            id: item.id, description: item.description, camera: item.camera, durationSec: item.durationSec, characterIds: item.characterIds, transition: item.transition,
            ...(index === 0 ? { voiceover: "La noche cae.", dialogue: "Rojo: ¡Mira!" } : index === 1 ? {} : { voiceover: item.voiceover }),
        })) })),
    })));
    const voice = (shotId: string, user?: string) => s.post(`/v1/stories/${created.id}/shots/${shotId}/voice`, {}, user);
    assert.deepEqual((await errorOf(await voice(second.id))).fields, { shotId: ["no_line"] });
    assert.equal((await voice("sh_nope")).status, 404);
    assert.equal((await voice(first.id, "bob00001")).status, 404);

    const res = await voice(first.id);
    assert.equal(res.status, 202, await res.clone().text());
    const started = storyTakeResponseSchema.parse(await res.json());
    assert.equal(started.story.version, lined.version, "a voice line doesn't change the story");
    assert.equal(started.story.scenes[0].shots[0].voiceTakes[0].id, started.takeId);
    assert.ok(storyHasRunningTakes(started.story));
    const [job] = await s.services.store.listJobs(me.user.id, 1);
    assert.equal(job.kind, "audio");
    assert.deepEqual(job.request, { kind: "audio", modelId: "minimax-speech", text: "La noche cae. ¡Mira!", voice: "calm-woman", language: "es" });
    assert.equal(job.heldCredits, 1, "20 characters at 15 credits per 1,000, rounded up");
    await s.advance(1000);
    await s.advance(1000);
    const spoken = (await story(await s.call(`/v1/stories/${created.id}`))).scenes[0].shots[0];
    assert.equal(spoken.voiceTakes[0].status, "succeeded");
    assert.equal(spoken.voiceTakes[0].kind, "audio");
    assert.equal(spoken.voiceAssetId, spoken.voiceTakes[0].assetId);
    assert.equal(spoken.voiceTakes[0].selected, true);
    assert.equal(spoken.voiceSec, 1.3, "the mock reads 15 characters a second");
    const file = assetSchema.parse((await (await s.call(`/v1/assets/${spoken.voiceAssetId}`)).json()).asset);
    assert.deepEqual([file.kind, file.contentType], ["audio", "audio/wav"]);

    // Another voice for the story: the line must be read again.
    const revoiced = await story(await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, { version: lined.version, style: { ...lined.style, voice: "deep-man" } })));
    assert.equal(revoiced.style.voice, "deep-man");
    assert.equal(revoiced.scenes[0].shots[0].voiceAssetId, undefined);
    assert.equal(revoiced.scenes[0].shots[0].voiceTakes[0].selected, false);
    await voice(first.id);
    const [revoicedJob] = await s.services.store.listJobs(me.user.id, 1);
    assert.equal(revoicedJob.request.kind === "audio" && revoicedJob.request.voice, "deep-man");
    await s.advance(1000);
    await s.advance(1000);

    // The animatic needs a keyframe; shots without one are left out.
    const animatic = (body: Record<string, unknown> = {}) => s.post(`/v1/stories/${created.id}/animatic`, body);
    assert.deepEqual((await errorOf(await animatic())).fields, { scenes: ["no_keyframes"] });
    await s.post(`/v1/stories/${created.id}/shots/${first.id}/keyframes`, {});
    await s.post(`/v1/stories/${created.id}/shots/${second.id}/keyframes`, {});
    await s.advance(1000);
    await s.advance(1000);
    const ready = await story(await s.call(`/v1/stories/${created.id}`));
    const plan = animaticPlan(ready)!;
    const rendered = await animatic();
    assert.equal(rendered.status, 202, await rendered.clone().text());
    const withAnimatic = storyTakeResponseSchema.parse(await rendered.json()).story;
    assert.ok(["queued", "running"].includes(withAnimatic.animatic?.status ?? ""), "the runner may have started it already");
    const [renderJob] = await s.services.store.listJobs(me.user.id, 1);
    assert.equal(renderJob.kind, "render");
    assert.equal(renderJob.heldCredits, plan.serverCredits, "made on the server");
    const request = renderJob.request.kind === "render" ? renderJob.request : undefined;
    const [one, two] = ready.scenes[0].shots;
    assert.deepEqual(request?.clips.slice(0, 2), [
        { assetId: one.keyframeAssetId, durationSec: one.durationSec, motion: "zoom_in", voiceAssetId: one.voiceAssetId },
        { assetId: two.keyframeAssetId, durationSec: two.durationSec, motion: "zoom_in" },
    ]);
    assert.equal(request?.clips.length, 2, `${plan.skipped} shots without keyframes are left out`);
    assert.deepEqual(request?.captions, [{ text: "La noche cae. ¡Mira!", startSec: 0, endSec: one.durationSec, spokenSec: 1.3 }]);
    assert.equal(request?.aspectRatio, ready.aspect);

    await s.advance();
    await s.services.runner.rendersDone();
    const done = await story(await s.call(`/v1/stories/${created.id}`));
    assert.equal(done.animatic?.status, "succeeded");
    assert.equal(done.animatic?.kind, "video");
    assert.ok(done.animatic?.assetId);
    assert.ok(!storyHasRunningTakes(done));
    assert.equal(renders[0].assets.get(one.voiceAssetId!)?.kind, "audio");

    // Without caption support (FFmpeg without libass) the animatic is still made, without captions.
    captions = false;
    const again = await animatic();
    assert.equal(again.status, 202, await again.clone().text());
    await s.advance();
    await s.services.runner.rendersDone();
    assert.equal(renders.length, 2);
    assert.deepEqual(renders[1].request.captions, []);
});

test("clips: animated from the keyframe, picked, let go with the keyframe, and rendered into the story", async () => {
    const renders: RenderInput[] = [];
    const renderer: Renderer = {
        maxConcurrent: 1,
        captions: true,
        async render(input) {
            renders.push(input);
            return { bytes: new Uint8Array([7, 7]), width: 1280, height: 720, durationSec: 12 };
        },
    };
    const s = setup({
        chat: mockChat(), renderer,
        adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 1000, now }), minimax: createMockAdapter({ provider: "minimax", kinds: ["video"], delayMs: 1000, now }) }),
    });
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    await s.services.store.grantCredits(me.user.id, 1000, "adjustment");
    const created = await story(await create(s, { targetSec: 60, aspect: "9:16" }));
    const outlined = (await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: created.version }))).story;
    const scene = outlined.scenes[0];
    const shotted = (await draft(await s.post(`/v1/stories/${created.id}/scenes/${scene.id}/shots/draft`, { version: outlined.version, videoModelId: "minimax-h3" }))).story;
    const [first, second] = shotted.scenes[0].shots;
    const read = async () => story(await s.call(`/v1/stories/${created.id}`));
    const settle = async () => { await s.advance(1000); await s.advance(1000); };

    // A clip starts from the shot's keyframe.
    const clip = (shotId: string, body: Record<string, unknown> = {}, user?: string) => s.post(`/v1/stories/${created.id}/shots/${shotId}/clip`, body, user);
    assert.deepEqual((await errorOf(await clip(first.id))).fields, { shotId: ["no_keyframe"] });
    assert.equal((await clip("sh_nope")).status, 404);
    await s.post(`/v1/stories/${created.id}/shots/${first.id}/keyframes`, {});
    await s.post(`/v1/stories/${created.id}/shots/${second.id}/keyframes`, {});
    await settle();
    const keyed = await read();
    const keyframe = keyed.scenes[0].shots[0].keyframeAssetId!;
    assert.equal((await clip(first.id, {}, "bob00001")).status, 404);

    const res = await clip(first.id, { note: "wind in the grass" });
    assert.equal(res.status, 202, await res.clone().text());
    const started = storyTakeResponseSchema.parse(await res.json());
    assert.equal(started.story.version, keyed.version, "a clip doesn't change the story");
    assert.equal(started.story.scenes[0].shots[0].clipTakes[0].id, started.takeId);
    assert.ok(storyHasRunningTakes(started.story));
    const [job] = await s.services.store.listJobs(me.user.id, 1);
    assert.equal(job.kind, "video");
    const request = job.request.kind === "video" ? job.request : undefined;
    assert.deepEqual([request?.modelId, request?.firstFrameAssetId, request?.durationSec, request?.resolution, request?.aspectRatio, request?.generateAudio],
        ["minimax-h3", keyframe, first.durationSec, "768p", "9:16", false]);
    assert.equal(job.heldCredits, 12 * first.durationSec, "12 credits a second at 768p");
    for (const part of [`Action: ${first.description}`, "first frame", "Also: wind in the grass", "No one speaks"]) assert.ok(job.prompt.includes(part), `${part} in ${job.prompt}`);
    await settle();
    const made = (await read()).scenes[0].shots[0];
    assert.equal(made.clipTakes[0].status, "succeeded");
    assert.equal(made.clipTakes[0].kind, "video");
    assert.equal(made.clipAssetId, made.clipTakes[0].assetId, "the only clip is used without picking");
    assert.equal(made.clipSec, 2, "the clip's real length (the mock's file is 2 s), not the length asked for");
    assert.equal(made.clipTakes[0].selected, true);

    // A newer clip takes over until one is picked; only the user's videos can be picked.
    const another = await clip(first.id);
    assert.equal(another.status, 202, await another.clone().text());
    await settle();
    const two = await read();
    const [newer, older] = two.scenes[0].shots[0].clipTakes;
    assert.equal(two.scenes[0].shots[0].clipAssetId, newer.assetId);
    const pick = (body: Record<string, unknown>) => s.call(`/v1/stories/${created.id}/shots/${first.id}`, json({ method: "PATCH" }, body));
    const picked = await story(await pick({ version: two.version, clipAssetId: older.assetId }));
    assert.equal(picked.scenes[0].shots[0].clipAssetId, older.assetId);
    assert.deepEqual(picked.scenes[0].shots[0].clipTakes.map((take) => take.selected), [false, true]);
    assert.equal(picked.scenes[0].shots[0].keyframeAssetId, keyframe, "picking a clip leaves the keyframe");
    assert.equal((await pick({ version: picked.version, clipAssetId: keyframe })).status, 422, "an image isn't a clip");
    assert.equal((await pick({ version: picked.version })).status, 422);

    // Another keyframe lets go of the clip (it started from the old one); picking the old keyframe back brings its newest clip.
    await s.post(`/v1/stories/${created.id}/shots/${first.id}/keyframes`, {});
    await settle();
    const rekeyed = await read();
    const fresh = rekeyed.scenes[0].shots[0];
    assert.notEqual(fresh.keyframeAssetId, keyframe);
    assert.equal(fresh.clipAssetId, older.assetId, "a picked clip stays while the keyframe isn't picked");
    const moved = await story(await pick({ version: rekeyed.version, keyframeAssetId: fresh.keyframeAssetId }));
    assert.equal(moved.scenes[0].shots[0].clipAssetId, undefined);
    const back = await story(await pick({ version: moved.version, keyframeAssetId: keyframe }));
    assert.equal(back.scenes[0].shots[0].clipAssetId, newer.assetId);

    // The render plays clips where there are some and held keyframes elsewhere.
    const plan = storyRenderPlan(back)!;
    assert.deepEqual([plan.clips, plan.skipped], [1, back.scenes.flatMap((item) => item.shots).length - 2]);
    const rendered = await s.post(`/v1/stories/${created.id}/render`, {});
    assert.equal(rendered.status, 202, await rendered.clone().text());
    const withRender = storyTakeResponseSchema.parse(await rendered.json()).story;
    assert.ok(["queued", "running"].includes(withRender.render?.status ?? ""));
    assert.equal(withRender.animatic, undefined, "a render isn't the animatic");
    const [renderJob] = await s.services.store.listJobs(me.user.id, 1);
    const renderRequest = renderJob.request.kind === "render" ? renderJob.request : undefined;
    assert.deepEqual(renderRequest?.clips, [
        { assetId: newer.assetId },
        { assetId: back.scenes[0].shots[1].keyframeAssetId, durationSec: second.durationSec, motion: "zoom_in" },
    ]);
    assert.equal(renderJob.heldCredits, plan.serverCredits, "made on the server");
    await s.advance();
    await s.services.runner.rendersDone();
    const done = await read();
    assert.equal(done.render?.status, "succeeded");
    assert.ok(done.render?.assetId);
    assert.ok(!storyHasRunningTakes(done));
    assert.equal(renders[0].assets.get(newer.assetId!)?.kind, "video");

    const empty = await story(await create(s));
    assert.deepEqual((await errorOf(await s.post(`/v1/stories/${empty.id}/render`, {}))).fields, { scenes: ["no_keyframes"] });
});

test("finishing: a continue shot starts from the last frame of the clip before it; crossfades, music and spent credits", async () => {
    const renders: RenderInput[] = [];
    const frames: number[] = [];
    const renderer: Renderer = {
        maxConcurrent: 1,
        captions: true,
        async render(input) {
            renders.push(input);
            return { bytes: new Uint8Array([7, 7]), width: 720, height: 1280, durationSec: 9 };
        },
        async lastFrame(bytes) {
            frames.push(bytes.length);
            return { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), width: 144, height: 256 };
        },
    };
    const s = setup({
        chat: mockChat(), renderer,
        adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 1000, now }), minimax: createMockAdapter({ provider: "minimax", kinds: ["video"], delayMs: 1000, now }) }),
    });
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    await s.services.store.grantCredits(me.user.id, 1000, "adjustment");
    const created = await story(await create(s, { targetSec: 60, aspect: "9:16" }));
    const outlined = (await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: created.version }))).story;
    const shotted = (await draft(await s.post(`/v1/stories/${created.id}/scenes/${outlined.scenes[0].id}/shots/draft`, { version: outlined.version, videoModelId: "minimax-h3" }))).story;
    // The second shot picks up where the first ends; the third dissolves in.
    const transitions = ["cut", "continue", "crossfade"];
    const scripted = await story(await s.call(`/v1/stories/${created.id}/script`, json({ method: "PUT" }, {
        version: shotted.version,
        scenes: shotted.scenes.map((scene) => ({
            id: scene.id, title: scene.title, summary: scene.summary, locationId: scene.locationId,
            shots: scene.shots.map((shot, index) => ({
                id: shot.id, description: shot.description, camera: shot.camera, durationSec: shot.durationSec, characterIds: shot.characterIds,
                transition: scene === shotted.scenes[0] ? transitions[index] ?? "cut" : "cut",
            })),
        })),
    })));
    const [first, second, third] = scripted.scenes[0].shots;
    assert.deepEqual([first.transition, second.transition, third.transition], ["cut", "continue", "crossfade"]);
    const read = async () => story(await s.call(`/v1/stories/${created.id}`));
    const settle = async () => { await s.advance(1000); await s.advance(1000); };
    const clip = (shotId: string) => s.post(`/v1/stories/${created.id}/shots/${shotId}/clip`, {});

    await s.post(`/v1/stories/${created.id}/shots/${first.id}/keyframes`, {});
    await s.post(`/v1/stories/${created.id}/shots/${third.id}/keyframes`, {});
    await settle();
    // Until the shot before has a clip, a continue shot needs its own keyframe.
    assert.deepEqual((await errorOf(await clip(second.id))).fields, { shotId: ["no_keyframe"] });
    assert.equal((await clip(first.id)).status, 202);
    await settle();
    const before = await read();
    const firstClip = before.scenes[0].shots[0].clipAssetId!;
    assert.ok(firstClip);

    const res = await clip(second.id);
    assert.equal(res.status, 202, await res.clone().text());
    const started = storyTakeResponseSchema.parse(await res.json()).story;
    const frame = started.scenes[0].shots[1].keyframeAssetId!;
    assert.ok(frame, "the last frame became the shot's keyframe");
    assert.equal(started.version, before.version + 1, "picked like any keyframe");
    const [asset] = await s.services.store.assetsByIds(me.user.id, [frame]);
    assert.deepEqual([asset.kind, asset.contentType, asset.width, asset.height, asset.modelId, asset.parentAssetIds], ["image", "image/jpeg", 144, 256, "last-frame", [firstClip]]);
    const [job] = await s.services.store.listJobs(me.user.id, 1);
    assert.equal(job.request.kind === "video" ? job.request.firstFrameAssetId : undefined, frame);
    assert.equal(frames.length, 1);
    await settle();
    const continued = await read();
    assert.ok(continued.scenes[0].shots[1].clipAssetId, "its clip counts: it starts from the shot's keyframe");
    // Another try reuses the frame.
    const again = storyTakeResponseSchema.parse(await (await clip(second.id)).json()).story;
    assert.equal(again.version, continued.version);
    assert.equal(frames.length, 1, "the last frame is read once per clip");
    await settle();

    // Music: the user's own audio, ducked under the lines; a deleted file drops out.
    const upload = await s.call("/v1/assets", { method: "POST", body: new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0xff, 0xfb]), headers: { "Content-Type": "application/octet-stream" } });
    const music = assetSchema.parse((await upload.json()).asset);
    const current = await read();
    const patch = (style: Record<string, unknown>) => s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, { version: current.version, style: { ...current.style, ...style } }));
    assert.deepEqual((await errorOf(await patch({ musicAssetId: frame }))).fields, { "style.musicAssetId": ["not_found"] }, "an image isn't music");
    const scored = await story(await patch({ musicAssetId: music.id }));
    assert.equal(scored.style.musicAssetId, music.id);

    // Credits so far: every finished take, including the ones the lists no longer show as the newest.
    const finished = [...scored.scenes.flatMap((scene) => scene.shots).flatMap((shot) => [...shot.takes, ...shot.clipTakes])].filter((take) => take.status === "succeeded");
    assert.equal(scored.spentCredits, finished.reduce((sum, take) => sum + take.credits, 0));
    assert.ok(scored.spentCredits > 0);

    const plan = storyRenderPlan(scored)!;
    assert.equal(plan.music, true);
    assert.deepEqual(plan.request.music, { assetId: music.id, volume: 0.35, duck: true });
    assert.deepEqual(plan.request.clips?.map((item) => item.crossfade ?? false), [false, false, true]);
    assert.equal(plan.durationSec, 2 + 2 + third.durationSec - 0.5, "the crossfade overlaps the second clip and the third shot");
    const rendered = await s.post(`/v1/stories/${created.id}/render`, { resolution: "1080p" });
    assert.equal(rendered.status, 202, await rendered.clone().text());
    const [renderJob] = await s.services.store.listJobs(me.user.id, 1);
    const request = renderJob.request.kind === "render" ? renderJob.request : undefined;
    assert.deepEqual([request?.resolution, request?.music?.duck, request?.clips[2]?.crossfade], ["1080p", true, true]);
    assert.ok(renderJob.parentAssetIds.includes(music.id), "the music is part of the render's lineage");
    await s.advance();
    await s.services.runner.rendersDone();
    assert.equal(renders.length, 1);

    assert.equal((await s.call(`/v1/assets/${music.id}`, { method: "DELETE" })).status, 204);
    const unscored = await read();
    assert.equal(unscored.style.musicAssetId, undefined);
    assert.equal(storyRenderPlan(unscored)!.music, false);
});

test("the timeline: a shot's clip trimmed, its transition changed, the shot left out; captions and music volume", async () => {
    const renders: RenderInput[] = [];
    const renderer: Renderer = {
        maxConcurrent: 1,
        captions: true,
        async render(input) {
            renders.push(input);
            return { bytes: new Uint8Array([7, 7]), width: 1280, height: 720, durationSec: 4 };
        },
    };
    const s = setup({
        chat: mockChat(), renderer,
        adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 1000, now }), minimax: createMockAdapter({ provider: "minimax", kinds: ["video"], delayMs: 1000, now }) }),
    });
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    await s.services.store.grantCredits(me.user.id, 1000, "adjustment");
    const created = await story(await create(s, { targetSec: 60 }));
    const outlined = (await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: created.version }))).story;
    const shotted = (await draft(await s.post(`/v1/stories/${created.id}/scenes/${outlined.scenes[0].id}/shots/draft`, { version: outlined.version, videoModelId: "minimax-h3" }))).story;
    const [first, second] = shotted.scenes[0].shots;
    const read = async () => story(await s.call(`/v1/stories/${created.id}`));
    const settle = async () => { await s.advance(1000); await s.advance(1000); };
    await s.post(`/v1/stories/${created.id}/shots/${first.id}/keyframes`, {});
    await s.post(`/v1/stories/${created.id}/shots/${second.id}/keyframes`, {});
    await settle();
    const edit = (shotId: string, body: Record<string, unknown>) => s.call(`/v1/stories/${created.id}/shots/${shotId}`, json({ method: "PATCH" }, body));

    // A trim needs a clip, and keeps at least half a second of it.
    const keyed = await read();
    assert.deepEqual((await errorOf(await edit(first.id, { version: keyed.version, clipTrim: { startSec: 0, endSec: 1 } }))).fields, { clipTrim: ["no_clip"] });
    await s.post(`/v1/stories/${created.id}/shots/${first.id}/clip`, {});
    await settle();
    const clipped = await read();
    const clip = clipped.scenes[0].shots[0];
    assert.equal(clip.clipSec, 2);
    assert.equal((await edit(first.id, { version: clipped.version, clipTrim: { startSec: 1.8, endSec: 2 } })).status, 422, "shorter than half a second");
    assert.deepEqual((await errorOf(await edit(first.id, { version: clipped.version, clipTrim: { startSec: 1.8, endSec: 9 } }))).fields, { clipTrim: ["past_end"] });
    const trimmed = await story(await edit(first.id, { version: clipped.version, clipTrim: { startSec: 0.5, endSec: 9 } }));
    assert.deepEqual(trimmed.scenes[0].shots[0].clipTrim, { startSec: 0.5, endSec: 2 }, "kept inside the clip");
    assert.equal(trimmed.version, clipped.version + 1);

    // A crossfade, captions off and quieter music go into the render; a left-out shot doesn't.
    const faded = await story(await edit(second.id, { version: trimmed.version, transition: "crossfade" }));
    assert.equal(faded.scenes[0].shots[1].transition, "crossfade");
    const upload = await s.call("/v1/assets", { method: "POST", body: new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0xff, 0xfb]), headers: { "Content-Type": "application/octet-stream" } });
    const music = assetSchema.parse((await upload.json()).asset);
    const styled = await story(await s.call(`/v1/stories/${created.id}`, json({ method: "PATCH" }, { version: faded.version, style: { ...faded.style, musicAssetId: music.id, musicVolume: 0.2, captions: false } })));
    const plan = storyRenderPlan(styled)!;
    assert.deepEqual(plan.request.clips.slice(0, 2), [
        { assetId: clip.clipAssetId, startSec: 0.5, endSec: 2 },
        { assetId: styled.scenes[0].shots[1].keyframeAssetId, durationSec: second.durationSec, motion: "zoom_in", crossfade: true },
    ]);
    assert.deepEqual(plan.request.captions, []);
    assert.equal(plan.request.music?.volume, 0.2);
    const hidden = await story(await edit(second.id, { version: styled.version, hidden: true }));
    assert.equal(hidden.scenes[0].shots[1].hidden, true);
    const withoutSecond = storyRenderPlan(hidden)!;
    assert.deepEqual([withoutSecond.request.clips.length, withoutSecond.hidden], [1, 1]);
    assert.equal(animaticPlan(hidden)!.hidden, 1, "the animatic leaves it out too");
    const rendered = await s.post(`/v1/stories/${created.id}/render`, {});
    assert.equal(rendered.status, 202, await rendered.clone().text());
    const [job] = await s.services.store.listJobs(me.user.id, 1);
    assert.deepEqual(job.request.kind === "render" ? job.request.clips : undefined, [{ assetId: clip.clipAssetId, startSec: 0.5, endSec: 2 }]);

    // A script save keeps them; another clip plays whole until it is trimmed; null clears a trim.
    const saved = await story(await s.call(`/v1/stories/${created.id}/script`, json({ method: "PUT" }, { version: hidden.version, scenes: hidden.scenes })));
    assert.deepEqual([saved.scenes[0].shots[0].clipTrim, saved.scenes[0].shots[1].hidden, saved.scenes[0].shots[1].transition], [{ startSec: 0.5, endSec: 2 }, true, "crossfade"]);
    await s.post(`/v1/stories/${created.id}/shots/${first.id}/clip`, {});
    await settle();
    const reclipped = await read();
    assert.notEqual(reclipped.scenes[0].shots[0].clipAssetId, clip.clipAssetId);
    assert.equal(reclipped.scenes[0].shots[0].clipTrim, undefined);
    const back = await story(await edit(first.id, { version: reclipped.version, clipAssetId: clip.clipAssetId }));
    assert.deepEqual(back.scenes[0].shots[0].clipTrim, { startSec: 0.5, endSec: 2 }, "picking the trimmed clip back brings its trim");
    const cleared = await story(await edit(first.id, { version: back.version, clipTrim: null, hidden: false }));
    assert.equal(cleared.scenes[0].shots[0].clipTrim, undefined);
    assert.equal((await edit(first.id, { version: cleared.version })).status, 422, "nothing to change");
});

test("story render plans: a clip plays at its own length", () => {
    const shot = (id: string, extra: Record<string, unknown>) => ({ id, order: 0, description: "", camera: "", durationSec: 6, characterIds: [], transition: "cut" as const, takes: [], voiceTakes: [], clipTakes: [], ...extra });
    const scenes = [{ id: "sc", order: 0, title: "", summary: "", shots: [
        shot("a", { keyframeAssetId: "k1", clipAssetId: "c1", clipSec: 6.04, voiceover: "Look", voiceAssetId: "v1", voiceSec: 9 }),
        shot("b", { keyframeAssetId: "k2", voiceover: "Still" }),
    ] }];
    const plan = storyRenderPlan({ title: "Fox", idea: "", aspect: "16:9", scenes })!;
    assert.deepEqual(plan.request.clips, [{ assetId: "c1", voiceAssetId: "v1" }, { assetId: "k2", durationSec: 6, motion: "zoom_in" }]);
    assert.deepEqual(plan.request.captions, [{ text: "Look", startSec: 0, endSec: 6.04, spokenSec: 9 }, { text: "Still", startSec: 6.04, endSec: 12.04 }]);
    assert.deepEqual([plan.durationSec, plan.clips, plan.voiced], [12, 1, 1]);
    assert.deepEqual(animaticPlan({ title: "Fox", idea: "", aspect: "16:9", scenes })!.request.clips[0], { assetId: "k1", durationSec: 9.3, motion: "zoom_in", voiceAssetId: "v1" });
    const prompt = clipPrompt({ style: { preset: "anime", palette: "", lighting: "", lens: "", negative: "fog", refAssetIds: [] }, cast: [], locations: [] } as unknown as StoryRecord,
        { ...scenes[0], locationId: undefined }, shot("c", { description: "The fox jumps", camera: "low angle" }), {});
    for (const part of ["Action: The fox jumps", "Camera: low angle", "Style: anime film", "Avoid: fog"]) assert.ok(prompt.includes(part), part);
});

test("animatic plans: a line that runs over the shot holds the keyframe longer", () => {
    const shot = (id: string, extra: Record<string, unknown>) => ({ id, order: 0, description: "", camera: "", durationSec: 4, characterIds: [], transition: "cut" as const, takes: [], voiceTakes: [], clipTakes: [], ...extra });
    const plan = animaticPlan({
        title: "", idea: "A fox", aspect: "9:16",
        scenes: [{ id: "sc", order: 0, title: "", summary: "", shots: [
            shot("a", { keyframeAssetId: "k1", voiceover: "Long line", voiceAssetId: "v1", voiceSec: 5.2 }),
            shot("b", { voiceover: "No picture" }),
            shot("c", { keyframeAssetId: "k3", dialogue: "Mia: Hi\nTom: Hey", voiceAssetId: "v3" }),
        ] }],
    })!;
    assert.deepEqual(plan.request.clips, [
        { assetId: "k1", durationSec: 5.5, motion: "zoom_in", voiceAssetId: "v1" },
        { assetId: "k3", durationSec: 4, motion: "zoom_in", voiceAssetId: "v3" },
    ]);
    assert.deepEqual(plan.request.captions, [{ text: "Long line", startSec: 0, endSec: 5.5, spokenSec: 5.2 }, { text: "Hi Hey", startSec: 5.5, endSec: 9.5 }]);
    assert.deepEqual([plan.durationSec, plan.credits, plan.skipped, plan.voiced, plan.request.title], [9.5, 1, 1, 2, "A fox"]);
    assert.equal(shotVoiceLine({ dialogue: "Wait" }), "Wait");
    assert.equal(shotVoiceLine({ voiceover: "  ", dialogue: "旁白：你好" }), "你好");
    assert.equal(animaticPlan({ title: "", idea: "", aspect: "16:9", scenes: [] }), null);
});

test("keyframe prompts and references", () => {
    const record = {
        style: { preset: "anime", palette: "", lighting: "", lens: "", negative: "", refAssetIds: ["s1"] },
        cast: [{ id: "c1", name: "Rojo", description: "", refAssetIds: ["r1", "r2"] }, { id: "c2", name: "Azul", description: "an owl", refAssetIds: ["a1"] }],
        locations: [{ id: "l1", name: "Forest", description: "", refAssetIds: [] }],
    } as unknown as StoryRecord;
    const scene = { id: "sc", order: 0, title: "Night", summary: "", locationId: "l1", shots: [] };
    const shot = { id: "sh", order: 0, description: "They look up", camera: "", durationSec: 6, characterIds: ["c2", "c1"], transition: "cut" as const, takes: [], voiceTakes: [], clipTakes: [] };
    assert.deepEqual(keyframeTake(record, scene, shot, { maxRefs: 8 }).refs, ["r1", "a1", "s1", "r2"], "the story's cast order");
    assert.deepEqual(keyframeTake(record, scene, shot, { maxRefs: 2 }).refs, ["r1", "a1"]);
    const { prompt } = keyframeTake(record, scene, shot, { maxRefs: 0 });
    for (const part of ["Shot: They look up", "Scene: Night", "Place: Forest: Forest", "Characters: Rojo: Rojo; Azul: an owl", "Style: anime film"]) assert.ok(prompt.includes(part), part);
    assert.ok(!prompt.includes("Camera:") && !prompt.includes("reference images"));
});

test("server-side story batches pace jobs, survive disconnect, support Idempotency-Key and active job filtering", async () => {
    const s = setup({
        chat: mockChat(),
        adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 500, now }) }),
    });
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    await s.services.store.grantCredits(me.user.id, 1000, "adjustment");
    const created = await story(await create(s, { targetSec: 60 }));
    const outlined = (await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: created.version }))).story;
    const shotted = (await draft(await s.post(`/v1/stories/${created.id}/scenes/${outlined.scenes[0].id}/shots/draft`, { version: outlined.version }))).story;
    const shots = shotted.scenes[0].shots;
    assert.ok(shots.length >= 2);

    // Idempotency-Key on a single keyframe returns the exact same take without double-charging.
    const idemHeaders = { "Idempotency-Key": "kf-once-1", "Content-Type": "application/json" };
    const firstTry = storyTakeResponseSchema.parse(await (await s.call(`/v1/stories/${created.id}/shots/${shots[0].id}/keyframes`, { method: "POST", body: "{}", headers: idemHeaders })).json());
    const secondTry = storyTakeResponseSchema.parse(await (await s.call(`/v1/stories/${created.id}/shots/${shots[0].id}/keyframes`, { method: "POST", body: "{}", headers: idemHeaders })).json());
    assert.equal(secondTry.takeId, firstTry.takeId);

    // GET /v1/generations?status=active returns only queued/running jobs.
    const activeBefore = generationJobListSchema.parse(await (await s.call("/v1/generations?status=active")).json());
    assert.equal(activeBefore.jobs.length, 1);

    await s.advance(500);
    await s.advance(500);
    const activeAfter = generationJobListSchema.parse(await (await s.call("/v1/generations?status=active")).json());
    assert.equal(activeAfter.jobs.length, 0);

    // Server-side batch finishes all remaining missing keyframes automatically across runner ticks.
    const started = storyBatchResponseSchema.parse(await (await s.post(`/v1/stories/${created.id}/batches`, { kind: "keyframe", notify: false })).json());
    assert.equal(started.batch.total, shots.length - 1);
    for (let i = 0; i < 8; i++) {
        await s.advance(500);
        await s.services.stories.advanceBatches();
    }
    const doneStory = await story(await s.call(`/v1/stories/${created.id}`));
    assert.ok(doneStory.scenes[0].shots.every((shot) => Boolean(shot.keyframeAssetId)), "all shots received keyframes via server batch");
    assert.equal(doneStory.batches[0]?.status, "completed");
});

test("a scene's first picture is made before the others, which follow it; when it fails, the next one leads", async () => {
    for (const fails of [false, true]) {
        let refused = "";
        const s = setup({
            chat: mockChat(),
            adapters: (now) => {
                const mock = createMockAdapter({ provider: "bfl", delayMs: 500, now });
                return { bfl: { ...mock, submit: async (task) => { if (fails && "prompt" in task && task.prompt.includes(refused)) throw new GatewayError("MODERATION_BLOCKED", "blocked"); return mock.submit(task); } } };
            },
        });
        const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
        await s.services.store.grantCredits(me.user.id, 1000, "adjustment");
        const created = await story(await create(s, { targetSec: 60 }));
        const outlined = (await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: created.version }))).story;
        const shotted = (await draft(await s.post(`/v1/stories/${created.id}/scenes/${outlined.scenes[0].id}/shots/draft`, { version: outlined.version }))).story;
        const read = async () => story(await s.call(`/v1/stories/${created.id}`));
        const shots = shotted.scenes[0].shots, lead = shots[fails ? 1 : 0];
        assert.ok(shots.length >= 3);
        refused = `Shot: ${shots[0].description}\n`;

        // Asked for in any order, the scene still starts with its first.
        const res = await s.post(`/v1/stories/${created.id}/batches`, { kind: "keyframe", notify: false, shotIds: shots.map((shot) => shot.id).reverse() });
        const started = storyBatchResponseSchema.parse(await res.json());
        assert.equal(started.batch.total, shots.length);
        assert.deepEqual(started.story.scenes[0].shots.map((shot) => shot.takes.length), shots.map((_, index) => (index ? 0 : 1)), "the rest wait for it");
        for (let i = 0; i < 16; i++) await s.advance(500);
        const done = await read();
        assert.deepEqual([done.batches[0]?.status, done.batches[0]?.failed], ["completed", fails ? 1 : 0]);
        const main = done.scenes[0].shots.find((shot) => shot.id === lead.id)!.keyframeAssetId!;
        const jobs = await s.services.store.listJobs(me.user.id, 50);
        for (const shot of shots) {
            const { parentAssetIds, prompt } = jobs.find((job) => job.kind === "image" && job.prompt.includes(`Shot: ${shot.description}\n`))!;
            const follows = shot.id !== lead.id && shot.id !== shots[0].id;
            assert.deepEqual([parentAssetIds, prompt.includes("another shot of this scene")], [follows ? [main] : [], follows], shot.description);
        }
    }
});

/** A story with keyframes for every shot of its first scene; the shots named in `continues` pick up from the one before. */
async function keyframedStory(s: Setup, continues: number[] = []) {
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json());
    await s.services.store.grantCredits(me.user.id, 5000, "adjustment");
    const created = await story(await create(s, { targetSec: 60, aspect: "9:16" }));
    const outlined = (await draft(await s.post(`/v1/stories/${created.id}/script/draft`, { version: created.version }))).story;
    const shotted = (await draft(await s.post(`/v1/stories/${created.id}/scenes/${outlined.scenes[0].id}/shots/draft`, { version: outlined.version, videoModelId: "minimax-h3" }))).story;
    await story(await s.call(`/v1/stories/${created.id}/script`, json({ method: "PUT" }, {
        version: shotted.version,
        scenes: shotted.scenes.map((scene) => ({
            id: scene.id, title: scene.title, summary: scene.summary, locationId: scene.locationId,
            shots: scene.shots.map((shot, index) => ({
                id: shot.id, description: shot.description, camera: shot.camera, durationSec: shot.durationSec, characterIds: shot.characterIds,
                transition: scene === shotted.scenes[0] && continues.includes(index) ? "continue" : "cut",
            })),
        })),
    })));
    await s.post(`/v1/stories/${created.id}/batches`, { kind: "keyframe", notify: false });
    for (let i = 0; i < 12; i++) await s.advance(1000);
    const ready = await story(await s.call(`/v1/stories/${created.id}`));
    assert.ok(ready.scenes[0].shots.length >= 3 && ready.scenes[0].shots.every((shot) => shot.keyframeAssetId), "every shot has a keyframe");
    return { userId: me.user.id, ready, read: async () => story(await s.call(`/v1/stories/${created.id}`)) };
}

test("a clip batch goes on from a continue shot's own keyframe when the clip before it failed", async () => {
    const s = setup({
        chat: mockChat(),
        adapters: (now) => ({
            bfl: createMockAdapter({ provider: "bfl", delayMs: 500, now }),
            // The first clip fails for good; the others are made.
            minimax: fakeAdapter("minimax", ["video"], {
                submit: (_task, n) => {
                    if (n === 0) throw new GatewayError("MODERATION_BLOCKED", "blocked");
                    return { n: String(n) };
                },
                poll: () => ({ state: "succeeded", output: { url: "data:video/mp4;base64,AAAA", contentType: "video/mp4", durationSec: 5 } }),
            }),
        }),
    });
    const { ready, read } = await keyframedStory(s, [1]);
    const [first, second] = ready.scenes[0].shots;
    assert.equal(second.transition, "continue");
    const started = await s.post(`/v1/stories/${ready.id}/batches`, { kind: "clip", shotIds: [first.id, second.id], notify: false });
    assert.ok(started.ok, await started.clone().text());
    for (let i = 0; i < 12; i++) await s.advance(5000);
    const after = await read();
    const batch = after.batches[0];
    assert.deepEqual([batch.status, batch.failed], ["completed", 1], "the batch ends");
    assert.ok(after.scenes[0].shots[1].clipAssetId, "the second shot was made from its own keyframe");
});

test("two API servers advancing the same batch start each shot once", async () => {
    const s = setup({
        chat: mockChat(),
        adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 500, now }), minimax: fakeAdapter("minimax", ["video"]) }),
    });
    const { userId, ready } = await keyframedStory(s);
    const shotIds = ready.scenes[0].shots.slice(0, 2).map((shot) => shot.id);
    const { store, catalog, text, jobs } = s.services;
    const server = () => new StoryService({ store, catalog, text, jobs, moderator: { checkPrompt: async () => ({ allowed: true }) }, log: quietLog } as unknown as ConstructorParameters<typeof StoryService>[0]);
    const before = (await store.listJobs(userId, 100)).length;
    await store.createStoryBatch({ storyId: ready.id, userId, kind: "clip", shotIds, notify: false });
    await Promise.all([server().advanceBatches(), server().advanceBatches()]);
    assert.equal((await store.listJobs(userId, 100)).length - before, 2, "one job per shot");
});

test("a batch gets its turn however many older ones are still waiting for their clips", async () => {
    const s = setup({
        chat: mockChat(),
        adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 500, now }), minimax: fakeAdapter("minimax", ["video"]) }),
    });
    const { userId, ready, read } = await keyframedStory(s);
    const [first, second] = ready.scenes[0].shots;
    for (let i = 0; i < 50; i++) await s.services.store.createStoryBatch({ storyId: ready.id, userId, kind: "clip", shotIds: [first.id], notify: false });
    await s.services.store.createStoryBatch({ storyId: ready.id, userId, kind: "clip", shotIds: [second.id], notify: false });
    await s.advance(5000);
    assert.equal((await read()).scenes[0].shots[1].clipTakes.length, 1);
});

test("a batch waiting for its clips isn't read again on every pass of the job runner", async () => {
    const s = setup({
        chat: mockChat(),
        adapters: (now) => ({ bfl: createMockAdapter({ provider: "bfl", delayMs: 500, now }), minimax: fakeAdapter("minimax", ["video"]) }),
    });
    const { userId, ready } = await keyframedStory(s);
    const database = s.services.database, query = database.query.bind(database);
    let queries = 0;
    database.query = (text, params) => { queries++; return query(text, params); };
    const passes = async () => {
        queries = 0;
        for (let i = 0; i < 20; i++) await s.advance(500);
        return queries / 20;
    };
    const idle = await passes();
    for (const shot of ready.scenes[0].shots.slice(0, 3)) await s.services.store.createStoryBatch({ storyId: ready.id, userId, kind: "clip", shotIds: [shot.id], notify: false });
    await s.advance(5000);
    const waiting = await passes();
    assert.ok(waiting < idle + 15, `${waiting} queries a pass, ${idle} without batches`);
});
