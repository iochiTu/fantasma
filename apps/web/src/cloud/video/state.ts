import { type Asset, type Video, type VideoShot, type VideoSummary } from "@fantasmai/contracts";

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
        ...now, ...(now.file ? { file: keepLink(before.file, now.file, at) } : {}),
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

/** In a list, what the user should answer comes first; else the newest. A plan is waited for too. */
export const needsAnswer = ({ status }: Pick<VideoSummary, "status">): boolean => status === "planned" || status === "waiting";

/** How many short videos of still pictures the credits are good for; rather too few than too many. */
export function enoughFor(available: number, usual: { writing: number; pictures?: number }): number {
    return usual.pictures ? Math.floor((0.8 * available) / (usual.pictures + usual.writing)) : 0;
}
