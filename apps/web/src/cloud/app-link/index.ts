import { appCommandResponseSchema, appCommandIdSchema, type AppAnswer, type AppCommand, type AppLinkState } from "@fantasmai/contracts";
import { CloudApiError, cloudFetch, cloudJson } from "../api";
import { readEventStream } from "../sse";
import { mountAssistantBar } from "./bar";
import { appLinkId, appLinkOn, appLinkPaused, setActivity, watchAppLink } from "./state";
import { catchUp, doCommand, isBusy, problemOf, stopMaking } from "./work";

/**
 * Assistants working in this browser (AGENT_PLATFORM_PLAN.md, part 4). While the switch in Agents & API is on, one tab keeps a stream open
 * that tells the server so, claims what assistants ask, does it (work.ts) and answers. That tab is the one the user looked at last.
 */

const LOCK = "fantasmai-app-link";
const CHANNEL = "fantasmai-app-link";
/** The server pings every 20 s. A stream silent for longer is dead (the computer slept, or a proxy dropped it). */
const SILENCE_MS = 70_000;
const RETRY_MS = { first: 1_000, most: 30_000 };
const USED_EVERY_MS = 30_000;
/** A tab that doesn't answer another one within this is asleep, and loses its place. */
const REPLY_MS = 1_200;

const post = (body: Record<string, unknown>): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function tell(state: AppLinkState) {
    return cloudFetch("/v1/app-link", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ link: appLinkId(), state }) })
        .catch((error: unknown) => console.warn("[assistants] the server doesn't know", state, error));
}

let running: AbortController | undefined;
let changing: Promise<unknown> = Promise.resolve();
let commandsRunning = 0;
/** Whether this tab holds the lock. */
let answering = false;

export function startAppLink(userId: string) {
    if (!navigator.locks) return;
    mountAssistantBar();
    let listening: AbortController | undefined;
    watchAppLink(userId, (now, before, here) => {
        listening?.abort();
        listening = undefined;
        // The tab where it was changed tells the server; the others hear of it by storage and only stop listening.
        if (now !== "on") {
            running?.abort(new DOMException("Stopped by the user", "AbortError"));
            void stopMaking();
            if (before && here) void tell(now);
            return;
        }
        listening = new AbortController();
        void hold(listening.signal).catch((error: unknown) => console.warn("[assistants] listening stopped", error));
    });
    let usedAt = 0;
    const used = () => {
        if (document.hidden || !appLinkOn() || appLinkPaused() || !listening) return;
        if (!answering) void takeOver(listening.signal);
        if (Date.now() - usedAt < USED_EVERY_MS) return;
        usedAt = Date.now();
        void tell("used");
    };
    window.addEventListener("focus", used);
    document.addEventListener("visibilitychange", used);
    used();
}

// ── Which tab ───────────────────────────────────────────────────────────────

const channel = new BroadcastChannel(CHANNEL);
let waiting: AbortController | undefined;

channel.onmessage = ({ data }: MessageEvent<{ want?: string; free?: string }>) => {
    if (data.want && answering) channel.postMessage({ [commandsRunning || isBusy() ? "busy" : "free"]: data.want });
};

/** Waits for this browser's lock and listens while it has it. Another tab may take it away: then it waits again. */
async function hold(signal: AbortSignal, steal = false): Promise<void> {
    while (!signal.aborted) {
        const wait = new AbortController();
        waiting = wait;
        const lost = new AbortController();
        try {
            await navigator.locks.request(LOCK, steal ? { steal: true } : { signal: AbortSignal.any([signal, wait.signal]) }, async () => {
                answering = true;
                await listen(AbortSignal.any([signal, lost.signal]));
            });
        } catch (error) {
            if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
        } finally {
            lost.abort();
            answering = false;
        }
        if (wait.signal.aborted) return;
        steal = false;
    }
}

/** The user looks at this tab now, so it answers from here on, unless the other one is in the middle of something. */
async function takeOver(signal: AbortSignal) {
    const me = crypto.randomUUID();
    const reply = await new Promise<"free" | "busy">((resolve) => {
        const timer = setTimeout(() => done("free"), REPLY_MS);
        const heard = ({ data }: MessageEvent<{ free?: string; busy?: string }>) => { if (data.free === me) done("free"); else if (data.busy === me) done("busy"); };
        const done = (answer: "free" | "busy") => { clearTimeout(timer); channel.removeEventListener("message", heard); resolve(answer); };
        channel.addEventListener("message", heard);
        channel.postMessage({ want: me });
    });
    if (reply === "busy" || answering || signal.aborted || document.hidden) return;
    waiting?.abort();
    await hold(signal, true);
}

// ── Listening ───────────────────────────────────────────────────────────────

async function listen(signal: AbortSignal) {
    const link = appLinkId(), seen = new Set<string>();
    await catchUp().catch((error: unknown) => console.warn("[assistants] other tabs' changes weren't read", error));
    let wait = RETRY_MS.first;
    while (!signal.aborted) {
        const connection = new AbortController();
        const disconnect = () => connection.abort();
        signal.addEventListener("abort", disconnect, { once: true });
        let silence = setTimeout(disconnect, SILENCE_MS);
        try {
            await readEventStream(await cloudFetch(`/v1/app-link/events?${new URLSearchParams({ link })}`, { signal: connection.signal }), ({ event, data }) => {
                clearTimeout(silence);
                silence = setTimeout(disconnect, SILENCE_MS);
                wait = RETRY_MS.first;
                if (event !== "command") return;
                const id = appCommandIdSchema.safeParse((JSON.parse(data) as { id?: unknown }).id);
                if (!id.success || seen.has(id.data)) return;
                seen.add(id.data);
                void take(id.data, link);
            });
        } catch (error) {
            if (!connection.signal.aborted) console.warn("[assistants] the stream closed", error);
        } finally {
            clearTimeout(silence);
            signal.removeEventListener("abort", disconnect);
        }
        if (signal.aborted) return;
        await pause(wait);
        wait = Math.min(wait * 2, RETRY_MS.most);
    }
}

const READS = new Set<AppCommand["tool"]>(["list_app_projects", "read_app_project", "view_app_project"]);

async function take(id: string, link: string) {
    commandsRunning += 1;
    try {
        const { command } = await cloudJson(`/v1/app-commands/${encodeURIComponent(id)}/claim`, appCommandResponseSchema, post({ link }));
        // Changes one after another; reading may go on beside them.
        if (READS.has(command.tool)) return await answer(command, link);
        const turn = changing.then(() => answer(command, link));
        changing = turn.catch(() => undefined);
        await turn;
    } catch (error) {
        // Taken back meanwhile, or the switch was just turned off.
        if (!(error instanceof CloudApiError && error.code === "NOT_FOUND")) console.warn("[assistants] a command wasn't done", error);
    } finally { commandsRunning -= 1; }
}

async function answer(command: AppCommand, link: string) {
    running ??= new AbortController();
    if (running.signal.aborted) running = new AbortController();
    const { signal } = running, doing = { tool: command.tool, from: command.from };
    setActivity({ doing });
    let reply: Omit<AppAnswer, "link">;
    try {
        signal.throwIfAborted();
        if (appLinkPaused() || !appLinkOn()) throw new DOMException("Stopped by the user", "AbortError");
        reply = await doCommand(command, signal);
    } catch (error) {
        if (signal.aborted || appLinkPaused()) reply = { problem: { issue: "stopped_by_user", field: "_" } };
        else {
            const problem = problemOf(error);
            if (problem.issue === "app_failed") console.error("[assistants]", command.tool, error);
            reply = { problem };
        }
    } finally { setActivity({ doing: undefined }); }
    await cloudFetch(`/v1/app-commands/${encodeURIComponent(command.id)}/answer`, post({ link, ...reply }));
}
