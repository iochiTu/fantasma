import { spawn } from "node:child_process";
import { extname } from "node:path";
import { APP_PAGES, SHOW_FILES_IN_CHAT, SHOW_IN_CHAT, appAddress, appProjectIdSchema, madeAddress, madeIdSchema, projectAt, type AppPage } from "@fantasmai/contracts";
import { z } from "zod";
import type { Cloud } from "./cloud";
import { UserError, type Library } from "./library";

declare const __WEB_URL__: string;
/** The web app this file was built for (build.mjs). */
export const BUILT_FOR = typeof __WEB_URL__ === "string" ? __WEB_URL__ : "";

export const openAppInput = {
    page: z.enum(Object.keys(APP_PAGES) as [AppPage, ...AppPage[]]).optional().describe("Default home. \"assistants\": where the user lets you work in their browser (\"Let my assistants use this browser\"). library: Assets."),
    project: appProjectIdSchema.optional().describe("Or one project: canvas/…, short/…, story/… or clips/… from list_app_projects"),
    file: z.string().regex(/^m_[0-9a-f]+$/).optional().describe("Or a finished video, picture or sound on this computer (m_…): it opens in the user's own player, not in the web app."),
};
/** Only with an account, which keeps what was made. */
export const openMadeInput = { ...openAppInput, made: madeIdSchema.optional().describe("Or the page of something made in the account: a file (a_…), a job (job_…) or a story (st_…). It is the page behind a result's link.") };

/** What the system's own players open. A file is noted here by its bytes, but the system goes by its name: a "video" named .command would be run. */
const PLAYED = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv", ".png", ".jpg", ".jpeg", ".webp", ".mp3", ".m4a", ".aac", ".wav", ".ogg", ".flac"]);

/** Only an address of our own web app: https, or this same computer in development. */
export function webAppAddress(value: string | undefined): string | undefined {
    if (!value?.trim() || !URL.canParse(value.trim())) return undefined;
    const { protocol, origin, hostname } = new URL(value.trim());
    return protocol === "https:" || (protocol === "http:" && (hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1")) ? origin : undefined;
}

export async function findWebApp(cloud: Pick<Cloud, "webApp"> | null, env: NodeJS.ProcessEnv = process.env): Promise<string> {
    const found = webAppAddress(env.FANTASMAI_WEB_URL) ?? webAppAddress(await cloud?.webApp().catch(() => undefined)) ?? webAppAddress(BUILT_FOR);
    if (!found) throw new UserError("The web app's address isn't known here. Ask the user to open Fantasmai in their browser themselves.");
    return found;
}

/** The user's own browser, by the system's way of opening a link. The address is one argument and no shell reads it. */
export const openCommand = (url: string, platform: NodeJS.Platform = process.platform): [string, string[]] =>
    platform === "darwin" ? ["open", [url]] : platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];

export function openInBrowser(url: string): Promise<boolean> {
    const [command, args] = openCommand(url);
    return new Promise((resolve) => {
        const child = spawn(command, args, { stdio: "ignore", detached: true, windowsHide: true });
        // Some of these stay until the browser closes: no answer after a moment means it is open.
        const timer = setTimeout(() => resolve(true), 3_000);
        child.once("error", () => { clearTimeout(timer); resolve(false); });
        child.once("exit", (code) => { clearTimeout(timer); resolve(code === 0); });
        child.unref();
    });
}

type What = { page?: AppPage; project?: string; file?: string; made?: string };

export async function openApp({ page, project, file, made }: What, cloud: Pick<Cloud, "webApp"> | null, open = openInBrowser, library?: Pick<Library, "get">) {
    if ([page, project, file, made].filter(Boolean).length > 1) throw new UserError("Give one of page, project, file and made, not several.");
    if (file) {
        const item = await library?.get(file);
        if (!item || !PLAYED.has(extname(item.path).toLowerCase())) throw new UserError(`"${item?.name ?? file}" isn't a video, picture or sound that can be opened from here. Give the user its path.`);
        return await open(item.path) ? { opened: true, path: item.path, next: "It is open on the user's screen. Ask what they think of it." } : { opened: false, path: item.path, next: "It couldn't be opened from here. Give the user its path." };
    }
    const webApp = await findWebApp(cloud), link = made ? madeAddress(webApp, made) : appAddress(webApp, { page, project });
    if (!await open(link)) return { opened: false, link, next: "The browser couldn't be opened from here. Give the user the link." };
    return {
        opened: true, link,
        next: made ? "It is open in the user's browser; they may have to sign in first. Ask what they think of it." : page === "assistants" ? "Ask the user to sign in if they aren't, and to turn on \"Let my assistants use this browser\". Then repeat the call that needed it."
            : cloud ? "The page needs a few seconds. If you work on something there, call list_app_projects now; an answer \"not_open\" with reason \"switched_off\" means page \"assistants\" is needed." : "It is open in the user's browser. They work in it themselves.",
    };
}

/** The server's advice as it holds on this computer: its cards aren't shown here, but a page or a file can be opened. */
export function adviceHere(next: string): string {
    const said = next.replace(SHOW_IN_CHAT, "").replace(SHOW_FILES_IN_CHAT, "");
    return said === next ? next : `${said} You are on the user's computer: offer to open it for them (open_app with made and the id at the end of link).`;
}

/** Assistants that drew to a voice guessed when things are said, though it is two free calls away. So the voice itself says it. */
export function voiceAdvice(answer: Record<string, unknown> | undefined): string | undefined {
    const job = answer?.job as { kind?: string; status?: string; results?: { id?: string }[] } | undefined, id = job?.results?.[0]?.id;
    if (job?.kind !== "audio" || job.status !== "succeeded" || !id) return undefined;
    return `Will you draw or caption to this voice? Don't guess when things are said: transcribe_media with media "${id}", then read_transcript with words: true, both free, give the time of every word.`;
}

/** What the server says when the app isn't open, for an assistant that can open it here. */
export function mayOpenHere(answer: Record<string, unknown> | undefined): string | undefined {
    if (answer?.status !== "not_open" || answer.reason === "paused") return undefined;
    const link = typeof answer.link === "string" ? answer.link : "", project = projectAt(link);
    const what = answer.reason === "switched_off" ? `{ "page": "assistants" }` : project ? `{ "project": "${project}" }` : `{ "page": "home" }`;
    return `You are on the user's computer: open_app ${what} opens it for them. ${typeof answer.next === "string" ? answer.next : ""}`.trim();
}
