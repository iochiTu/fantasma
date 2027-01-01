/**
 * Shows the video card (src/video-card.ts) the way an assistant's chat does, without one: a page that plays the host's part of MCP Apps,
 * with the card in a frame of its own origin under the content policy the server asks for. Its tool calls go to a development API with the
 * dev sign-in (the "api-dev-sign-in" launch entry): `pnpm --filter @fantasmai/api card-preview`, then http://localhost:8795.
 * `?state=` shows a made-up answer instead (states below), `?locale=`, `?theme=dark` and `?width=320` set the chat.
 */
import { createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const API = process.env.PREVIEW_API ?? "http://localhost:8788", PORT = Number(process.env.PORT ?? 8795);
const { hostname } = new URL(API);
if (hostname !== "localhost" && hostname !== "127.0.0.1") throw new Error("Only for a development API on this computer.");

let connected: Promise<Client> | undefined;
const client = () => connected ??= (async () => {
    const response = await fetch(`${API}/v1/api-keys`, { method: "POST", headers: { Authorization: "Bearer dev_card01", "Content-Type": "application/json" }, body: JSON.stringify({ name: "Card preview", expiresInDays: 1 }) });
    const { secret } = await response.json() as { secret: string };
    const made = new Client({ name: "card-preview", version: "1.0.0" });
    await made.connect(new StreamableHTTPClientTransport(new URL(`${API}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${secret}` } } }));
    return made;
})().catch((error) => { connected = undefined; throw error; });

const picture = (hue: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 160"><rect width="90" height="160" fill="hsl(${hue} 45% 40%)"/><circle cx="45" cy="70" r="24" fill="hsl(${hue + 40} 70% 70%)"/></svg>`)}`;
const lines = ["Flamingos aren't born pink.", "They hatch grey, like dust.", "The color comes from tiny shrimp.", "Eat enough of them, and your feathers turn.", "In zoos they fade, unless the cook helps.", "So you are what you eat."];
const script = (pictures: number) => lines.map((voiceover, index) => ({ shot: index + 1, shows: "A flamingo", voiceover, as: "moving picture", ...(index < pictures ? { pictureAssetId: `a_${index}` } : {}) }));
const video = { id: "v_1", storyId: "s_1", title: "Not born pink", version: "some_clips", aspectRatio: "9:16", language: "en", lengthSec: 31.4, spentCredits: 0, kind: "explainer" };
const made = { pictures: "4 of 6", voices: "6 of 6", clips: "0 of 2" };
const versions = [{ version: "pictures", clips: 0, credits: 58 }, { version: "some_clips", clips: 2, credits: 146 }, { version: "all_clips", clips: 6, credits: 410 }];
const shownFile = (index: number) => ({ id: `a_${index}`, kind: "image", url: picture(index * 55), link: "http://localhost:3103/made/a_0", width: 90, height: 160 });
const states: Record<string, { answer: Record<string, unknown>; card?: Record<string, unknown> }> = {
    writing: { answer: { video: { ...video, title: "", status: "writing" }, script: [] } },
    planned: { answer: { video: { ...video, status: "planned" }, script: script(0), price: { total: 146 }, balance: 300, versions } },
    short: { answer: { video: { ...video, status: "planned" }, script: script(0), price: { total: 146 }, balance: 40, versions } },
    long: { answer: { video: { ...video, status: "planned", lengthSec: 912 }, script: [...script(0), ...script(0), ...script(0)], price: { total: 146 }, balance: 3000 }, card: { long: true } },
    running: { answer: { video: { ...video, status: "running", step: "pictures", made, spentCredits: 32, maxCredits: 146 }, script: script(4) } },
    joining: { answer: { video: { ...video, status: "running", step: "render", made: { ...made, pictures: "6 of 6", clips: "2 of 2" }, spentCredits: 140 }, script: script(6) } },
    pictures: { answer: { video: { ...video, status: "waiting", made, spentCredits: 58 }, script: script(6), price: { total: 88 }, balance: 242 }, card: { waitingFor: "pictures" } },
    limit: { answer: { video: { ...video, status: "waiting", made, spentCredits: 58 }, script: script(6), price: { total: 88 }, balance: 242 }, card: { waitingFor: "limit" } },
    computer: { answer: { video: { ...video, status: "waiting", lengthSec: 912, spentCredits: 158 }, script: script(6), price: { total: 8 }, balance: 242 }, card: { waitingFor: "computer", long: true } },
    failed: { answer: { video: { ...video, status: "failed", message: "The provider couldn't finish this. You weren't charged.", spentCredits: 58 }, script: script(5) } },
    stopped: { answer: { video: { ...video, status: "stopped", spentCredits: 20 }, script: script(2) } },
    picture: { answer: { title: "Your red bicycle", files: [shownFile(0)] } },
    pictures3: { answer: { title: "Three covers", files: [shownFile(0), shownFile(1), shownFile(2)] } },
    here: { answer: { video: { ...video, status: "done", onUsersComputer: true, spentCredits: 158 }, post: { caption: "You are what you eat, and flamingos prove it.", hashtags: ["#flamingo", "#animalfacts", "#didyouknow", "#nature"] } } },
};

const host = `<!doctype html><meta charset="utf-8"><title>Card preview</title>
<style>:root{color-scheme:light dark}body{margin:0;font:14px system-ui;padding:12px;background:light-dark(#fff,#1d1d1b);color:light-dark(#111,#eee)}iframe{border:1px solid light-dark(#ddd,#444);border-radius:12px;display:block;width:100%;height:80px}pre{white-space:pre-wrap;font-size:11px;opacity:.7}</style>
<div id="chat"><iframe id="card" title="Card" sandbox="allow-scripts allow-same-origin"></iframe></div><p><button id="plan">Plan a video</button> <button id="show">Show the latest</button></p><pre id="log"></pre>
<script type="module">
const asked = new URLSearchParams(location.search), theme = asked.get("theme") ?? "light", frame = document.getElementById("card"), log = (...words) => { document.getElementById("log").textContent += words.join(" ") + "\\n"; };
document.documentElement.style.colorScheme = theme; document.getElementById("chat").style.width = (asked.get("width") ?? 560) + "px";
const post = (message) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...message }, "*");
const call = async (name, args) => (await fetch("/call", { method: "POST", body: JSON.stringify({ name, arguments: args }) })).json();
let ready, whenReady = new Promise((resolve) => { ready = resolve; });
const show = async (result) => { await whenReady; post({ method: "ui/notifications/tool-result", params: result }); };
addEventListener("message", async ({ source, data }) => {
    if (source !== frame.contentWindow) return;
    const answer = (result) => post({ id: data.id, result });
    if (data.method === "ui/initialize") return answer({ protocolVersion: "2026-01-26", hostInfo: { name: "preview", version: "1" }, hostCapabilities: { serverTools: {}, openLinks: {} }, hostContext: { theme, locale: asked.get("locale") ?? "en-US", displayMode: "inline" } });
    if (data.method === "ui/notifications/initialized") return ready();
    if (data.method === "ui/notifications/size-changed") { frame.style.height = data.params.height + "px"; return; }
    if (data.method === "tools/call") { log("tool", JSON.stringify(data.params)); return answer(asked.has("state") ? { isError: true, content: [{ type: "text", text: JSON.stringify({ error: { message: "This is a made-up state." } }) }] } : await call(data.params.name, data.params.arguments)); }
    log(data.method, JSON.stringify(data.params ?? data.result ?? ""));
    if (data.id !== undefined && data.method) answer({});
});
// Another origin than this page, as in the assistants' apps.
frame.src = location.origin.replace("localhost", "127.0.0.1") + "/card";
if (asked.has("state")) show(await (await fetch("/state?name=" + asked.get("state"))).json());
document.getElementById("plan").onclick = async () => { const shot = (description, voiceover) => ({ description, voiceover }); show(await call("plan_video", { brief: "Why the sea is salty", targetSec: 20, script: { title: "Salt", scenes: [{ shots: [shot("A wave breaks on black rocks", "The sea tastes of stone."), shot("Rain runs down a grey mountain", "Rain washes salt out of the rocks."), shot("A river reaches the sea at dusk", "Rivers carry it down."), shot("White salt on a wooden pier", "The water leaves. The salt stays.")] }] } })); };
document.getElementById("show").onclick = async () => { const { structuredContent } = await call("get_video", {}); show(await call("show_video", { id: structuredContent.videos[0].id, caption: "Every sip is a mountain.", hashtags: ["sea", "science", "didyouknow"] })); };
</script>`;

createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost"), json = (value: unknown) => response.setHeader("Content-Type", "application/json").end(JSON.stringify(value));
    try {
        if (url.pathname === "/") return void response.setHeader("Content-Type", "text/html").end(host);
        if (url.pathname === "/state") {
            const { answer, card } = states[url.searchParams.get("name") ?? ""] ?? {};
            return void json({ structuredContent: answer, content: [], _meta: { "fantasmai/card": { pictures: Object.fromEntries(lines.map((_, index) => [`a_${index}`, picture(index * 55)])), ...card } } });
        }
        if (url.pathname === "/call") {
            const chunks: Buffer[] = [];
            for await (const chunk of request) chunks.push(chunk as Buffer);
            return void json(await (await client()).callTool(JSON.parse(Buffer.concat(chunks).toString())));
        }
        if (url.pathname === "/card") {
            const mcp = await client(), card = (await mcp.listResources()).resources[0]!;
            const page = (await mcp.readResource({ uri: card.uri })).contents[0] as unknown as { text: string; _meta: { ui: { csp: { resourceDomains: string[] } } } };
            const files = page._meta.ui.csp.resourceDomains.join(" ");
            response.setHeader("Content-Security-Policy", `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${files}; media-src 'self' data: ${files}; connect-src 'none'`);
            return void response.setHeader("Content-Type", "text/html").end(page.text);
        }
        response.writeHead(404).end();
    } catch (error) { response.writeHead(500).end(String(error)); }
}).listen(PORT, "127.0.0.1", () => console.log(`Card preview: http://localhost:${PORT}`));
