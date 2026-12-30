import { SHORT_LIMITS } from "@fantasmai/contracts";
import type { WebMode } from "../mode";
import type { ShortProject } from "../shorts/store";

/**
 * The idea a visitor typed on the landing page, kept in this tab until they have signed in (also across the trip to
 * Google or Apple and back). In Cloud mode it then waits in the box on Home (create/box.tsx), which costs nothing until its
 * button is pressed; with own keys it opens as a new Short. No workbench imports: this runs before sign-in.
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

/** The Short an idea from the landing page starts as: still pictures that slowly zoom, which cost the least on the user's own keys too. */
export function ideaProject(project: ShortProject, idea: string): ShortProject {
    return { ...project, topic: idea, visualSource: "ai-image" };
}

/**
 * After the workbench has started and before its router reads the address. With own keys: makes a Short from the idea and points the
 * address at it, without drafting anything, since no key may be set up yet. If that fails the app simply opens on Home.
 */
export async function openPendingIdea(mode: WebMode) {
    const idea = pendingIdea();
    if (mode === "cloud" && location.pathname === "/") return;
    setPendingIdea("");
    if (!idea || location.pathname !== "/") return;
    try {
        const [{ makeShortProject, saveShortProject }, { i18n }] = await Promise.all([import("../shorts/store"), import("@workbench/lib/i18n")]);
        const project = await saveShortProject(ideaProject(makeShortProject(i18n.language), idea));
        history.replaceState(null, "", `/shorts/${encodeURIComponent(project.id)}`);
    } catch (error) {
        console.error("[landing] couldn't open the idea", error);
    }
}
