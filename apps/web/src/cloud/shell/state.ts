import type { VideoSummary } from "@fantasmai/contracts";
import type { Project } from "../projects/merge";
import { asOne, needsAnswer } from "../video/state";

/** Where things are in the new menu, and what Create shows on an ordinary day (REDESIGN_PLAN.md, "Where everything goes"). Pure; tested in tests/shell.test.ts. */

export const PLACES = { create: "/", projects: "/projects", library: "/assets", assistants: "/assistants", learn: "/learn", tools: "/tools" } as const;
export type Place = keyof typeof PLACES;

/** The first part of each address, and the place it belongs to. The canvas itself fills the screen, without the menu. */
const PLACE_OF: Record<string, Place | "profile"> = {
    "": "create", recipes: "create", projects: "projects", made: "projects", assets: "library", assistants: "assistants", learn: "learn", profile: "profile", looks: "profile",
    tools: "tools", shorts: "tools", stories: "tools", clipping: "tools", transcripts: "tools", create: "tools", canvas: "tools", prompts: "tools",
};
export const placeOf = (pathname: string): Place | "profile" | undefined => PLACE_OF[pathname.split("/")[1] ?? ""];

/** The four tabs of a phone: what has none of its own is under Profile. */
export const TABS = ["create", "projects", "library", "profile"] as const;
export type Tab = (typeof TABS)[number];
export const tabOf = (pathname: string): Tab | undefined => {
    const place = placeOf(pathname);
    return place === "assistants" || place === "learn" || place === "tools" ? "profile" : place;
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** A plan nobody answered is forgotten rather than wanted after this; it stays in Projects. */
const PLAN_WAITS_MS = 3 * DAY_MS;
const POST_WITHIN_MS = 14 * DAY_MS;
export const SHOWN_NEEDS = 3;

export type Today = Record<"needs" | "making" | "ready", VideoSummary[]>;

/** What waits for the user, what is being made and what they could post, the newest first. The versions of a video are one. */
export function today(videos: readonly VideoSummary[], now: number): Today {
    const shown = asOne(videos).map((row) => row.shown), age = (at: string) => now - Date.parse(at);
    return {
        needs: shown.filter((video) => needsAnswer(video) && (video.status !== "planned" || age(video.createdAt) < PLAN_WAITS_MS)),
        making: shown.filter(({ status }) => status === "writing" || status === "running"),
        ready: shown.filter(({ status, marks, updatedAt }) => status === "done" && !marks.posted?.length && !marks.notNow && age(updatedAt) < POST_WITHIN_MS),
    };
}

/** Addresses of projects, which Create remembers when they are opened. */
const PROJECT_PATH = /^\/(made|shorts|stories|clipping|transcripts|canvas)\/[^/]+$/;
const REMEMBERED = 12;
export const withOpened = (opened: readonly string[], pathname: string): string[] =>
    PROJECT_PATH.test(pathname) ? [pathname, ...opened.filter((path) => path !== pathname)].slice(0, REMEMBERED) : [...opened];

/** The projects opened last, then those that changed last, without what the page shows already. */
export function lately(projects: readonly Project[], opened: readonly string[], elsewhere: readonly Pick<VideoSummary, "storyId">[], count = 3): Project[] {
    const shown = new Set(elsewhere.map(({ storyId }) => `/made/${encodeURIComponent(storyId)}`));
    const place = ({ path, editor }: Project) => { const at = opened.findIndex((one) => one === path || one === editor); return at < 0 ? Infinity : at; };
    return projects.filter(({ path }) => !shown.has(path)).map((project) => ({ project, at: place(project) }))
        .sort((a, b) => (a.at === b.at ? b.project.updatedAt.localeCompare(a.project.updatedAt) : a.at - b.at)).slice(0, count).map(({ project }) => project);
}
