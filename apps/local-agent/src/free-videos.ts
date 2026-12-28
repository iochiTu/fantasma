import { USER_AGENT } from "./download";
import { UserError } from "./library";

const API = "https://commons.wikimedia.org/w/api.php";

type Rendition = { src: string; type?: string; width?: number; height?: number };
type VideoInfo = { url: string; descriptionurl: string; size: number; width: number; height: number; duration?: number; mime: string; derivatives?: Rendition[]; extmetadata?: Record<string, { value: unknown } | undefined> };
export type FreeVideo = { title: string; downloadUrl: string; pageUrl: string; author?: string; license?: string; licenseUrl?: string; durationSec?: number; width?: number; height?: number };

const text = (value: unknown) => typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#039;", "'").replaceAll("&nbsp;", " ").replace(/\s+/g, " ").trim().slice(0, 200) || undefined : undefined;

/** Wikimedia's answer as a short list: the best copy up to 1080p that a browser can read, with whom to credit. */
export function readCommons(body: unknown): FreeVideo[] {
    const pages = (body as { query?: { pages?: { title: string; index?: number; videoinfo?: VideoInfo[] }[] } }).query?.pages ?? [];
    return [...pages].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).flatMap(({ title, videoinfo }) => {
        const info = videoinfo?.[0];
        if (!info) return [];
        const short = (item: { width?: number; height?: number }) => Math.min(item.width ?? 0, item.height ?? 0);
        const copies = (info.derivatives ?? []).filter((copy) => /\.(webm|mp4)$/i.test(new URL(copy.src, API).pathname) && short(copy) <= 1080 && short(copy) > 0).sort((a, b) => short(b) - short(a));
        // Commons lists the original among the copies; Ogg Theora originals (.ogv) can't be read by today's browsers.
        const best: Rendition | undefined = copies[0] ?? (/webm|mp4/.test(info.mime) ? { src: info.url, width: info.width, height: info.height } : undefined);
        if (!best) return [];
        const meta = info.extmetadata ?? {};
        return [{
            title: title.replace(/^File:/, "").replace(/\.\w+$/, ""), downloadUrl: new URL(best.src, API).href, pageUrl: info.descriptionurl,
            author: text(meta.Artist?.value), license: text(meta.LicenseShortName?.value), licenseUrl: text(meta.LicenseUrl?.value),
            durationSec: info.duration ? Math.round(info.duration) : undefined, width: best.width, height: best.height,
        }];
    });
}

const VIDEO_INFO = { prop: "videoinfo", viprop: "url|size|mime|extmetadata|derivatives", viextmetadatafilter: "LicenseShortName|LicenseUrl|Artist" };

/** Wikimedia didn't answer, which says nothing about whether it has such videos. */
export class SearchUnavailable extends UserError {}

/** Wikimedia says when an app asks too often, and for how long to leave it alone. We do. */
const LONGEST_PAUSE_MS = 15_000;
let pausedUntil = 0, last: Promise<unknown> = Promise.resolve();

/** One call, after the ones before it: Wikimedia counts them per minute. Null when it is too busy to answer. */
function ask(params: Record<string, string>): Promise<unknown> {
    const answer = last.then(() => call(params));
    last = answer.catch(() => undefined);
    return answer;
}

async function call(params: Record<string, string>, again = false): Promise<unknown> {
    const pause = pausedUntil - Date.now();
    const askedTooOften = () => new SearchUnavailable(`Wikimedia Commons, where the free videos come from, was asked too often and wants a pause of ${Math.ceil((pausedUntil - Date.now()) / 1000)} seconds.`);
    if (pause > LONGEST_PAUSE_MS) throw askedTooOften();
    if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
    const response = await fetch(`${API}?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!response) throw new SearchUnavailable("Wikimedia Commons, where the free videos come from, can't be reached right now. Check the internet connection or try again in a minute.");
    if (response.status === 429) {
        const seconds = Number(response.headers.get("retry-after"));
        pausedUntil = Date.now() + (seconds > 0 ? seconds : 60) * 1000;
        if (again) throw askedTooOften();
        return call(params, true);
    }
    const body = response.ok ? await response.json().catch(() => null) as { error?: unknown } | null : null;
    return body && !body.error ? body : null;
}

/** Names of Commons' "Videos of …" categories that fit the words, best first: all of them, then each word alone. */
export function categoryQueries(query: string): string[] {
    const words = query.split(/\s+/).filter((word) => word.length > 2);
    return [...new Set([query, ...words])].slice(0, 4).map((words) => `Videos of ${words}`);
}

/**
 * Searches Wikimedia Commons (no account or key needed). Its files are openly licensed or in the public domain. Its full
 * search is often too busy to answer; its category lists still are then, so they are the second try.
 */
export async function findFreeVideos(query: string, limit: number): Promise<FreeVideo[]> {
    const search = { action: "query", generator: "search", gsrnamespace: "6", gsrlimit: String(limit), gsrsearch: `filetype:video ${query}`, ...VIDEO_INFO };
    for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 1500));
        const body = await ask(search);
        if (body) return readCommons(body);
    }
    const names = await Promise.all(categoryQueries(query).map((prefix) => ask({ action: "opensearch", namespace: "14", limit: "3", search: prefix })));
    let answered = false;
    const categories = [...new Set(names.flatMap((body) => (body as [string, string[]] | null)?.[1] ?? []))].slice(0, 4);
    const videos: FreeVideo[] = [];
    for (const category of categories) {
        if (videos.length >= limit) break;
        const body = await ask({ action: "query", generator: "categorymembers", gcmtitle: category, gcmtype: "file", gcmlimit: String(limit), ...VIDEO_INFO });
        if (!body) continue;
        answered = true;
        for (const video of readCommons(body)) if (!videos.some((item) => item.pageUrl === video.pageUrl)) videos.push(video);
    }
    if (!answered) throw new SearchUnavailable("Wikimedia Commons is busy or has nothing for that. Try other words or again in a minute, or find a direct link another way.");
    // Categories list by name, so put the sharpest first.
    return videos.sort((a, b) => Math.min(b.width ?? 0, b.height ?? 0) - Math.min(a.width ?? 0, a.height ?? 0)).slice(0, limit);
}
