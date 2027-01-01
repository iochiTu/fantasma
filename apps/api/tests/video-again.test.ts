import { test } from "node:test";
import assert from "node:assert/strict";
import {
    FACTS_RULE, apiErrorSchema, keptFormatResponseSchema, likeVideoResponseSchema, looksResponseSchema, meResponseSchema, storyShots, understoodChangeSchema, videoIdeasResponseSchema, videoResponseSchema, videosResponseSchema, type Video,
} from "@fantasmai/contracts";
import { createMockChatProvider, type ChatProvider, type ChatRequest } from "@fantasmai/model-gateway";
import { agent, provider, renderer, short } from "./production-helpers.ts";
import { setup, type Setup } from "./helpers.ts";

/** What people without an assistant do after their first video (video-writer.ts; REDESIGN_PLAN.md, release 5): the next one, another language, their own words. */

type Said = { title?: string; lines?: string[] };
/** A text model that is paid for. It tells the requests apart by their rules; `now` is what the next script says. */
function writer(now: Said = {}, answers: Record<string, unknown> = {}) {
    const requests: { system: string; user: string; pictures: number }[] = [];
    const chat: ChatProvider = {
        provider: "openrouter", mode: "live",
        async complete(request: ChatRequest) {
            const system = String(request.messages[0]!.content), given = request.messages[1]!.content as string | { type: string; text?: string }[];
            const user = typeof given === "string" ? given : given.find((part) => part.type === "text")!.text!;
            requests.push({ system, user, pictures: typeof given === "string" ? 0 : given.length - 1 });
            const lines = now.lines ?? ["Bees hate the wind.", "Smoke makes them think of moving house.", "So they eat, and full bees are calm.", "Try it at dusk."];
            const found = Object.entries(answers).find(([rule]) => system.startsWith(rule));
            const answer = found ? typeof found[1] === "function" ? (found[1] as (user: string, system: string) => unknown)(user, system) : found[1]
                : system.includes("breaking one scene") ? { shots: lines.map((voiceover, index) => ({ description: `Picture ${index + 1}`, camera: "close-up", durationSec: 6, voiceover, characters: [], transition: "cut" })) }
                    : { title: now.title ?? "Calm Bees", logline: "Why smoke works", cast: [], locations: [], scenes: [{ title: "All of it", summary: "It is explained", targetSec: 24 }] };
            return { id: `gen-${requests.length}`, object: "chat.completion", model: request.model, choices: [{ index: 0, message: { role: "assistant", content: typeof answer === "string" ? answer : JSON.stringify(answer) }, finish_reason: "stop" }], usage: { prompt_tokens: 1500, completion_tokens: 600 } } as never;
        },
        async *stream() { throw new Error("not used"); },
    };
    return { chat, requests, now };
}
const video = async (res: Response): Promise<Video> => {
    assert.ok(res.ok, `${res.status} ${await res.clone().text()}`);
    return videoResponseSchema.parse(await res.json()).video;
};
const paid = (now: Said = {}, answers: Record<string, unknown> = {}, more: Parameters<typeof setup>[0] = {}) => {
    const text = writer(now, answers), media = provider();
    return { ...text, media, s: setup({ chat: { openrouter: text.chat }, renderer, adapters: media.adapters, config: { signupCredits: 2000 }, ...more }) };
};
const post = (s: Setup, path: string, body: unknown = {}, key?: string) => s.call(path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) } });
const read = async (s: Setup, id: string) => video(await s.call(`/v1/videos/${id}`));
async function until(s: Setup, id: string, ended: (now: Video) => boolean): Promise<Video> {
    for (let pass = 0; pass < 80; pass++) {
        const now = await read(s, id);
        if (ended(now)) return now;
        await s.advance(3000);
        await new Promise((resolve) => setTimeout(resolve, 3));
    }
    throw new Error(`still ${(await read(s, id)).status}`);
}
const plan = async (s: Setup, key: string, body: Record<string, unknown> = {}) => until(s, (await video(await post(s, "/v1/videos", { brief: "Why bees calm down with smoke", targetSec: 24, ...body }, key))).id, ({ status }) => status !== "writing");
async function finished(s: Setup, key: string, body: Record<string, unknown> = {}): Promise<Video> {
    const planned = await plan(s, key, body);
    await video(await post(s, `/v1/videos/${planned.id}/start`, { maxCredits: 1000, version: "pictures" }));
    const done = await until(s, planned.id, ({ status }) => status !== "running");
    assert.equal(done.status, "done", JSON.stringify(done));
    return done;
}
const fieldsOf = async (res: Response) => apiErrorSchema.parse(await res.json()).error.fields;
const balance = async (s: Setup) => meResponseSchema.parse(await (await s.call("/v1/me")).json()).credits.balance;
const list = async (s: Setup) => videosResponseSchema.parse(await (await s.call("/v1/videos")).json());

test("the next episode keeps the look and gets its own subject; one that says the same is pointed out, and written again", async () => {
    const { s, requests, now } = paid();
    const first = await finished(s, "one", { language: "es", aspectRatio: "16:9" });
    assert.deepEqual([first.episode, first.like], [undefined, undefined]);
    const second = await plan(s, "two", { after: first.storyId, brief: "This time: wasps", targetSec: undefined });
    assert.deepEqual([second.episode, second.language, second.aspectRatio, second.brief], [2, "es", "16:9", "This time: wasps"]);
    assert.match(requests.at(-2)!.system, new RegExp(FACTS_RULE.slice(0, 40)), "every script keeps to the facts");
    assert.match(requests.at(-2)!.user, /This time: wasps[\s\S]*episode 2[\s\S]*"Calm Bees: Why smoke works"[\s\S]*new subject/);
    assert.deepEqual(second.like, { storyId: first.storyId, title: "Calm Bees" }, "the model wrote the same lines again");

    // It is theirs to keep…
    assert.equal((await video(await s.call(`/v1/videos/${second.id}`, { method: "PATCH", body: JSON.stringify({ marks: { alikeOk: true } }) }))).marks.alikeOk, true);
    // …or it is written anew, unlike both.
    now.title = "Wasps at the Table";
    now.lines = ["A wasp remembers your face.", "It isn't angry, it is hungry.", "In August the nest has no sugar left.", "Leave a plum at the far end of the garden."];
    const before = second.writingCredits, again = await video(await post(s, `/v1/videos/${second.id}/rewrite`, { note: "About their hunger in August" }));
    assert.deepEqual([again.status, again.id], ["writing", second.id]);
    const other = await until(s, second.id, ({ status }) => status !== "writing");
    assert.deepEqual([other.status, other.title, other.like, other.shots.length, other.shots[0]!.line, other.episode], ["planned", "Wasps at the Table", undefined, 4, "A wasp remembers your face.", 2]);
    assert.match(requests.at(-2)!.user, /The user wants: About their hunger in August[\s\S]*none of these sentences[\s\S]*Bees hate the wind/);
    assert.ok(other.writingCredits > before && other.spent === other.writingCredits, "what both tries cost is said");
    assert.deepEqual(await fieldsOf(await post(s, `/v1/videos/${first.id}/rewrite`, { note: "Something else" })), { id: ["not_a_plan"] });
    // A version of a video is supposed to be like it.
    const version = await video(await post(s, `/v1/videos/${first.id}/change`, { voice: "deep-man" }, "voice"));
    assert.deepEqual([version.status, version.number, version.like], ["planned", 2, undefined]);
});

test("another language: the lines are translated, the pictures stay, and asking twice pays once", async () => {
    const { s, requests, media } = paid({}, { "Translate the lines": (user: string) => ({ title: "Abejas tranquilas", lines: (JSON.parse(user) as { lines: { n: number; line: string }[] }).lines.map(({ n, line }) => ({ n, line: `ES ${line}` })) }) });
    const done = await finished(s, "one", { language: "en" }), before = await balance(s), asked = requests.length;
    const [a, b] = [await post(s, `/v1/videos/${done.id}/translate`, { language: "es" }, "es"), await post(s, `/v1/videos/${done.id}/translate`, { language: "es" }, "es")];
    const spanish = await video(a!);
    assert.equal((await video(b!)).id, spanish.id);
    assert.equal(requests.length, asked + 1);
    assert.deepEqual([spanish.status, spanish.title, spanish.language, spanish.number, spanish.shots[0]!.line, spanish.made.pictures], ["planned", "Abejas tranquilas", "es", 2, "ES Bees hate the wind.", [4, 4]]);
    assert.equal(before - await balance(s), spanish.writingCredits);
    assert.ok(spanish.writingCredits > 0 && spanish.goOn!.maxCredits === spanish.goOn!.credits + spanish.writingCredits);
    const drawn = media.tasks.filter((task) => task.kind === "image").length;
    await video(await post(s, `/v1/videos/${spanish.id}/start`, { maxCredits: spanish.goOn!.maxCredits }));
    const made = await until(s, spanish.id, ({ status }) => status !== "running");
    assert.deepEqual([made.status, made.copies.map(({ language }) => language)], ["done", [undefined, "es"]]);
    assert.equal(media.tasks.filter((task) => task.kind === "image").length, drawn, "no picture is drawn again");
    assert.deepEqual(await fieldsOf(await post(s, `/v1/videos/${done.id}/translate`, { language: "en-GB" }, "gb")), { language: ["same_language"] });
    assert.deepEqual(await fieldsOf(await post(s, `/v1/videos/${done.id}/translate`, { language: "ja" })), { "Idempotency-Key": ["required"] });

    const half = paid({}, { "Translate the lines": { title: "x", lines: [{ n: 1, line: "Uno" }] } }), one = await finished(half.s, "one");
    assert.equal(apiErrorSchema.parse(await (await post(half.s, `/v1/videos/${one.id}/translate`, { language: "es" }, "es")).json()).error.code, "PROVIDER_FAILED", "half a translation makes no video");
    assert.equal((await list(half.s)).videos.length, 1);
});

test("what should be different is understood as changes to shots, which change nothing by themselves", async () => {
    const { s, requests } = paid({}, { "Somebody watched": { shots: [{ n: 2, redraw: "at night" }, { n: 3, line: "They eat, and calm down." }, { n: 3, move: true }, { n: 9, redraw: "x" }], music: "suspense", voice: "a robot", left: "A longer video has to be a new one." } });
    const done = await finished(s, "one"), before = await balance(s);
    const answer = understoodChangeSchema.parse(await (await post(s, `/v1/videos/${done.id}/understand`, { text: "Shot 2 at night, say the third shorter, calmer music, and make it longer" })).json());
    assert.deepEqual(answer.change, { shots: [{ id: done.shots[1]!.id, redraw: "at night" }, { id: done.shots[2]!.id, line: "They eat, and calm down." }], music: "suspense" });
    assert.equal(answer.left, "A longer video has to be a new one.");
    assert.equal(before - await balance(s), answer.credits);
    assert.match(requests.at(-1)!.user, /"n":1,"shows":"Picture 1"/);
    assert.equal((await list(s)).videos.length, 1);
    // What came back is what a change takes.
    const version = await video(await post(s, `/v1/videos/${done.id}/change`, answer.change, "change"));
    assert.deepEqual([version.shots[2]!.line, version.shots.map(({ todo }) => todo ?? [])], ["They eat, and calm down.", [[], ["picture"], ["voice"], []]]);
});

test("three ideas and two other beginnings: written once, chosen for nothing", async () => {
    const { s, requests } = paid({}, {
        "Suggest 3": { ideas: ["A beekeeper who can't smell smoke any more", "  ", "The one flower her bees refuse to visit", "Why the queen never leaves the hive", "A fourth one that is too many"] },
        "Below is the script of a short video. Write": { openings: [{ line: "What if smoke was a love letter?", shows: "Smoke over a hive" }, { line: "She hasn't been stung in nine years." }] },
    });
    const { ideas, credits } = videoIdeasResponseSchema.parse(await (await post(s, "/v1/videos/ideas", { about: "bees", language: "en" })).json());
    assert.deepEqual([ideas.length, credits > 0], [3, true]);
    assert.equal((await list(s)).usual.words > 0, true, "the button can say about what it costs");
    const planned = await plan(s, "one");
    assert.deepEqual([planned.canOpen, planned.openings], [true, undefined]);
    const with_ = await video(await post(s, `/v1/videos/${planned.id}/openings`)), asked = requests.length;
    assert.deepEqual([with_.canOpen, with_.openings?.chosen, with_.openings?.list.map(({ line }) => line)], [undefined, 1, ["Bees hate the wind.", "What if smoke was a love letter?", "She hasn't been stung in nine years."]]);
    assert.ok(with_.writingCredits > planned.writingCredits);
    await video(await post(s, `/v1/videos/${planned.id}/openings`));
    assert.equal(requests.length, asked, "a plan that has them isn't charged again");
    const patch = (body: unknown) => s.call(`/v1/videos/${planned.id}`, { method: "PATCH", body: JSON.stringify(body) });
    const second = await video(await patch({ opening: 2 }));
    assert.deepEqual([second.openings?.chosen, second.shots[0]!.line, second.shots[0]!.shows, second.shots[1]!.line], [2, "What if smoke was a love letter?", "Smoke over a hive", with_.shots[1]!.line]);
    assert.equal((await video(await patch({ opening: 1 }))).shots[0]!.line, "Bees hate the wind.");
    assert.deepEqual(await fieldsOf(await patch({ opening: 5 })), { opening: ["no_such_opening"] });
    const running = await video(await post(s, `/v1/videos/${planned.id}/start`, { maxCredits: 1000, version: "pictures" }));
    assert.equal(running.openings, undefined);
    assert.deepEqual(await fieldsOf(await patch({ opening: 3 })), { id: ["not_a_plan"] });
});

test("a video's format is kept once, offered in the box, and followed by our own writer", async () => {
    const steps = "1. One shot asks a question.\n2. Two shots explain it.\n3. The last one says what to try.";
    const { s, requests, now } = paid({}, { "Below is the script of a short video (": { title: "Question, reason, try it", description: "Explains one small thing.", steps } });
    const done = await finished(s, "one", { language: "en" });
    const kept = keptFormatResponseSchema.parse(await (await post(s, `/v1/videos/${done.id}/format`)).json()), asked = requests.length;
    assert.deepEqual([kept.already, kept.format.from, kept.format.title, kept.format.inputs], [false, "recipe", "Question, reason, try it", []]);
    assert.equal(keptFormatResponseSchema.parse(await (await post(s, `/v1/videos/${done.id}/format`)).json()).already, true);
    assert.equal(requests.length, asked);
    assert.equal((await read(s, done.id)).keptAs, kept.format.id);
    assert.deepEqual((await list(s)).formats.map(({ id }) => id), [kept.format.id]);
    const user = (await s.services.productions.db.latest((await meResponseSchema.parse(await (await s.call("/v1/me")).json())).user.id, 1))[0]!.userId;
    const saved = await s.services.recipes.read(user, kept.format.id);
    assert.deepEqual([saved.recipe.defaults?.kind, saved.recipe.defaults?.music, saved.recipe.defaults?.targetSec, saved.recipe.exampleVideoId], ["short", "upbeat", 24, done.id]);

    now.lines = ["Why do cats knead?", "It is what kittens do to get milk.", "A blanket is close enough.", "Offer yours a soft one."];
    const next = await plan(s, "two", { brief: "Why cats knead", targetSec: undefined, format: { id: kept.format.id, from: "recipe" } });
    assert.deepEqual([next.status, next.lengthSec > 0], ["planned", true]);
    assert.match(requests.at(-2)!.user, /Why cats knead[\s\S]*Two shots explain it/);
    assert.match(requests.at(-1)!.system, /The last one says what to try/, "the shots are written by it too");
    // An assistant still has to write its own.
    const helper = await agent();
    const { id } = await helper.call<{ recipe?: { id: string }; id?: string }>("save_account_recipe", { recipe: { title: "Q", description: "d", steps }, summary: "s" }).then((answer) => ({ id: answer.id ?? answer.recipe!.id }));
    assert.deepEqual((await helper.refused("plan_video", { brief: "x", recipeId: id })).error.fields, { script: ["recipe_script"] });
});

test("a recipe that needs the user's computer isn't offered in the box", async () => {
    const helper = await agent();
    await helper.call("save_account_recipe", { recipe: { title: "Map", description: "d", steps: "Draw a map", requires: ["custom_graphics"] }, summary: "s" });
    await helper.call("save_account_recipe", { recipe: { title: "Dish", description: "d", steps: "Show it, then say what is in it", inputs: [{ name: "dish" }, { name: "price", optional: true }] }, summary: "s" });
    const { formats } = await list(helper.s);
    assert.deepEqual(formats.map(({ title, inputs }) => [title, inputs]), [["Dish", [{ name: "dish" }, { name: "price", optional: true }]]]);
    const missing = await post(helper.s, "/v1/videos", { brief: "Our new soup", format: { id: formats[0]!.id, from: "recipe" } }, "k");
    assert.match((await fieldsOf(missing))!.inputs![0]!, /^recipe_inputs/);
    assert.equal((await post(helper.s, "/v1/videos", { brief: "Our new soup", format: { id: formats[0]!.id, from: "recipe", inputs: { dish: "leek soup" } } }, "k")).status, 202);
});

test("a video somebody shows is described once, from its numbers and small pictures, and never in its own words", async () => {
    const said = "Everyone is asleep. My day just started. Two hundred boxes of fish and two hours to clean them all.";
    let tries = 0;
    const described = (role: string) => ({ name: "A small job", hook: { type: "surprise", shows: "one object early in the day", untilSec: 3 }, parts: [{ role: "opens", untilSec: 3 }, { role, untilSec: 12 }, { role: "ends", untilSec: 99 }] });
    const measuring = { ...renderer, findCuts: async () => ({ durationSec: 20, width: 720, height: 1280, cuts: [3, 8, 12, 16], marks: [] }), stillSheet: async () => new Uint8Array([1, 2, 3]) };
    const { s, requests } = paid({}, { "Describe how a video is built": () => described(++tries === 1 ? "two hundred boxes of fish and two hours to clean" : "counts the work") }, { renderer: measuring as never });
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json()).user;
    await s.services.blobs.put(`${me.id}/seen.mp4`, new Uint8Array([1]), "video/mp4");
    await s.services.store.createAsset({ id: "a_seen", userId: me.id, kind: "video", contentType: "video/mp4", storageKey: `${me.id}/seen.mp4`, bytes: 1, durationSec: 20, width: 720, height: 1280, source: "upload", parentAssetIds: [] } as never);
    assert.equal((await list(s)).like, true);
    const answer = likeVideoResponseSchema.parse(await (await post(s, "/v1/videos/like", { assetId: "a_seen", whose: "someone_else", transcript: said })).json());
    assert.deepEqual([answer.format?.from, answer.format?.title, tries], ["video", "A small job", 2], "the first answer repeated the video's words");
    assert.ok(requests[0]!.pictures > 0 && requests[1]!.system.includes("the video's own"));
    assert.equal(likeVideoResponseSchema.parse(await (await post(s, "/v1/videos/like", { assetId: "a_seen", whose: "someone_else", transcript: said })).json()).format?.id, answer.format!.id);
    assert.equal(tries, 2, "asked again, it is there");
    const next = await plan(s, "like", { brief: "My night shift in a bakery", targetSec: undefined, format: { id: answer.format!.id, from: "video" } });
    assert.equal(next.status, "planned", JSON.stringify(next));
    assert.match(requests.at(-1)!.system, /with a new subject and new sentences/);
    assert.equal((await list(paid().s)).like, false, "a server without FFmpeg doesn't offer it");
});

test("a story made on the phone becomes a video with one price for what it still misses", async () => {
    const { s, media } = paid();
    const me = meResponseSchema.parse(await (await s.call("/v1/me")).json()).user;
    const user = (await s.services.store.getUser(me.id))!;
    const story = await s.services.stories.create(user, { idea: "A lighthouse at night", targetSec: 60 }, { locale: "en" });
    await s.services.stories.putScript(user, story.id, { version: story.version, scenes: [{ title: "One", shots: ["The lamp", "The sea"].map((description) => ({ description, camera: "", durationSec: 6, characterIds: [], voiceover: `${description} never sleeps.`, transition: "cut" })) }] } as never);
    const planned = await video(await post(s, "/v1/videos/finish", { storyId: story.id }));
    assert.deepEqual([planned.status, planned.storyId, planned.version, planned.shots.length, planned.look], ["planned", story.id, "pictures", 2, undefined]);
    assert.equal((await video(await post(s, "/v1/videos/finish", { storyId: story.id }))).id, planned.id);
    await video(await post(s, `/v1/videos/${planned.id}/start`, { maxCredits: planned.versions[0]!.maxCredits }));
    assert.equal((await until(s, planned.id, ({ status }) => status !== "running")).status, "done");
    assert.equal(media.tasks.filter((task) => task.kind === "image").length, 2);
    assert.equal((await post(s, "/v1/videos/finish", { storyId: "st_none" })).status, 404);
});

test("several looks: one is usual, a plan can wear another or none, and assistants name them", async () => {
    const drawer = { ...renderer, drawPicture: async () => Buffer.from("89504e470d0a1a0a0000000d49484452000001900000003c0800000000", "hex") };
    const s = setup({ chat: { openrouter: createMockChatProvider({ provider: "openrouter" }) }, renderer: drawer as never, adapters: provider().adapters, config: { signupCredits: 500 } });
    const save = async (body: unknown, id?: string) => s.call(`/v1/looks${id ? `/${id}` : ""}`, { method: id ? "PATCH" : "POST", body: JSON.stringify(body) });
    const looks = async () => looksResponseSchema.parse(await (await s.call("/v1/looks")).json()).looks;
    assert.equal((await save({ name: "Bakery", handle: "@bakery", accentColor: "#22C55E", closingText: "Open from 7", voice: "deep-man" })).status, 201);
    assert.equal((await save({ name: "Bikes", handle: "@bikes" })).status, 201);
    assert.deepEqual((await looks()).map(({ name, usual }) => [name, usual]), [["Bakery", true], ["Bikes", false]]);
    assert.deepEqual(await fieldsOf(await save({ name: "bikes" })), { name: ["look_name_taken"] });
    const [bakery, bikes] = await looks();
    const planned = await plan(s, "one");
    assert.deepEqual([planned.look, planned.lookId, planned.shots.at(-1)!.as], ["@bakery", bakery!.id, "card"]);
    const wear = async (look: string | null) => video(await s.call(`/v1/videos/${planned.id}`, { method: "PATCH", body: JSON.stringify({ look }) }));
    const styleOf = async () => { const me = meResponseSchema.parse(await (await s.call("/v1/me")).json()).user; return (await s.services.stories.get(me.id, planned.storyId)); };
    const other = await wear(bikes!.id), length = other.shots.length;
    assert.deepEqual([other.look, other.shots.some(({ as }) => as === "card"), length], ["@bikes", false, planned.shots.length - 1]);
    const none = await wear(null), bare = await styleOf();
    assert.deepEqual([none.look, none.lookId, bare.style.watermark || undefined, storyShots(bare).length], [undefined, undefined, undefined, length]);
    const back = await wear(bakery!.id), dressed = await styleOf();
    assert.deepEqual([back.look, back.shots.at(-1)!.as, dressed.style.watermark, dressed.style.captionStyle?.highlightColor, dressed.style.voice], ["@bakery", "card", "@bakery", "#22C55E", "deep-man"]);
    assert.deepEqual(await fieldsOf(await s.call(`/v1/videos/${planned.id}`, { method: "PATCH", body: JSON.stringify({ look: "look_none" }) })), { look: ["no_such_look"] });

    // Deleting the usual one makes the other one usual; a plan keeps what it has on.
    assert.equal((await save({ usual: true }, bikes!.id)).status, 200);
    assert.deepEqual((await looks()).map(({ name, usual }) => [name, usual]), [["Bikes", true], ["Bakery", false]]);
    assert.equal((await s.call(`/v1/looks/${bikes!.id}`, { method: "DELETE" })).status, 204);
    assert.deepEqual((await looks()).map(({ name, usual }) => [name, usual]), [["Bakery", true]]);
    assert.equal(looksResponseSchema.parse(await (await s.call("/v1/looks", { user: "bobbob02" })).json()).looks.length, 0);
    assert.equal((await s.call(`/v1/looks/${bakery!.id}`, { method: "DELETE", user: "bobbob02" })).status, 404);
});

test("an assistant saves a second look and puts it on one video", async () => {
    const { call, refused, s, me } = await agent();
    await call("save_brand", { handle: "@one" });
    const two = await call<{ name?: string; usual?: boolean; looks?: unknown[]; next: string }>("save_brand", { name: "Second shop", handle: "@two" });
    assert.deepEqual([two.name, two.usual, two.looks?.length], ["Second shop", false, 2]);
    assert.match(two.next, /brandName: "Second shop"/);
    const mark = async (args: Record<string, unknown>) => { const planned = await call("plan_video", { ...short, ...args }); return (await s.services.stories.get(me.user.id, planned.video.storyId)).style.watermark; };
    assert.deepEqual([await mark({}), await mark({ brandName: "second shop" }), await mark({ brand: false })], ["@one", "@two", undefined]);
    assert.deepEqual((await refused("plan_video", { ...short, brandName: "Third" })).error.fields, { brandName: ["no_such_look"] });
});
