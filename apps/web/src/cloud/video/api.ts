import { videoResponseSchema, videosResponseSchema, type ChangeVideoRequest, type CreateVideo, type StartVideo, type UpdateVideo, type Video, type VideosResponse } from "@fantasmai/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { CloudApiError, cloudFetch, cloudJson } from "../api";
import { refreshCredits } from "../credits";
import { keepLinks, lookAgain } from "./state";

/** Whole videos in the account (`/v1/videos`), whoever asked for them. */

const at = (id: string, path = "") => `/v1/videos/${encodeURIComponent(id)}${path}`;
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
                    if (known?.spent !== now.spent || known?.status !== now.status) void refreshCredits();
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

/** The user's videos for Home; `undefined` until they are known. */
export function useVideos(enabled: boolean) {
    const [data, setData] = useState<VideosResponse>();
    const [problem, setProblem] = useState<Error>();
    const [round, setRound] = useState(0);
    useEffect(() => {
        if (!enabled) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const look = async () => {
            let busy = true;
            if (!document.hidden) try {
                const now = await videosApi.list(controller.signal);
                setData(now);
                setProblem(undefined);
                busy = now.videos.some(({ status }) => status === "writing" || status === "running");
            } catch (error) {
                if (controller.signal.aborted) return;
                setProblem(error instanceof Error ? error : new Error(String(error)));
            }
            if (!controller.signal.aborted) timer = setTimeout(() => void look(), busy ? 10_000 : 45_000);
        };
        const back = () => { if (!document.hidden) { clearTimeout(timer); void look(); } };
        void look();
        document.addEventListener("visibilitychange", back);
        return () => { controller.abort(); clearTimeout(timer); document.removeEventListener("visibilitychange", back); };
    }, [enabled, round]);
    return { data, problem, again: useCallback(() => setRound((count) => count + 1), []) };
}
