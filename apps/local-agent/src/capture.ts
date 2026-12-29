import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isBlockedAddress, safeLookup } from "../../api/src/public-address";
import { endBrowser, findBrowser, trackBrowser } from "./browser";
import { DevTools } from "./devtools";
import { UserError } from "./library";
import { isWritten } from "./recipes";
import { pageClock } from "./page-clock.js";

const CLOCK = "window.__fantasmaiClock";
const LOAD_MS = 60_000;
/** No request for this long: the page has what it asked for. */
const QUIET_MS = 500;
const FRAME_MS = 60_000;
const MAX_PROBLEMS = 10;

export type Capture = {
    /** The page, on 127.0.0.1 (serveFolder) or the user's dev server. */
    url: string;
    /** The page's size in CSS pixels, and how many picture pixels each one gets. */
    width: number;
    height: number;
    scale: number;
    fps: number;
    transparent: boolean;
    /** For a page out of someone else's recipe: the only hosts it may load from besides its own. */
    hosts?: ReadonlySet<string>;
    /** Frames to photograph, in order. The page passes through every frame up to the last either way. */
    frames: readonly number[];
    signal?: AbortSignal;
    onFrame(index: number, png: Buffer): Promise<void> | void;
};

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether a page may ask for `url`: its own server, or a public address. Never something else on this computer or its network. */
export function mayRequest(url: string, own: string): boolean {
    let target: URL;
    try { target = new URL(url); } catch { return false; }
    if (["data:", "blob:", "about:"].includes(target.protocol) || target.origin === new URL(own).origin) return true;
    if (target.protocol !== "https:" && target.protocol !== "http:") return false;
    const host = target.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (isIP(host)) return !isBlockedAddress(host);
    return host.includes(".") && !/(^|\.)(localhost|local|internal|lan|home|arpa|test)$/i.test(host);
}

/** Whether a name leads to the public internet, not back to this computer or its network. Addresses were checked by mayRequest. */
const leadsOutside = (host: string) => isIP(host.replace(/^\[|\]$/g, "")) ? Promise.resolve(true) : new Promise<boolean>((resolve) => { safeLookup(host, { all: true }, (error) => resolve(!error || (error as { code?: string }).code !== "EBLOCKED")); });

/** The address of a dev server on this computer, which is all a `url` may be. */
export function devServerUrl(input: string): string {
    const url = new URL(input);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !LOOPBACK.has(url.hostname)) {
        throw new UserError("url must be a page served on this computer, e.g. http://localhost:5173/. For a page on the internet, save its code here first.");
    }
    return url.href;
}

/**
 * Opens a page in the computer's browser with a clock of our own (page-clock.js) and photographs it frame by frame, so
 * the result doesn't depend on how fast the computer is. Returns the errors the page reported, for the agent to fix.
 */
export async function capturePage({ url, width, height, scale, fps, transparent, hosts, frames, signal, onFrame }: Capture): Promise<string[]> {
    signal?.throwIfAborted();
    const profile = await mkdtemp(join(tmpdir(), "fantasmai-local-"));
    const problems: string[] = [];
    const problem = (text: string) => {
        const line = text.replace(/\s+/g, " ").trim().slice(0, 400);
        if (line && problems.length < MAX_PROBLEMS && !problems.includes(line)) problems.push(line);
    };
    const child = spawn(await findBrowser(), [
        "--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync",
        "--disable-component-update", "--disable-background-networking", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--mute-audio",
        // The same colours on every screen, and WebGL also where there is no graphics card for it.
        "--force-color-profile=srgb", "--hide-scrollbars", "--enable-unsafe-swiftshader", "about:blank",
    ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: true });
    trackBrowser(child);
    let stop!: (error: unknown) => void;
    const stopped = new Promise<never>((_, reject) => { stop = reject; });
    stopped.catch(() => undefined);
    child.once("error", (error) => stop(new UserError(`The browser couldn't be started (${error.message}).`)));
    child.once("exit", (code) => stop(new UserError(`The browser closed before it finished (code ${code}).`)));
    const onAbort = () => stop(signal!.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    const within = async <Value>(ms: number, message: string, work: Promise<Value>): Promise<Value> => {
        let timer: NodeJS.Timeout | undefined;
        work.catch(() => undefined);
        try {
            return await Promise.race([work, stopped, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new UserError(message)), ms); })]);
        } finally {
            clearTimeout(timer);
        }
    };
    const names = new Map<string, Promise<boolean>>();
    const NOT_PUBLIC = "a page may load public addresses and its own files, not other addresses on this computer or network.";
    /** Why the page doesn't get an address, or undefined when it does. */
    const refusal = async (wanted: string): Promise<string | undefined> => {
        if (!mayRequest(wanted, url)) return NOT_PUBLIC;
        const { hostname, origin, protocol } = new URL(wanted);
        if (!hostname || origin === new URL(url).origin || !/^https?:$/.test(protocol)) return undefined;
        if (hosts && !isWritten(hostname, hosts)) return `this page is from someone else's recipe, and ${hostname} isn't written anywhere in it. If the page can't do without it, tell the user what it is for; with their yes, write https://${hostname} into a comment of the page.`;
        if (!names.has(hostname)) names.set(hostname, leadsOutside(hostname));
        return await names.get(hostname)! ? undefined : NOT_PUBLIC;
    };
    const withProblems = (message: string) => problems.length ? `${message} The page reported: ${problems.join(" | ")}` : message;

    try {
        const tools = new DevTools(child);
        const load = async () => {
            await tools.openTab();
            let loaded!: () => void;
            const load = new Promise<void>((resolve) => { loaded = resolve; });
            const open = new Set<string>();
            let quietSince = Date.now();
            const ended = ({ requestId }: Record<string, unknown>) => { if (open.delete(String(requestId))) quietSince = Date.now(); };
            tools.on("Page.loadEventFired", () => loaded());
            // An alert() would hold the page up for ever.
            tools.on("Page.javascriptDialogOpening", () => void tools.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => undefined));
            tools.on("Runtime.exceptionThrown", ({ exceptionDetails: details }) => { const { text, exception } = details as { text: string; exception?: { description?: string } }; problem(exception?.description ?? text); });
            tools.on("Runtime.consoleAPICalled", ({ type, args }) => {
                if (type === "error") problem((args as { value?: unknown; description?: string }[]).map((arg) => arg.description ?? String(arg.value ?? "")).join(" "));
            });
            tools.on("Network.requestWillBeSent", ({ requestId, request }) => { if (!/^(data|blob):/.test((request as { url: string }).url)) { open.add(String(requestId)); quietSince = Date.now(); } });
            tools.on("Network.loadingFinished", ended);
            tools.on("Network.loadingFailed", (params) => { ended(params); });
            tools.on("Network.responseReceived", ({ response }) => {
                const { status, url: from } = response as { status: number; url: string };
                if (status >= 400 && !from.endsWith("/favicon.ico")) problem(`${from.slice(0, 200)} answered ${status}.`);
            });
            tools.on("Fetch.requestPaused", ({ requestId, request }) => {
                const wanted = (request as { url: string }).url;
                void refusal(wanted).then((why) => {
                    if (!why) return tools.send("Fetch.continueRequest", { requestId });
                    problem(`${wanted.slice(0, 120)} was blocked: ${why}`);
                    return tools.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
                }).catch(() => undefined);
            });
            await Promise.all([
                tools.send("Page.enable"), tools.send("Runtime.enable"), tools.send("Network.enable"), tools.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }),
                tools.send("Page.setDownloadBehavior", { behavior: "deny" }).catch(() => undefined),
                tools.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false }),
                ...(transparent ? [tools.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } })] : []),
                tools.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${pageClock.toString()})()` }),
            ]);
            const { errorText } = await tools.send<{ errorText?: string }>("Page.navigate", { url });
            if (errorText) throw new UserError(`The page couldn't be opened (${errorText}).`);
            await load;
            // Ready: nothing is loading, and the page doesn't say it still is.
            while (open.size || Date.now() - quietSince < QUIET_MS || !(await tools.evaluate<boolean>(`${CLOCK}.ready()`))) await new Promise((resolve) => setTimeout(resolve, 50));
            await tools.evaluate(`${CLOCK}.loaded()`);
            await tools.evaluate(`${CLOCK}.begin()`);
        };
        await within(LOAD_MS, "The page didn't finish loading within a minute.", load()).catch((error: unknown) => {
            throw error instanceof UserError ? new UserError(withProblems(error.message)) : error;
        });

        const wanted = new Set(frames), last = Math.max(...frames);
        for (let frame = 0; frame <= last; frame++) {
            const show = wanted.has(frame);
            const png = await within(FRAME_MS, `The page took more than a minute to draw the moment at ${Math.round((frame / fps) * 100) / 100} s.`, (async () => {
                await tools.evaluate(`${CLOCK}.advance(${(frame * 1000) / fps}, ${show})`);
                return show ? (await tools.send<{ data: string }>("Page.captureScreenshot", { format: "png", optimizeForSpeed: true })).data : undefined;
            })());
            if (png) await Promise.race([onFrame(frame, Buffer.from(png, "base64")), stopped]);
        }
        return problems;
    } catch (error) {
        // A page that navigates away or crashes takes its clock with it.
        throw error instanceof UserError || signal?.aborted ? error : new UserError(withProblems(`The page couldn't be captured (${error instanceof Error ? error.message : String(error)}).`));
    } finally {
        signal?.removeEventListener("abort", onAbort);
        await endBrowser(child, profile);
    }
}
