import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { SUPPORTED_LOCALES } from "@fantasmai/i18n";
import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { i18nFor } from "./i18n";
import type { Signer } from "./serialize";
import type { Services } from "./services";

/**
 * The card a chat shows for a whole video: the plan with its price and a button, its progress, the finished video with its post text
 * (AGENT_PLATFORM_PLAN.md, G); or for single pictures, clips and voices (show_files). One page (video-card/) for every assistant that speaks MCP Apps, as Claude, ChatGPT and Gemini do; the others read
 * the tools' text as before. Its buttons call the same tools as the assistant, so the server checks them in the same way.
 */

// Beside the bundle in production (scripts/build.mjs copies the folder).
const file = (name: string) => readFileSync(new URL(`./video-card/${name}`, import.meta.url), "utf8");

const texts = () => Object.fromEntries(SUPPORTED_LOCALES.map((locale) => {
    const i18n = i18nFor(locale), get = (key: string) => i18n.getResource(locale, "common", key) as Record<string, unknown> | string | undefined;
    const credits = Object.fromEntries(["one", "other"].flatMap((form) => { const text = get(`credits.amount_${form}`); return text ? [[`credits_${form}`, text]] : []; }));
    return [locale, { ...get("card") as Record<string, unknown>, ...credits, waits: get("push.videoWaits") }];
}));

/** Inside a script element nothing may look like its end. */
const inScript = (text: string) => text.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");

export const videoCardPage = () => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fantasmai</title><style>${file("card.css")}</style></head>
<body><main></main><script type="application/json" id="texts">${JSON.stringify(texts()).replace(/</g, "\\u003c")}</script><script type="module">${inScript(file("card.js"))}</script></body></html>`;

const page = videoCardPage();
export const CARD_MIME_TYPE = "text/html;profile=mcp-app";
/** ChatGPT keeps a page by its address, so a changed page needs a new one. */
export const VIDEO_CARD_URI = `ui://fantasmai/video-${createHash("sha256").update(page).digest("hex").slice(0, 10)}.html`;

/** For a tool whose answer the card shows. */
export const SHOWS_CARD = { ui: { resourceUri: VIDEO_CARD_URI } };

/**
 * The card as a resource. It may load files only from where this server keeps them. ChatGPT wants the plugin's own address in `ui.domain`;
 * Claude takes only a name of its own there, so it is left out for everybody else.
 */
export function registerVideoCard(server: McpServer, { sign, address, services }: { sign: Signer; address?: string; services: Pick<Services, "appLink"> }) {
    const answer = async (uri: URL, extra: { _meta?: Record<string, unknown>; requestInfo?: { headers: Record<string, string | string[] | undefined> } }) => {
        const files = new URL((await sign("card/origin")).url).origin, webApp = new URL(services.appLink.address()).origin;
        const chatGpt = extra._meta?.["openai/userAgent"] !== undefined || /openai|chatgpt/i.test(String(extra.requestInfo?.headers["user-agent"] ?? ""));
        return {
            contents: [{
                uri: uri.href, mimeType: CARD_MIME_TYPE, text: page,
                _meta: {
                    ui: { csp: { connectDomains: [], resourceDomains: [files] }, permissions: { clipboardWrite: {} }, prefersBorder: true, ...(chatGpt && address ? { domain: address } : {}) },
                    // Links out of the card can only be allowed here.
                    "openai/widgetCSP": { connect_domains: [], resource_domains: [files], redirect_domains: [...new Set([files, webApp])] },
                },
            }],
        };
    };
    const about = { title: "Fantasmai video", description: "A video's plan, progress or player, or pictures, clips and voices, shown in the chat.", mimeType: CARD_MIME_TYPE };
    server.registerResource("video-card", VIDEO_CARD_URI, about, (uri, extra) => answer(uri, extra));
    // Chats from before the last change ask for the page by its old address.
    server.registerResource("video-card-earlier", new ResourceTemplate("ui://fantasmai/video-{version}.html", { list: undefined }), about, (uri, _variables, extra) => answer(uri, extra));
}
