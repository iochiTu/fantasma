import { ASSISTANT_CHATS, chatAssistant, type ApiKey, type VideoSummary } from "@fantasmai/contracts";
import type { WishShape } from "../create/wish";

/** What the pages for assistants work out (REDESIGN_PLAN.md, "Assistants"). Pure but for this browser's storage; tested in tests/assistants.test.ts. */

/** `allowed`: it may use the account, and hasn't yet. We never say "connected" before its first request. */
export type Standing = "allowed" | "connected" | "expired";
export function standingOf({ lastUsedAt, expiresAt }: ApiKey, now: number): Standing {
    if (expiresAt !== undefined && Date.parse(expiresAt) <= now) return "expired";
    return lastUsedAt ? "connected" : "allowed";
}

/** What the page lists as assistants: every connected app, and the keys something has used. A key nobody has used yet is only a key. */
export const assistantsOf = (keys: readonly ApiKey[]): ApiKey[] =>
    keys.filter((key) => key.kind === "app" || key.lastUsedAt).sort((a, b) => (b.lastUsedAt ?? b.createdAt).localeCompare(a.lastUsedAt ?? a.createdAt));

/** The ones that can be asked for something now, the one used last first; one for each name, since the user knows them by it. */
export function usableAssistants(keys: readonly ApiKey[], now: number): ApiKey[] {
    const names = new Set<string>();
    return assistantsOf(keys).filter((key) => standingOf(key, now) === "connected" && !names.has(key.name) && Boolean(names.add(key.name)));
}

/** Where a new chat with it begins, or nothing for one that lives in a terminal or an editor. */
export function chatOf(name: string): string | undefined {
    const chat = chatAssistant(name);
    return chat && ASSISTANT_CHATS[chat];
}

export const CHAT_PATHS = ["claude", "chatgpt", "gemini", "grok"] as const;
/** What the user is connecting: one of the chats with steps of its own, or anything else. */
export type Connecting = (typeof CHAT_PATHS)[number] | "other";
export const isConnecting = (value: string | null): value is Connecting => value === "other" || (CHAT_PATHS as readonly (string | null)[]).includes(value);

/** What was known of each key when connecting began. Compared with it rather than with a time, since this clock and the server's may differ. */
export type Before = ReadonlyMap<string, string | undefined>;
export const noted = (keys: readonly ApiKey[]): Before => new Map(keys.map(({ id, lastUsedAt }) => [id, lastUsedAt]));

/** How far connecting is: the assistant that has been allowed, or has said hello, since it began. */
export function progressOf(keys: readonly ApiKey[], before: Before, connecting: Connecting): { key: ApiKey; standing: "allowed" | "connected" } | undefined {
    const fits = keys.filter((key) => connecting === "other" ? !(CHAT_PATHS as readonly string[]).includes(chatAssistant(key.name) ?? "") || !before.has(key.id) : chatAssistant(key.name) === connecting);
    const hello = fits.find((key) => key.lastUsedAt && (!before.has(key.id) || before.get(key.id) !== key.lastUsedAt));
    if (hello) return { key: hello, standing: "connected" };
    // A key waits in its form until something uses it; only an app was allowed by the user.
    const allowed = fits.find((key) => key.kind === "app" && !key.lastUsedAt);
    return allowed && { key: allowed, standing: "allowed" };
}

// ── How much it may spend ──

export const LIMIT_CHOICES = ["100", "500", "other", "none"] as const;
export type Limit = { choice: (typeof LIMIT_CHOICES)[number]; other: string };
/** A new assistant starts with 100 credits; one that is there keeps what it has. */
export function limitFrom(creditLimit: number | null | undefined): Limit {
    if (creditLimit === undefined) return { choice: "100", other: "" };
    if (creditLimit === null) return { choice: "none", other: "" };
    return creditLimit === 100 || creditLimit === 500 ? { choice: String(creditLimit) as "100" | "500", other: "" } : { choice: "other", other: String(creditLimit) };
}
const MOST = 10_000_000;
/** In credits, null for none, undefined while it isn't a number that can be used. */
export function limitOf({ choice, other }: Limit): number | null | undefined {
    if (choice === "none") return null;
    const credits = Number(choice === "other" ? other : choice);
    return Number.isInteger(credits) && credits > 0 && credits <= MOST ? credits : undefined;
}

// ── Asking ──

/** What the box said when an assistant was asked, to have it made here after all. */
export type SlipWish = { brief: string; kind: string; shape: WishShape; targetSec: number; language: string; photos: string[] };
/** A note of what was asked for in an assistant, until its plan is here. It stays in this browser. `name` is empty for one that isn't connected. */
export type Slip = { name: string; at: string; text: string; wish: SlipWish };

const SLIP_KEY = "fantasmai:askedIn", LAST_KEY = "fantasmai:lastAssistant";
/** After this long nobody is waiting any more. */
const SLIP_MS = 24 * 60 * 60_000;

/** The video that answers it: the first one by that assistant after it was asked. */
export function answerTo(slip: Slip, videos: readonly VideoSummary[]): VideoSummary | undefined {
    return videos.filter(({ askedIn, createdAt }) => askedIn !== undefined && (!slip.name || askedIn === slip.name) && Date.parse(createdAt) > Date.parse(slip.at) - 5_000)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
}
export function readSlip(now: number): Slip | undefined {
    try {
        const slip = JSON.parse(localStorage.getItem(SLIP_KEY) ?? "null") as Slip | null;
        return slip && typeof slip.text === "string" && typeof slip.wish?.brief === "string" && now - Date.parse(slip.at) < SLIP_MS ? slip : undefined;
    } catch { return undefined; }
}
export function keepSlip(slip: Slip | undefined) {
    try { if (slip) localStorage.setItem(SLIP_KEY, JSON.stringify(slip)); else localStorage.removeItem(SLIP_KEY); } catch { /* it is only a reminder */ }
}

export function chosenAssistant(usable: readonly ApiKey[]): ApiKey | undefined {
    let last: string | null = null;
    try { last = localStorage.getItem(LAST_KEY); } catch { /* the one used last */ }
    return usable.find(({ id }) => id === last) ?? usable[0];
}
export function rememberAssistant({ id }: ApiKey) {
    try { localStorage.setItem(LAST_KEY, id); } catch { /* asked again next time */ }
}
