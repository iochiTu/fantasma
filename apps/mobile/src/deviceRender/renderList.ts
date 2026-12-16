/**
 * The list of videos rendered on this phone (pure, tested in tests/deviceRender.test.ts). `localRenders.ts` keeps it
 * per account in AsyncStorage; the files themselves are in the documents folder (`renders/<id>.mp4`).
 */

export type LocalRenderKind = "animatic" | "render" | "short";

export type LocalRender = {
    /** The render's id: its credit hold's id. */
    id: string;
    kind: LocalRenderKind;
    storyId?: string;
    title: string;
    /** The video's file name in the phone's renders folder. */
    fileName: string;
    width: number;
    height: number;
    durationSec: number;
    bytes: number;
    createdAt: string;
    /** The Library file it became, once the user uploaded it. */
    uploadedAssetId?: string;
};

const KINDS = new Set<LocalRenderKind>(["animatic", "render", "short"]);

function isLocalRender(value: unknown): value is LocalRender {
    if (!value || typeof value !== "object") return false;
    const item = value as Record<string, unknown>;
    return typeof item.id === "string" && KINDS.has(item.kind as LocalRenderKind) && typeof item.title === "string"
        && typeof item.fileName === "string" && typeof item.durationSec === "number" && typeof item.bytes === "number"
        && typeof item.createdAt === "string" && typeof item.width === "number" && typeof item.height === "number";
}

/** Reads a saved list, dropping anything broken. */
export function parseRenderList(saved: string | null): LocalRender[] {
    if (!saved) return [];
    try {
        const parsed: unknown = JSON.parse(saved);
        return Array.isArray(parsed) ? sortRenders(parsed.filter(isLocalRender)) : [];
    } catch {
        return [];
    }
}

/** Newest first. */
export function sortRenders(list: readonly LocalRender[]): LocalRender[] {
    return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Adds a render, or replaces the one with its id. */
export function putRender(list: readonly LocalRender[], render: LocalRender): LocalRender[] {
    return sortRenders([...list.filter((item) => item.id !== render.id), render]);
}

export function changeRender(list: readonly LocalRender[], id: string, change: Partial<Omit<LocalRender, "id">>): LocalRender[] {
    return list.map((item) => (item.id === id ? { ...item, ...change } : item));
}

export function dropRender(list: readonly LocalRender[], id: string): LocalRender[] {
    return list.filter((item) => item.id !== id);
}

/** The newest render of a story's animatic or final video on this phone. */
export function latestStoryRender(list: readonly LocalRender[], storyId: string, kind: "animatic" | "render"): LocalRender | undefined {
    return list.find((item) => item.storyId === storyId && item.kind === kind);
}

/**
 * Which video a story card shows: the render on this phone when it is newer than the server's take, or when the take
 * is its own upload (the phone's copy plays without downloading); otherwise the take.
 */
export function preferLocalRender(local: LocalRender | undefined, take: { createdAt?: string; assetId?: string } | undefined): LocalRender | undefined {
    if (!local) return undefined;
    if (!take?.createdAt || (local.uploadedAssetId && take.assetId === local.uploadedAssetId)) return local;
    return local.createdAt >= take.createdAt ? local : undefined;
}
