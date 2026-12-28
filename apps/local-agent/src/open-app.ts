import { spawn } from "node:child_process";
import { APP_PAGES, appAddress, appProjectIdSchema, projectAt, type AppPage } from "@fantasmai/contracts";
import { z } from "zod";
import type { Cloud } from "./cloud";
import { UserError } from "./library";

declare const __WEB_URL__: string;
/** The web app this file was built for (build.mjs). */
const BUILT_FOR = typeof __WEB_URL__ === "string" ? __WEB_URL__ : "";

export const openAppInput = {
    page: z.enum(Object.keys(APP_PAGES) as [AppPage, ...AppPage[]]).optional().describe("Default home. \"assistants\": where the user lets you work in their browser (\"Let my assistants use this browser\"). library: Assets."),
    project: appProjectIdSchema.optional().describe("Or one project: canvas/…, short/…, story/… or clips/… from list_app_projects"),
};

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

export async function openApp({ page, project }: { page?: AppPage; project?: string }, cloud: Pick<Cloud, "webApp"> | null, open = openInBrowser) {
    if (page && project) throw new UserError("Give page or project, not both.");
    const link = appAddress(await findWebApp(cloud), { page, project });
    if (!await open(link)) return { opened: false, link, next: "The browser couldn't be opened from here. Give the user the link." };
    return {
        opened: true, link,
        next: page === "assistants" ? "Ask the user to sign in if they aren't, and to turn on \"Let my assistants use this browser\". Then repeat the call that needed it."
            : cloud ? "The page needs a few seconds. If you work on something there, call list_app_projects now; an answer \"not_open\" with reason \"switched_off\" means page \"assistants\" is needed." : "It is open in the user's browser. They work in it themselves.",
    };
}

/** What the server says when the app isn't open, for an assistant that can open it here. */
export function mayOpenHere(answer: Record<string, unknown> | undefined): string | undefined {
    if (answer?.status !== "not_open" || answer.reason === "paused") return undefined;
    const link = typeof answer.link === "string" ? answer.link : "", project = projectAt(link);
    const what = answer.reason === "switched_off" ? `{ "page": "assistants" }` : project ? `{ "project": "${project}" }` : `{ "page": "home" }`;
    return `You are on the user's computer: open_app ${what} opens it for them. ${typeof answer.next === "string" ? answer.next : ""}`.trim();
}
