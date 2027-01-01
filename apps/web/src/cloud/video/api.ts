import {
    keptFormatResponseSchema, likeVideoResponseSchema, understoodChangeSchema, videoIdeasResponseSchema, videoResponseSchema, videosResponseSchema, type ChangeVideoRequest, type CreateVideo, type MakeVideoCover, type StartVideo, type UpdateVideo, type Video, type VideosResponse,
} from "@fantasmai/contracts";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CloudApiError, cloudFetch, cloudJson } from "../api";
import { refreshCredits } from "../credits";
import { keepLinks, lookAgain } from "./state";

/** Whole videos in the account (`/v1/videos`), whoever asked for them. */

const at = (id: string, path = "") => `/v1/videos/${encodeURIComponent(id)}${path}`;
const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
const send = async (method: string, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Video> =>
    (await cloudJson(path, videoResponseSchema, { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers } })).video;

export const videosApi = {
    list: (signal?: AbortSignal, limit = 12): Promise<VideosResponse> => cloudJson(`/v1/videos?limit=${limit}`, videosResponseSchema, { signal }),
    create: (wish: CreateVideo, key: string) => send("POST", "/v1/videos", wish, { "Idempotency-Key": key }),
    get: async (id: string, { since, waitSec, signal }: { since?: string; waitSec?: number; signal?: AbortSignal } = {}): Promise<Video> => {
        const query = since && waitSec ? `?${new URLSearchParams({ since, wait: String(waitSec) })}` : "";
        return (await cloudJson(at(id, query), videoResponseSchema, { signal })).video;
    },
    start: (id: string, agreed: StartVideo) => send("POST", at(id, "/start"), agreed),
    /** What the user pointed at. Answers a new version of a finished video, else the video itself, with its price; nothing is made yet. */
    change: (id: string, changes: ChangeVideoRequest, key: string) => send("POST", at(id, "/change"), changes, { "Idempotency-Key": key }),
    stop: (id: string) => send("POST", at(id, "/stop"), {}),
    update: (id: string, changes: UpdateVideo) => send("PATCH", at(id), changes),
    // What our text model writes, each for a few credits that its button names (apps/api/src/video-writer.ts).
    ideas: (wish: { about?: string; kind: string; language: string }) => cloudJson("/v1/videos/ideas", videoIdeasResponseSchema, json(wish)),
    openings: (id: string) => send("POST", at(id, "/openings"), {}),
    rewrite: (id: string, note: string) => send("POST", at(id, "/rewrite"), { note }),
    translate: (id: string, language: string, key: string) => send("POST", at(id, "/translate"), { language }, { "Idempotency-Key": key }),
    /** What a sentence means for the shots. It changes nothing. */
    understand: (id: string, text: string) => cloudJson(at(id, "/understand"), understoodChangeSchema, json({ text })),
    /** Large words over one of its pictures, free. Answers the video with its `cover`. */
    cover: (id: string, words: MakeVideoCover) => send("POST", at(id, "/cover"), words),
    keepFormat: (id: string) => cloudJson(at(id, "/format"), keptFormatResponseSchema, json({})),
    /** Without a format it is still being measured: ask again. */
    like: (video: { assetId: string; whose: "mine" | "someone_else" }, signal?: AbortSignal) => cloudJson("/v1/videos/like", likeVideoResponseSchema, { ...json(video), signal }),
    /** A story made step by step becomes a video with one price. */
    finish: (storyId: string) => send("POST", "/v1/videos/finish", { storyId }),
    remove: async (id: string) => { await cloudFetch(at(id), { method: "DELETE" }); },
};

const RETRY_MS = 5_000;
/** At least this long between two looks, however quickly the server answers. */
const LEAST_MS = 1_000;

/** Follows a video while its page is open. `missing`: there is none by that id (a story made step by step, or somebody else's). */
export function useVideo(id: string) {
    const [video, setVideo] = useState<Video>();
    const [missing, setMissing] = useState(false);
    const [problem, setProblem] = useState<Error>();
    const [round, setRound] = useState(0);
    const latest = useRef<Video>(undefined);
    const keep = useCallback((now: Video) => {
        // An older answer that arrives late changes nothing.
        if (latest.current && now.updatedAt < latest.current.updatedAt) return;
        latest.current = keepLinks(latest.current, now, Date.now());
        setVideo(latest.current);
    }, []);

    useEffect(() => {
        const controller = new AbortController(), { signal } = controller;
        const pause = (ms: number) => new Promise<void>((resolve) => {
            const done = () => { clearTimeout(timer); document.removeEventListener("visibilitychange", back); signal.removeEventListener("abort", done); resolve(); };
            const back = () => { if (!document.hidden) done(); }, timer = setTimeout(done, ms);
            document.addEventListener("visibilitychange", back);
            signal.addEventListener("abort", done, { once: true });
        });
        void (async () => {
            let first = true;
            while (!signal.aborted) {
                const known = latest.current, how = known && !first ? lookAgain(known, document.hidden) : undefined;
                if (how && "afterMs" in how) await pause(how.afterMs);
                if (signal.aborted) return;
                const asked = Date.now();
                try {
                    const now = await videosApi.get(id, { signal, ...(how && "waitSec" in how ? { since: known!.updatedAt, waitSec: how.waitSec } : {}) });
                    if (signal.aborted) return;
                    if (known?.spent !== now.spent || known?.status !== now.status) { void refreshCredits(); lookAtVideos(); }
                    keep(now);
                    setProblem(undefined);
                    first = false;
                    if (Date.now() - asked < LEAST_MS) await pause(LEAST_MS);
                } catch (error) {
                    if (signal.aborted) return;
                    if (error instanceof CloudApiError && error.code === "NOT_FOUND") return setMissing(true);
                    setProblem(error instanceof Error ? error : new Error(String(error)));
                    await pause(RETRY_MS);
                }
            }
        })();
        return () => controller.abort();
    }, [id, round, keep]);

    /** After something changed, or for links that ran out. */
    const again = useCallback(() => setRound((count) => count + 1), []);
    /** An answer to something the user did. Following starts afresh: until then it may have been looking only once a minute. */
    const show = useCallback((now: Video) => { keep(now); again(); }, [keep, again]);
    return { video, missing, problem, show, again };
}

const LISTED = 50, BUSY_MS = 10_000, QUIET_MS = 45_000;
type Listed = { data?: VideosResponse; problem?: Error };
const NOTHING: Listed = {};
let listed: Listed = NOTHING, asking: AbortController | undefined, next: ReturnType<typeof setTimeout> | undefined;
const watchers = new Set<() => void>();

async function look() {
    clearTimeout(next);
    asking?.abort();
    const controller = asking = new AbortController();
    if (!document.hidden) {
        try {
            const data = await videosApi.list(controller.signal, LISTED);
            if (controller.signal.aborted) return;
            listed = { data };
        } catch (error) {
            if (controller.signal.aborted) return;
            listed = { ...listed, problem: error instanceof Error ? error : new Error(String(error)) };
        }
        watchers.forEach((watcher) => watcher());
    }
    const busy = !listed.data || listed.data.videos.some(({ status }) => status === "writing" || status === "running");
    if (watchers.size) next = setTimeout(() => void look(), busy ? BUSY_MS : QUIET_MS);
}
const lookWhenBack = () => { if (!document.hidden) void look(); };
function watch(watcher: () => void) {
    watchers.add(watcher);
    if (watchers.size === 1) { document.addEventListener("visibilitychange", lookWhenBack); void look(); }
    return () => {
        watchers.delete(watcher);
        if (watchers.size) return;
        document.removeEventListener("visibilitychange", lookWhenBack);
        clearTimeout(next);
        asking?.abort();
    };
}

/** Reads the list again now, where one is shown: after something changed. */
export function lookAtVideos() { if (watchers.size) void look(); }

const never = () => () => undefined;
/** The user's newest videos, one list for the menu and the pages; `data` is there once they are known. With `enabled` off nothing is asked. */
export function useVideos(enabled: boolean) {
    const now = useSyncExternalStore(enabled ? watch : never, () => (enabled ? listed : NOTHING));
    return { ...now, again: lookAtVideos };
}
