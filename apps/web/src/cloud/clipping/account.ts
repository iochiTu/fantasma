import { clippingListSchema, clippingProjectResponseSchema, type ClippingProject } from "@fantasmai/contracts";
import { useSyncExternalStore } from "react";
import { CloudApiError, cloudFetch, cloudJson } from "../api";
import { isOwnKeyMode } from "../mode";
import { deletedFromAccount, noteDeleted, onTranscripts, patchTranscript, readTranscript, readTranscripts, rereadTranscripts, saveTranscript, type Transcript } from "../transcripts/store";
import { contentOf, fromAccount, merged, toSend } from "./account-copy";

/**
 * Keeps the words and clips of long videos in step with the account, for those the user wants there: so the phone and assistants have them
 * (AGENT_PLATFORM_PLAN.md, part 5). Text only, never the video. Every browser keeps working on its own copy; what was changed on both sides
 * is put together, and nothing here is deleted because it was deleted elsewhere.
 */

const CHOICE_KEY = "fantasmai:clipping-account";
const LOCK = "fantasmai-clipping-account";
const SEND_AFTER_MS = 2_000;
const LOOK_EVERY_MS = 60_000;

export const canKeepInAccount = () => !isOwnKeyMode();
function choice(): string | null { try { return localStorage.getItem(CHOICE_KEY); } catch { return null; } }
/** For the switch where a video is added: on until the user turns it off. */
export const keepByDefault = () => canKeepInAccount() && choice() !== "off";
export function setKeepByDefault(keep: boolean) { try { localStorage.setItem(CHOICE_KEY, keep ? "on" : "off"); } catch { /* asked again next time */ } }
/** For a video an assistant adds: only once the user has seen that switch and left it on. */
export const agreedToKeep = () => canKeepInAccount() && choice() === "on";

// ── What went wrong ──

export type SyncProblem = "full" | "failed";
const problems = new Map<string, SyncProblem>(), watchers = new Set<() => void>();
function setProblem(id: string, problem: SyncProblem | undefined) {
    if (problems.get(id) === problem) return;
    if (problem) problems.set(id, problem); else problems.delete(id);
    for (const watcher of watchers) watcher();
}
export const useSyncProblem = (id: string) => useSyncExternalStore((tell) => { watchers.add(tell); return () => { watchers.delete(tell); }; }, () => problems.get(id));

// ── Talking to the account ──

const at = (id: string, action = "") => `/v1/clipping/${encodeURIComponent(id)}${action}`;
const project = async (path: string, init?: RequestInit): Promise<ClippingProject> => (await cloudJson(path, clippingProjectResponseSchema, init)).project;
const isCode = (error: unknown, code: string) => error instanceof CloudApiError && error.code === code;
/** Nothing to do with this project: the rest would fail as well. */
const isGeneral = (error: unknown) => error instanceof CloudApiError && ["NETWORK", "UNAUTHENTICATED", "ACCOUNT_SUSPENDED"].includes(error.code);

/** Records looked at since they last changed: the account has all of them. */
const clean = new Map<string, string>();

async function send(id: string): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt++) {
        const video = await readTranscript(id);
        if (!video?.account) return;
        const content = contentOf(video), body = toSend(content, video.account);
        if (!body) { clean.set(id, video.updatedAt); setProblem(id, undefined); return; }
        try {
            const { version, changedBy, ...saved } = await project(at(id), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
            const { id: _id, updatedAt: _updatedAt, ...base } = saved;
            // The user may have gone on meanwhile: that is sent next.
            await patchTranscript(id, (now) => (now.account ? { ...now, account: { ...now.account, version, base, changedBy } } : now));
        } catch (error) {
            if (!isCode(error, "PROJECT_CHANGED")) throw error;
            await take(id);
        }
    }
}

/** Brings the account's newer copy down and puts the two together. */
async function take(id: string) {
    const theirs = await project(at(id));
    if (await readTranscript(id)) await patchTranscript(id, (now) => (now.account ? merged(now, theirs) : now));
    else if (!deletedFromAccount().includes(id)) await saveTranscript(fromAccount(theirs));
}

/** One project's trouble doesn't keep the others from being saved. */
async function each(ids: readonly string[], work: (id: string) => Promise<void>) {
    for (const id of ids) {
        try { await work(id); } catch (error) {
            if (isGeneral(error)) throw error;
            const full = error instanceof CloudApiError && Object.values(error.fields ?? {}).flat().some((issue) => issue === "too_many_projects" || issue === "too_much_text");
            console.warn("[clipping] not kept in the account", error);
            setProblem(id, full ? "full" : "failed");
            // Not again until it changes, or the app starts anew.
            const video = await readTranscript(id);
            if (video) clean.set(id, video.updatedAt);
        }
    }
}

async function look() {
    const { projects } = await cloudJson("/v1/clipping", clippingListSchema), here = new Map((await rereadTranscripts()).map((video) => [video.id, video])), gone = new Set(deletedFromAccount());
    await each(projects.filter(({ id, version }) => !gone.has(id) && (here.has(id) ? (here.get(id)!.account?.version ?? version) !== version : true)).map(({ id }) => id), take);
    const there = new Set(projects.map(({ id }) => id));
    // Deleted on another device: the user's work here stays, now only here.
    for (const { id, account } of here.values()) if (account?.version && !there.has(id)) await patchTranscript(id, (now) => ({ ...now, account: undefined }));
}

const isUnsent = ({ id, account, updatedAt }: Transcript) => Boolean(account) && clean.get(id) !== updatedAt;
/** What waits to be sent, and in which state. */
const unsent = (all: readonly Transcript[]) => [...all.filter(isUnsent).map(({ id, updatedAt }) => `${id} ${updatedAt}`), ...deletedFromAccount()].join();
/** What the last pass tried: offline, the same isn't tried again at once. */
let tried = "";

/** One tab at a time, each after reading what the others wrote. `looking`: also what other devices changed. */
async function pass(looking: boolean): Promise<void> {
    await navigator.locks.request(LOCK, async () => {
        for (const id of deletedFromAccount()) {
            await cloudFetch(at(id), { method: "DELETE" }).catch((error: unknown) => { if (!isCode(error, "NOT_FOUND")) throw error; });
            noteDeleted(id, false);
        }
        if (looking) await look();
        const all = await rereadTranscripts();
        tried = unsent(all);
        await each(all.filter(isUnsent).map(({ id }) => id), send);
    });
}

let timer: ReturnType<typeof setTimeout> | undefined, started = false, lookNext = false, lastLook = 0;

function soon(delay: number, looking = false) {
    lookNext ||= looking;
    clearTimeout(timer);
    timer = setTimeout(() => {
        const looking = lookNext;
        lookNext = false;
        if (looking) lastLook = Date.now();
        // Offline or signed out: what waits is sent when the browser is back, or with the next look.
        pass(looking).catch((error: unknown) => { if (!isGeneral(error)) console.warn("[clipping]", error); });
    }, delay);
}

/** Runs for as long as the app is open, in Cloud mode only. */
export function startClippingAccount() {
    if (started || !canKeepInAccount() || !navigator.locks) return;
    started = true;
    const looking = () => { if (document.visibilityState === "visible" && Date.now() - lastLook > 10_000) soon(0, true); };
    onTranscripts(() => {
        void readTranscripts().then((all) => { const waiting = unsent(all); if (waiting && waiting !== tried) soon(SEND_AFTER_MS); });
    });
    document.addEventListener("visibilitychange", looking);
    window.addEventListener("focus", looking);
    window.addEventListener("online", () => soon(0, true));
    setInterval(looking, LOOK_EVERY_MS);
    soon(0, true);
}

// ── What the user does ──

/** Keeps a project in the account from now on, or takes it out of there again. It stays in this browser either way. */
export async function keepInAccount(id: string, keep: boolean) {
    noteDeleted(id, !keep);
    setProblem(id, undefined);
    await patchTranscript(id, (now) => ({ ...now, account: keep ? now.account ?? { version: 0 } : undefined }));
    soon(0);
}

export const changeIsFine = (id: string) => patchTranscript(id, (now) => (now.account ? { ...now, account: { ...now.account, seenAt: now.account.changedBy?.at } } : now));

/** Takes back what an assistant changed in the account, and keeps what the user changed since. */
export async function takeBack(id: string) {
    await pass(false);
    await navigator.locks.request(LOCK, async () => {
        const theirs = await project(at(id, "/undo"), { method: "POST" });
        await patchTranscript(id, (now) => (now.account ? merged(now, theirs) : now));
    });
}
