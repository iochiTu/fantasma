import { BRAND_LIMITS, type Asset, type ChangeVideoRequest, type UnderstoodChange, type Video, type VideoShot, type VideoSummary } from "@fantasmai/contracts";

/** What the page of a whole video shows, worked out from what the server says about it (page.tsx). Pure, tested in tests/video-state.test.ts. */

/** `unwritten`: it was stopped or failed before there was a plan. */
export type VideoLook = "writing" | "unwritten" | "plan" | "making" | "waiting" | "finished" | "failed" | "stopped";

export function lookOf({ status, shots }: Pick<Video, "status" | "shots">): VideoLook {
    if (status === "writing") return "writing";
    if (!shots.length && (status === "failed" || status === "stopped")) return "unwritten";
    return ({ planned: "plan", running: "making", waiting: "waiting", done: "finished", failed: "failed", stopped: "stopped" } as const)[status];
}

/** The part being made now, as a key of cloud.video.state, with how far it is. */
export function makingPart({ step, made }: Pick<Video, "step" | "made">): { part: "cast" | "pictures" | "voice" | "clips" | "joining"; done: number; all: number } {
    const of = { pictures: made.pictures, voice: made.voices, clips: made.clips } as const;
    if (step === "pictures" || step === "voice" || step === "clips") return { part: step, done: of[step][0], all: of[step][1] };
    return { part: step === "planned" || step === "cast" ? "cast" : "joining", done: 0, all: 0 };
}

/** The version whose button is pressed: what the user picked, else the cheapest. */
export const chosenVersion = (versions: Video["versions"], picked: number): Video["versions"][number] | undefined => versions[picked] ?? versions[0];

/** Which words name a version: one with a clip in every shot that could have one says so. */
export function versionName({ version, clips }: Video["versions"][number]): "pictures" | "some" | "all" {
    return !clips ? "pictures" : version === "all_clips" ? "all" : "some";
}

/** What should change in a shot the user pressed. Nothing chosen yet: `how` is missing. */
export type ShotChange = { how?: "picture" | "words" | "move" | "leave"; note: string; line: string };
export type WholeChange = Omit<ChangeVideoRequest, "shots">;

/** What can be asked of a shot: the closing card and the user's own videos aren't drawn from words, and one shot has to stay. */
export function waysToChange(shot: Pick<VideoShot, "as">, all: number): NonNullable<ShotChange["how"]>[] {
    return [...(shot.as === "own" ? [] : ["picture" as const]), ...(shot.as === "card" ? [] : ["words" as const]), ...(shot.as === "picture" ? ["move" as const] : []), ...(all > 1 ? ["leave" as const] : [])];
}

/** The change as it is sent, or nothing while there is none. Shots the user pressed without saying what should change are left alone. */
export function changeRequest(shots: readonly Pick<VideoShot, "id" | "line">[], picks: ReadonlyMap<string, ShotChange>, whole: WholeChange): ChangeVideoRequest | undefined {
    const asked = shots.flatMap(({ id, line = "" }): NonNullable<ChangeVideoRequest["shots"]> => {
        const pick = picks.get(id);
        switch (pick?.how) {
            case "picture": return [{ id, redraw: pick.note.trim() }];
            case "words": return pick.line.trim() === line.trim() ? [] : [{ id, line: pick.line.trim() }];
            case "move": return [{ id, move: true }];
            case "leave": return [{ id, leaveOut: true }];
            default: return [];
        }
    });
    const settings = Object.fromEntries(Object.entries(whole).filter(([, value]) => value)) as WholeChange;
    return asked.length || Object.keys(settings).length ? { ...(asked.length ? { shots: asked } : {}), ...settings } : undefined;
}

/** What a sentence was understood as, as if the user had pointed at it: they look it over and see the price (change.tsx). */
export function understoodAs({ shots = [], ...whole }: NonNullable<UnderstoodChange["change"]>, before: readonly Pick<VideoShot, "id" | "line">[]): { picks: Map<string, ShotChange>; whole: WholeChange } {
    const lineOf = new Map(before.map(({ id, line = "" }) => [id, line]));
    return {
        whole, picks: new Map(shots.map(({ id, redraw, line, move, leaveOut }): [string, ShotChange] => [id, {
            how: leaveOut ? "leave" : redraw !== undefined ? "picture" : line !== undefined ? "words" : move ? "move" : undefined, note: redraw ?? "", line: line ?? lineOf.get(id) ?? "",
        }])),
    };
}

/** What a cover can be made from: pictures drawn for the video, not the card with words that it ends on. */
export const coverShots = ({ shots }: Pick<Video, "shots">): (VideoShot & { picture: Asset })[] => shots.filter((shot): shot is VideoShot & { picture: Asset } => Boolean(shot.picture) && shot.as !== "card");

/** What the form for a cover begins with: the last one as it was made, else the video's name over its first picture. */
export function coverStart({ cover, title, ...video }: Pick<Video, "cover" | "title" | "shots">): { shotId?: string; title: string } {
    const shots = coverShots(video), before = cover && shots.find(({ picture }) => cover.parentAssetIds.includes(picture.id));
    return { shotId: (before ?? shots[0])?.id, title: (cover?.prompt ?? title).slice(0, BRAND_LIMITS.coverTitleChars) };
}

/** The languages it isn't in yet, neither itself nor another version of it. */
export function languagesLeft({ language, copies }: Pick<Video, "language" | "copies">, all: readonly string[]): string[] {
    const base = (tag: string) => tag.split("-")[0]!.toLowerCase(), there = new Set([language, ...copies.flatMap((copy) => copy.language ?? [])].map(base));
    return all.filter((one) => !there.has(base(one)));
}

/** The same sentence about several shots is said once, with their numbers. */
export function warningGroups(warnings: Video["warnings"]): { warning: Video["warnings"][number]; shots: number[] }[] {
    const said = new Map<string, { warning: Video["warnings"][number]; shots: number[] }>();
    for (const warning of warnings) {
        const { shot, ...rest } = warning, key = JSON.stringify(rest), known = said.get(key) ?? { warning, shots: [] };
        if (shot !== undefined && !known.shots.includes(shot)) known.shots.push(shot);
        said.set(key, known);
    }
    return [...said.values()].map(({ warning, shots }) => ({ warning, shots: shots.sort((a, b) => a - b) }));
}

/** A link is kept while it works for another minute, so that nothing that plays or is shown loads again. */
export function keepLink(before: Asset | undefined, now: Asset, at: number): Asset {
    return before?.id === now.id && Date.parse(before.urlExpiresAt) - at > 60_000 ? before : now;
}

export function keepLinks(before: Video | undefined, now: Video, at: number): Video {
    if (!before) return now;
    const pictures = new Map(before.shots.flatMap(({ picture }) => picture ? [[picture.id, picture]] : []));
    return {
        ...now, ...(now.file ? { file: keepLink(before.file, now.file, at) } : {}), ...(now.cover ? { cover: keepLink(before.cover, now.cover, at) } : {}),
        shots: now.shots.map((shot): VideoShot => shot.picture ? { ...shot, picture: keepLink(pictures.get(shot.picture.id), shot.picture, at) } : shot),
    };
}

/** How to look again: held open while Fantasmai works on it, now and then while an assistant may change it. In the background only what is being made. */
export function lookAgain({ status, askedIn }: Pick<Video, "status" | "askedIn">, hidden: boolean): { waitSec: number } | { afterMs: number } {
    if (status === "writing" || status === "running") return { waitSec: 25 };
    return { afterMs: hidden ? 120_000 : askedIn !== undefined || status === "waiting" ? 15_000 : 60_000 };
}

/** What happened that somebody who looks elsewhere wants to know. */
export function newsOf(before: Video["status"] | undefined, now: Video["status"]): "done" | "needs" | undefined {
    if (before === now || (before !== "writing" && before !== "running")) return undefined;
    return now === "done" ? "done" : now === "planned" || now === "waiting" || now === "failed" ? "needs" : undefined;
}

/** The versions of a video as one: shown is the one that waits for an answer, else the newest that wasn't stopped and didn't fail, so that a finished video stays in sight. The list comes newest first and stays so. */
export function asOne<V extends Pick<VideoSummary, "id" | "versionOf" | "status" | "createdAt">>(videos: readonly V[]): { shown: V; all: V[] }[] {
    const groups = new Map<string, V[]>();
    for (const video of videos) groups.set(video.versionOf ?? video.id, [...groups.get(video.versionOf ?? video.id) ?? [], video]);
    return [...groups.values()].map((all) => {
        const newest = [...all].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return { shown: newest.find(needsAnswer) ?? newest.find(({ status }) => status !== "stopped" && status !== "failed") ?? newest[0]!, all };
    });
}
/** A plan is waited for too. */
export const needsAnswer = ({ status }: Pick<VideoSummary, "status">): boolean => status === "planned" || status === "waiting";

/** How many short videos of still pictures the credits are good for; rather too few than too many. */
export function enoughFor(available: number, usual: { writing: number; pictures?: number }): number {
    return usual.pictures ? Math.floor((0.8 * available) / (usual.pictures + usual.writing)) : 0;
}
