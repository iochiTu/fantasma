import { storyListResponseSchema, storyResponseSchema, type StorySummary } from "@fantasmai/contracts";
import { deleteProjects, renameProject } from "@workbench/lib/canvas/project-actions";
import { useCanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import { useCreateSessionStore } from "@workbench/stores/use-create-session-store";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cloudFetch, cloudJson } from "../api";
import { keepInAccount } from "../clipping/account";
import { isOwnKeyMode } from "../mode";
import { deleteShortProject, patchShortProject, readShortProject, useShortProjects } from "../shorts/store";
import { storiesApi } from "../stories/api";
import { syncShortToCloud, syncStoryToCloud } from "../stories/cloud-sync";
import type { LocalStory } from "../stories/local-model";
import { onStoryChange, readStories } from "../stories/local-store";
import { deleteTranscript, patchTranscript, useTranscripts } from "../transcripts/store";
import { lookAtVideos, useVideos, videosApi } from "../video/api";
import { isInAccount, mergeProjects, type Part, type Project } from "./merge";

const LOOK_EVERY_MS = 45_000;

async function accountStories(signal: AbortSignal): Promise<StorySummary[]> {
    const all: StorySummary[] = [];
    let cursor: string | null = null;
    do {
        const page: { stories: StorySummary[]; nextCursor: string | null } = await cloudJson(`/v1/stories?${new URLSearchParams({ limit: "50", ...(cursor ? { cursor } : {}) })}`, storyListResponseSchema, { signal });
        all.push(...page.stories);
        cursor = page.nextCursor;
    } while (cursor);
    return all;
}

/** What the account has, looked at again now and then. With the user's own keys nothing is asked. */
function useAccount(enabled: boolean) {
    const videos = useVideos(enabled), [stories, setStories] = useState<StorySummary[]>(), [problem, setProblem] = useState<Error>(), [round, setRound] = useState(0);
    useEffect(() => {
        if (!enabled) return;
        const controller = new AbortController(), { signal } = controller;
        const look = async () => {
            if (document.hidden) return;
            try {
                const found = await accountStories(signal);
                if (signal.aborted) return;
                setStories(found);
                setProblem(undefined);
            } catch (error) { if (!signal.aborted) setProblem(error instanceof Error ? error : new Error(String(error))); }
        };
        // The videos may be the menu's, read a while ago.
        lookAtVideos();
        void look();
        const timer = setInterval(() => void look(), LOOK_EVERY_MS), back = () => void look();
        document.addEventListener("visibilitychange", back);
        return () => { controller.abort(); clearInterval(timer); document.removeEventListener("visibilitychange", back); };
    }, [enabled, round]);
    const found = useMemo(() => (videos.data && stories ? { videos: videos.data.videos, stories } : undefined), [videos.data, stories]);
    return { found, problem: problem ?? videos.problem, again: useCallback(() => setRound((count) => count + 1), []) };
}

/** The stories in this browser, once they are read. */
export function useLocalStories(): LocalStory[] | undefined {
    const [stories, setStories] = useState<LocalStory[]>();
    useEffect(() => {
        let live = true;
        const read = () => void readStories().then((all) => { if (live) setStories(all); }, (error: unknown) => { console.error("[projects] stories couldn't be read", error); if (live) setStories([]); });
        read();
        const stop = onStoryChange(read);
        return () => { live = false; stop(); };
    }, []);
    return stories;
}

/** Every project, once this browser's own are read; the account's join them when they are known. */
export function useProjects() {
    const signedIn = !isOwnKeyMode(), { found, problem, again } = useAccount(signedIn);
    const { projects: shorts } = useShortProjects(), local = useLocalStories(), transcripts = useTranscripts();
    const canvases = useCanvasStore((state) => state.projects), canvasesRead = useCanvasStore((state) => state.hydrated);
    const talks = useCreateSessionStore((state) => state.sessions), talksRead = useCreateSessionStore((state) => state.hydrated);
    useEffect(() => { void useCreateSessionStore.getState().load(); }, []);
    const projects = useMemo(() => (shorts && local && transcripts && canvasesRead && talksRead ? mergeProjects({ ...found, shorts, local, transcripts, canvases, talks }) : undefined),
        [found, shorts, local, transcripts, canvases, canvasesRead, talks, talksRead]);
    return { projects, signedIn, accountRead: !signedIn || Boolean(found), problem, again };
}

const storyAt = (id: string) => `/v1/stories/${encodeURIComponent(id)}`;

const RENAME: Record<Part["in"], (id: string, title: string) => Promise<unknown>> = {
    video: (id, title) => videosApi.update(id, { title }),
    account: async (id, title) => {
        const { story } = await cloudJson(storyAt(id), storyResponseSchema);
        await cloudJson(storyAt(id), storyResponseSchema, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: story.version, title }) });
    },
    short: (id, title) => patchShortProject(id, (now) => ({ ...now, title })),
    story: async (id, title) => storiesApi.update(id, { version: (await storiesApi.get(id)).story.version, title }),
    transcript: (id, title) => patchTranscript(id, (now) => ({ ...now, title })),
    canvas: renameProject,
    talk: (id, title) => useCreateSessionStore.getState().renameSession(id, title),
};
const REMOVE: Record<Part["in"], (id: string) => Promise<unknown>> = {
    video: videosApi.remove,
    account: (id) => cloudFetch(storyAt(id), { method: "DELETE" }),
    short: deleteShortProject, story: storiesApi.delete, transcript: deleteTranscript,
    canvas: (id) => deleteProjects([id]),
    talk: (id) => useCreateSessionStore.getState().removeSession(id),
};

export async function rename(project: Project, title: string) {
    for (const part of project.parts) await RENAME[part.in](part.id, title);
}

/** The account's copy goes first: when that fails, nothing is gone. */
export async function remove(project: Project, where: "everywhere" | "browser") {
    const parts = project.parts.filter((part) => where === "everywhere" || !isInAccount(part));
    for (const part of [...parts].sort((a, b) => Number(isInAccount(b)) - Number(isInAccount(a)))) await REMOVE[part.in](part.id);
}

export async function copyToAccount({ parts: [part] }: Project) {
    if (part?.in === "story") await syncStoryToCloud(part.id);
    if (part?.in === "transcript") await keepInAccount(part.id, true);
    if (part?.in === "short") {
        const short = await readShortProject(part.id);
        if (short) await syncShortToCloud(short);
    }
}
