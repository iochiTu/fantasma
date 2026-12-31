import type { StorySummary, VideoSummary } from "@fantasmai/contracts";
import type { CreateSession } from "@workbench/services/create/logs";
import type { ShortProject } from "../shorts/store";
import type { LocalStory } from "../stories/local-model";
import type { Transcript } from "../transcripts/store";
import { asOne } from "../video/state";

/**
 * Everything the user has made or begun, as one list (REDESIGN_PLAN.md, "Projects"): what the account has and what is only in this browser.
 * A project in both is one row, and so are the versions of a video. Pure, tested in tests/projects.test.ts.
 */

export const PROJECT_KINDS = ["video", "short", "story", "clips", "transcript", "canvas", "pictures"] as const;
export type ProjectKind = (typeof PROJECT_KINDS)[number];
export type ProjectState = "plan" | "making" | "needs" | "finished" | "posted" | "unfinished" | "stopped";
export const PROJECT_FILTERS = ["all", "needs", "making", "finished", "posted"] as const;
export type ProjectFilter = (typeof PROJECT_FILTERS)[number];

/** One record behind a row: `account` is a story there, `video` a whole video there, the others are kept in this browser. */
export type Part = { in: "video" | "account" | "short" | "story" | "transcript" | "canvas" | "talk"; id: string };
export const isInAccount = (part: Part) => part.in === "video" || part.in === "account";

export type Project = {
    key: string;
    kind: ProjectKind;
    title: string;
    /** Left out where a project is never finished: a canvas, a transcript. */
    state?: ProjectState;
    path: string;
    /** Its copy in this browser's editor, when the row opens the account's. */
    editor?: string;
    account: boolean;
    browser: boolean;
    updatedAt: string;
    /** The assistant that asked for it; empty when it didn't say which it is. */
    askedIn?: string;
    cover?: { url: string } | { assetId: string };
    versions: number;
    parts: Part[];
};

export type Sources = {
    /** The account's. Left out while they aren't known: then a link says whether there is a copy. */
    videos?: readonly VideoSummary[];
    stories?: readonly StorySummary[];
    shorts: readonly ShortProject[];
    local: readonly LocalStory[];
    transcripts: readonly Transcript[];
    canvases: readonly { id: string; title: string; updatedAt: string }[];
    talks: readonly CreateSession[];
};

const VIDEO_STATES = { writing: "making", planned: "plan", running: "making", waiting: "needs", done: "finished", failed: "unfinished", stopped: "stopped" } as const satisfies Record<VideoSummary["status"], ProjectState>;
const at = (page: string, id: string) => `/${page}/${encodeURIComponent(id)}`;
const newest = (a: { updatedAt: string }, b: { updatedAt: string }) => b.updatedAt.localeCompare(a.updatedAt);

type Copy = Pick<Project, "kind" | "title" | "path" | "updatedAt" | "cover"> & { state: ProjectState; part: Part; /** The account's story it was copied to or from. */ of?: string };

function shortCopy(short: ShortProject): Copy {
    const drawn = short.shots.find(({ localAssetId, visualKind }) => localAssetId && visualKind === "image") ?? short.shots.find(({ localAssetId }) => localAssetId);
    const cover = drawn?.localAssetId ?? short.renders.at(-1)?.assetId;
    return {
        kind: "short", title: short.title || short.topic, path: at("shorts", short.id), updatedAt: short.updatedAt, part: { in: "short", id: short.id }, of: short.cloudStoryId,
        state: short.shots.some(({ visualStatus, voiceStatus }) => visualStatus === "running" || voiceStatus === "running") ? "making" : short.renders.length ? "finished" : "unfinished",
        ...(cover ? { cover: { assetId: cover } } : {}),
    };
}

function storyCopy(story: LocalStory): Copy {
    const cover = story.scenes.flatMap(({ shots }) => shots).find(({ keyframeAssetId }) => keyframeAssetId)?.keyframeAssetId ?? story.takes.findLast(({ kind, assetId }) => kind === "image" && assetId)?.assetId;
    return {
        kind: "story", title: story.title || story.idea, path: at("stories", story.id), updatedAt: story.updatedAt, part: { in: "story", id: story.id }, of: story.importedFrom,
        state: story.takes.some(({ status }) => status === "queued" || status === "running") ? "making" : story.takes.some(({ target, assetId }) => target === "render" && assetId) ? "finished" : "unfinished",
        ...(cover ? { cover: { assetId: cover } } : {}),
    };
}

export function mergeProjects({ videos, stories, shorts, local, transcripts, canvases, talks }: Sources): Project[] {
    const rows: Project[] = [], known = videos && stories, byVideo = new Set(videos?.map(({ storyId }) => storyId));
    // The newest copy shares the account's row. An older one stays a row of its own, or it could not be opened from here.
    const copies = [...shorts.map(shortCopy), ...local.map(storyCopy)].sort(newest), used = new Set<Copy>();
    const copyOf = (ids: readonly string[]) => {
        const copy = copies.find((one) => one.of && ids.includes(one.of) && !used.has(one));
        if (copy) used.add(copy);
        return copy;
    };

    for (const { shown, all } of asOne(videos ?? [])) {
        const copy = copyOf(all.map(({ storyId }) => storyId));
        rows.push({
            key: shown.id, kind: "video", title: shown.title, path: at("made", shown.storyId), account: true, browser: Boolean(copy), versions: all.length,
            state: shown.status === "done" && shown.marks.posted?.length ? "posted" : VIDEO_STATES[shown.status],
            updatedAt: copy && copy.updatedAt > shown.updatedAt ? copy.updatedAt : shown.updatedAt,
            ...(copy ? { editor: copy.path } : {}), ...(shown.askedIn === undefined ? {} : { askedIn: shown.askedIn }), ...(shown.coverUrl ? { cover: { url: shown.coverUrl } } : copy?.cover ? { cover: copy.cover } : {}),
            parts: [...all.map(({ id }): Part => ({ in: "video", id })), ...(copy ? [copy.part] : [])],
        });
    }
    for (const story of stories ?? []) {
        if (byVideo.has(story.id)) continue;
        const copy = copyOf([story.id]), cover = copy?.cover ?? (story.coverUrl ? { url: story.coverUrl } : undefined);
        rows.push({
            key: story.id, kind: copy?.kind ?? (story.format === "short" ? "short" : "story"), title: copy?.title || story.title || story.idea, path: copy?.path ?? at("made", story.id), account: true, browser: Boolean(copy), versions: 1,
            updatedAt: copy && copy.updatedAt > story.updatedAt ? copy.updatedAt : story.updatedAt, ...(copy ? { state: copy.state } : {}), ...(cover ? { cover } : {}),
            parts: [...(copy ? [copy.part] : []), { in: "account", id: story.id }],
        });
    }
    for (const copy of copies) {
        if (used.has(copy)) continue;
        const { part, of, ...row } = copy;
        rows.push({ ...row, key: part.id, account: Boolean(of && (known ? byVideo.has(of) || stories.some(({ id }) => id === of) : true)), browser: true, versions: 1, parts: [part] });
    }
    for (const transcript of transcripts) {
        const clips = Boolean(transcript.clips?.length), made = transcript.clips?.find(({ assetId }) => assetId)?.assetId, cover = made ?? (transcript.kind === "video" ? transcript.assetId : undefined);
        rows.push({
            key: transcript.id, kind: clips ? "clips" : "transcript", title: transcript.title, path: at(clips ? "clipping" : "transcripts", transcript.id), account: Boolean(transcript.account), browser: true, versions: 1,
            updatedAt: transcript.updatedAt, ...(clips ? { state: made ? "finished" as const : "unfinished" as const } : {}), ...(cover ? { cover: { assetId: cover } } : {}), parts: [{ in: "transcript", id: transcript.id }],
        });
    }
    for (const { id, title, updatedAt } of canvases) rows.push({ key: id, kind: "canvas", title, path: at("canvas", id), account: false, browser: true, updatedAt, versions: 1, parts: [{ in: "canvas", id }] });
    for (const { id, title, updatedAt } of talks) rows.push({ key: id, kind: "pictures", title, path: `/create?session=${encodeURIComponent(id)}`, account: false, browser: true, updatedAt: new Date(updatedAt).toISOString(), versions: 1, parts: [{ in: "talk", id }] });
    return rows.sort(newest);
}

const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** The rows to show. A posted video is finished too, and a plan waits for an answer. */
export function chosenProjects(projects: readonly Project[], { filter, kind, words }: { filter: ProjectFilter; kind?: ProjectKind; words: string }): Project[] {
    const wanted = plain(words).split(/\s+/).filter(Boolean);
    return projects.filter(({ state, kind: is, title }) => (!kind || is === kind)
        && (filter === "all" || state === filter || (filter === "finished" && state === "posted") || (filter === "needs" && state === "plan"))
        && wanted.every((word) => plain(title).includes(word)));
}

/** What would be gone with this browser's data. */
export const onlyHere = (projects: readonly Project[]) => projects.filter(({ account }) => !account).length;

/** What can still be copied to the account: a browser's own work of a kind the account keeps. */
export const canCopy = ({ account, parts: [part] }: Project) => !account && Boolean(part && (part.in === "short" || part.in === "story" || part.in === "transcript"));
