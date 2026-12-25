import { SHORT_LIMITS } from "@fantasmai/contracts";
import type { WebMode } from "../mode";
import type { ShortProject } from "../shorts/store";

/**
 * The idea a visitor typed on the landing page, kept in this tab until they have signed in (also across the trip to
 * Google or Apple and back), then opened as a new Short. No workbench imports: this runs before sign-in.
 */
const PENDING_KEY = "fantasmai:pendingIdea";

export function pendingIdea(): string {
    try { return cleanIdea(sessionStorage.getItem(PENDING_KEY) ?? ""); } catch { return ""; }
}

export function setPendingIdea(idea: string) {
    const clean = cleanIdea(idea);
    try {
        if (clean) sessionStorage.setItem(PENDING_KEY, clean);
        else sessionStorage.removeItem(PENDING_KEY);
    } catch { /* private mode: they can type it again in Shorts */ }
}

export function cleanIdea(idea: string): string {
    return idea.trim().slice(0, SHORT_LIMITS.ideaChars).trim();
}

/** Where a new Short made from the idea opens. The script is only drafted by itself in Cloud mode: own keys may not be set up yet. */
export function ideaPath(projectId: string, mode: WebMode): string {
    return `/shorts/${encodeURIComponent(projectId)}${mode === "cloud" ? "?autodraft=1" : ""}`;
}

/**
 * The Short an idea from the landing page starts as. Its scenes are still pictures that slowly zoom: a new account's free
 * credits pay for those, but not for 30 seconds of AI video, which Home's "Create video" still makes.
 */
export function ideaProject(project: ShortProject, idea: string): ShortProject {
    return { ...project, topic: idea, visualSource: "ai-image" };
}

/**
 * After the workbench has started and before its router reads the address: makes a Short from the idea and points the
 * address at it, much as Home's "Create video" does. If that fails the app simply opens on Home.
 */
export async function openPendingIdea(mode: WebMode) {
    const idea = pendingIdea();
    setPendingIdea("");
    if (!idea || location.pathname !== "/") return;
    try {
        const [{ makeShortProject, saveShortProject }, { i18n }] = await Promise.all([import("../shorts/store"), import("@workbench/lib/i18n")]);
        const project = await saveShortProject(ideaProject(makeShortProject(i18n.language), idea));
        history.replaceState(null, "", ideaPath(project.id, mode));
    } catch (error) {
        console.error("[landing] couldn't open the idea", error);
    }
}
