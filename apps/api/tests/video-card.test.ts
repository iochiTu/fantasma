import assert from "node:assert/strict";
import { test } from "node:test";
import { SUPPORTED_LOCALES } from "@fantasmai/i18n";
import { AGENT_GUIDE_TOPICS } from "@fantasmai/contracts";
import { CARD_MIME_TYPE, VIDEO_CARD_URI, videoCardPage } from "../src/video-card.ts";
// @ts-expect-error The page's own script; `tsc -p src/video-card` checks it.
import * as card from "../src/video-card/card.js";
import { setup } from "./helpers.ts";
import { agent, connect, short, type Video } from "./production-helpers.ts";

/** The card a chat shows for a whole video (video-card.ts), and what the directories of assistants ask of the server. */

type Meta = { ui?: { resourceUri?: string; domain?: string; csp?: { resourceDomains: string[]; connectDomains: string[] } }; "openai/widgetCSP"?: { redirect_domains: string[] } };
type Result = { isError?: boolean; content: { text: string }[]; structuredContent?: Video & { post?: { caption: string; hashtags: string[] } }; _meta?: { "fantasmai/card"?: { pictures: Record<string, string>; waitingFor?: string; long?: boolean } } };

test("the tools that show the card name a page the server has, and the page may load only our files", async () => {
    const { client, s: agentPage } = await agent();
    const { tools } = await client.listTools(), shows = tools.filter((tool) => (tool._meta as Meta | undefined)?.ui?.resourceUri);
    // Not get_video: it is asked again and again, and each answer would be another card.
    assert.deepEqual(shows.map((tool) => tool.name).sort(), ["change_video", "plan_video", "show_files", "show_video", "start_video"]);
    const { resources } = await client.listResources();
    assert.deepEqual(resources.map(({ uri, mimeType }) => [uri, mimeType]), [[VIDEO_CARD_URI, CARD_MIME_TYPE]]);
    for (const tool of shows) assert.equal((tool._meta as Meta).ui!.resourceUri, VIDEO_CARD_URI);
    const [page] = (await client.readResource({ uri: VIDEO_CARD_URI })).contents as unknown as { mimeType: string; text: string; _meta: Meta }[];
    assert.equal(page!.mimeType, CARD_MIME_TYPE);
    assert.deepEqual(page!._meta.ui!.csp, { connectDomains: [], resourceDomains: ["http://api.test"] });
    assert.deepEqual(page!._meta["openai/widgetCSP"]!.redirect_domains, ["http://api.test", new URL(agentPage.services.config.webUrl).origin], "links to files and to the web app");
    // Claude takes no address of ours here, and ChatGPT asks for one.
    assert.equal(page!._meta.ui!.domain, undefined);
    const earlier = (await client.readResource({ uri: "ui://fantasmai/video-0000000000.html" })).contents as unknown as { text: string }[];
    assert.equal(earlier[0]!.text, page!.text, "a chat from before a change still finds its page");
});

test("ChatGPT is told the plugin's own address", async () => {
    const { s } = await agent();
    const { secret } = await (await s.post("/v1/api-keys", { name: "ChatGPT" })).json() as { secret: string };
    const read = async (userAgent: string) => {
        const response = await s.app.request("http://api.test/mcp", {
            method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", "User-Agent": userAgent },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: VIDEO_CARD_URI } }),
        });
        return (await response.json() as { result: { contents: { _meta: Meta }[] } }).result.contents[0]!._meta.ui!.domain;
    };
    assert.deepEqual([await read("openai-mcp/1.0.0"), await read("Claude-User")], ["http://api.test", undefined]);
});

test("the page brings everything it needs, in every language", () => {
    const page = videoCardPage(), texts = JSON.parse(/id="texts">(.*?)<\/script>/s.exec(page)![1]!) as Record<string, Record<string, unknown>>;
    assert.ok(Buffer.byteLength(page) < 80_000, `${Buffer.byteLength(page)} bytes`);
    assert.doesNotMatch(page, /https?:\/\/|\bimport\s*[({"']/, "nothing is loaded from elsewhere");
    assert.equal(page.match(/<\/script>/g)!.length, 2);
    assert.deepEqual(Object.keys(texts).sort(), [...SUPPORTED_LOCALES].sort());
    // Every text the script asks for is there.
    const asked = [...page.matchAll(/\bt\("([\w.]+)"/g)].map((match) => match[1]!);
    assert.ok(asked.length > 20);
    for (const locale of SUPPORTED_LOCALES) {
        const t = card.translator(texts[locale]!, locale);
        for (const key of [...asked, "waits.credits", "waits.limit", "waits.key_limit", "waits.computer", "waits.renderer", "status.waiting", "versions.some_clips", "parts.clips", ...["change", "language", "cover", "another", "animate"].flatMap((after) => [`after.${after}`, `after.say.${after}`])]) assert.notEqual(t(key, { count: 2 }), key, `${locale}: ${key}`);
    }
    const nl = card.textsFor(texts, "nl-NL"), mexico = card.textsFor(texts, "es-MX"), brazil = card.textsFor(texts, "pt-PT"), none = card.textsFor(texts, undefined);
    assert.deepEqual([nl.locale, mexico.locale, brazil.locale, none.locale], ["en", "es", "pt-BR", "en"]);
    const t = card.translator(texts.en!, "en");
    assert.deepEqual([t("credits", { count: 1 }), t("credits", { count: 1200 }), t("shots", { count: 1 })], ["1 credit", "1,200 credits", "1 shot"]);
});

test("the button costs what the chosen version costs", () => {
    const answer = { video: { id: "v", title: "", status: "planned", version: "some_clips", aspectRatio: "9:16", lengthSec: 20, spentCredits: 0 }, price: { total: 88 }, versions: [{ version: "pictures", clips: 0, credits: 40 }, { version: "some_clips", clips: 1, credits: 90 }] };
    assert.deepEqual(card.offer(answer, undefined).picked, { version: "some_clips", clips: 0, credits: 88 });
    assert.deepEqual([card.offer(answer, "pictures").picked.credits, card.offer(answer, "pictures").changesVersion, card.offer(answer, "some_clips").changesVersion], [40, true, false]);
    assert.equal(card.offer(answer, "some_clips").versions[1]!.credits, 88, "the plan's own price, not its offer's");
    assert.equal(card.offer(answer, "gone").picked.credits, 88);
    assert.deepEqual([card.progress({ pictures: "4 of 4", voices: "4 of 4", clips: "1 of 2" }, "clips"), card.progress({}, "cast"), card.progress({ pictures: "1 of 4" }, "render")], [0.7, 0, 1]);
    assert.deepEqual([card.clock(31.4), card.clock(912), card.clock(59.7)], ["0:31", "15:12", "1:00"]);
    const looks = (status: string, extra = {}, step?: string) => card.lookAgainIn({ video: { ...answer.video, status, step } }, extra);
    assert.deepEqual([looks("running"), looks("planned"), looks("waiting", { waitingFor: "computer" }), looks("done"), looks("stopped"), looks("failed")], [5, 20, 20, undefined, undefined, undefined]);
    assert.equal(card.postText({ caption: "Salt.", hashtags: ["#sea", "#science"] }), "Salt.\n\n#sea #science");
    assert.equal(card.read({ isError: true, content: [{ text: JSON.stringify({ error: { message: "Too few." } }) }] }).problem, "Too few.");
    assert.equal(card.read({ content: [{ text: JSON.stringify(answer) }] }).answer?.video?.id, "v", "an app that passes on only the text");
});

test("the card gets its pictures beside the answer, and show_video hands over the finished video", async () => {
    const { client, me, s, settle } = await agent();
    const raw = async (name: string, args: Record<string, unknown>) => await client.callTool({ name, arguments: args }) as unknown as Result;
    const plan = await raw("plan_video", short), id = plan.structuredContent!.video.id;
    assert.deepEqual(plan._meta!["fantasmai/card"]!.pictures, {});
    // The button: the price on it is the limit.
    await raw("start_video", { id, maxCredits: plan.structuredContent!.price!.total });
    await settle(id);
    const shown = await raw("show_video", { id, caption: " Every sip is a mountain. ", hashtags: ["sea", "##did you know"] });
    assert.deepEqual(shown.structuredContent!.post, { caption: "Every sip is a mountain.", hashtags: ["#sea", "#didyouknow"] });
    const { pictures } = shown._meta!["fantasmai/card"]!, ids = shown.structuredContent!.script!.map((line) => line.pictureAssetId!);
    assert.deepEqual(Object.keys(pictures).sort(), [...ids].sort());
    for (const url of Object.values(pictures)) assert.equal((await s.app.request(url)).status, 200);
    assert.ok(!shown.content[0]!.text.includes(Object.values(pictures)[0]!), "the assistant doesn't read the links");
    assert.match(shown.structuredContent!.next, /link, title, caption and hashtags as text/);
    assert.match((await raw("get_video", { id })).structuredContent!.next, /show_video/);

    // Nobody else's.
    const other = await connect(s, (await (await s.app.request("/v1/api-keys", { method: "POST", headers: { Authorization: "Bearer dev_somebodyelse", "Content-Type": "application/json" }, body: JSON.stringify({ name: "x" }) })).json() as { secret: string }).secret);
    assert.equal((await other.callTool({ name: "show_video", arguments: { id } }) as unknown as Result).isError, true);
    assert.ok(me.user.id);
});

test("whatever is finished comes with its page in the web app, can be shown in the chat, and ends with a question", async () => {
    const { client, s, me, call, refused, settle } = await agent(), { webUrl } = s.services.config;
    const started = await call<{ job: { id: string }; link: string; next: string }>("generate_image", { prompt: "A red bicycle" });
    assert.equal(started.link, `${webUrl}/made/${started.job.id}`, "it can be followed there");
    for (let pass = 0; pass < 10; pass++) await s.advance(3000);
    const done = await call<{ job: { id: string; results: { id: string; url: string }[] }; link: string; next: string }>("get_generation", { id: started.job.id }), [picture] = done.job.results;
    assert.equal(done.link, `${webUrl}/made/${started.job.id}`);
    assert.match(done.next, /show_files.*what they want next/s);

    const raw = async (name: string, args: Record<string, unknown>) => await client.callTool({ name, arguments: args }) as unknown as { isError?: boolean; structuredContent: { title?: string; files: { id: string; kind: string; url: string; link: string }[]; missing?: string[]; next: string }; _meta: { "fantasmai/card": { pictures: Record<string, string> } } };
    const shown = await raw("show_files", { ids: [picture!.id, "a_gone", picture!.id], title: "Your bicycle" });
    assert.deepEqual([shown.structuredContent.title, shown.structuredContent.files.length, shown.structuredContent.missing], ["Your bicycle", 1, ["a_gone"]]);
    assert.equal(shown.structuredContent.files[0]!.link, `${webUrl}/made/${picture!.id}`);
    assert.equal((await s.app.request(shown._meta["fantasmai/card"].pictures[picture!.id]!)).status, 200);
    assert.match(shown.structuredContent.next, /what they want next/);
    assert.equal((await refused("show_files", { ids: ["a_gone"] })).error.code, "NOT_FOUND");
    const listed = await call<{ files: { id: string; link: string }[] }>("list_files", { ids: [picture!.id] });
    assert.equal(listed.files[0]!.link, `${webUrl}/made/${picture!.id}`);

    // A whole video: nothing to see while it is a plan, then one address from the start to the end.
    const plan = await call<Video & { link?: string }>("plan_video", short), { id } = plan.video;
    assert.equal(plan.link, `${webUrl}/made/${plan.video.storyId}`, "a plan has its page too");
    const making = await call<Video & { link?: string }>("start_video", { id, maxCredits: plan.price!.total });
    const { storyId } = await s.services.productions.get(me.user.id, id);
    assert.equal(making.link, `${webUrl}/made/${storyId}`);
    assert.match(making.next, /Give the user link once/);
    const finished = await settle(id) as Video & { link?: string };
    assert.equal(finished.link, making.link);
    assert.match(finished.next, /"link".*what they want next/s);
});

test("the card offers what fits, and reads files as it reads videos", () => {
    const file = (kind: string) => ({ id: "a_1", kind, url: "http://x/1" });
    assert.deepEqual([card.choicesAfter({ files: [file("image")] }), card.choicesAfter({ files: [file("video"), file("image")] }), card.choicesAfter({ video: { status: "done" } }), card.choicesAfter({ video: { status: "running" } })],
        [["another", "animate"], ["another"], ["change", "language", "cover"], []]);
    assert.equal(card.read({ structuredContent: { files: [file("image")] } }).answer?.files.length, 1);
    assert.equal(card.read({ structuredContent: { files: [] } }).answer, undefined);
});

test("what ChatGPT's directory asks: every tool says what it does and answers, sells nothing, and errors carry no trace", async () => {
    const { client } = await agent();
    const { tools } = await client.listTools();
    for (const { name, annotations, outputSchema } of tools) {
        for (const hint of ["readOnlyHint", "destructiveHint", "openWorldHint"] as const) assert.equal(typeof annotations?.[hint], "boolean", `${name}: ${hint}`);
        assert.equal(Boolean(outputSchema), !["get_guide", "study_upload", "view_app_project", "view_files"].includes(name), name);
    }
    const refused = await client.callTool({ name: "get_video", arguments: { id: "nothing" } }) as unknown as Result;
    assert.ok(refused.isError);
    assert.deepEqual(Object.keys((JSON.parse(refused.content[0]!.text) as { error: object }).error).sort(), ["code", "message"]);
    const said = [client.getInstructions(), JSON.stringify(tools), ...await Promise.all(AGENT_GUIDE_TOPICS.map(async (topic) => {
        const guide = await client.callTool({ name: "get_guide", arguments: { topic } }) as unknown as Result;
        assert.ok(!guide.isError, guide.content[0]!.text);
        return guide.content[0]!.text;
    }))].join("\n");
    assert.doesNotMatch(said, /buy (some |more )?credits|credit packs?|upgrade your/i);
});

test("OpenAI finds its token, and only when there is one", async () => {
    const without = await setup().app.request("/.well-known/openai-apps-challenge");
    assert.equal(without.status, 404);
    const response = await setup({ config: { openAiChallenge: "token-123" } }).app.request("/.well-known/openai-apps-challenge");
    assert.deepEqual([response.status, await response.text()], [200, "token-123"]);
    assert.match(response.headers.get("content-type")!, /^text\/plain/);
});
