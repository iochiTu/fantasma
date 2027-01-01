import type { ApiErrorCode } from "@fantasmai/contracts";
import { REFUSED } from "../shorts/paid-jobs";
import { MIN_BRIEF_CHARS, STORY_LIMITS, splitScript, type CreateVideo, type ProductionKind } from "@fantasmai/contracts";

/** What the box on Home asks for (box.tsx). Pure but for this tab's storage; tested in tests/create-wish.test.ts. */

export const STARTERS = ["sell", "explain", "story", "tip"] as const;
export type Starter = (typeof STARTERS)[number];
export const STARTER_KINDS: Record<Starter, ProductionKind> = { sell: "ad", explain: "explainer", story: "drama", tip: "short" };

export const WISH_SHAPES = { upright: "9:16", wide: "16:9", square: "1:1" } as const;
export type WishShape = keyof typeof WISH_SHAPES;
export const WISH_LENGTHS = [15, 30, 60] as const;

/** It says too little to write from: a few letters, or a starter nobody finished. */
export function saysTooLittle(text: string, starters: readonly string[]): boolean {
    const said = text.trim();
    if (said.length < MIN_BRIEF_CHARS) return true;
    const begun = starters.map((starter) => starter.trim()).filter((starter) => said.startsWith(starter)).sort((a, b) => b.length - a.length)[0];
    return begun !== undefined && said.slice(begun.length).trim().length < 3;
}

/** How much of a line one shot has room for: what is read in about 14 seconds. Longer ones go on over another picture. */
const LINE_ROOM = 210;
export type PastedScript = { title: string; shots: { shows?: string; line?: string }[]; /** Somebody says something in it. */ said: boolean; tooMany: boolean };

/** The shots of a script the user pasted. */
export function pastedScript(text: string): PastedScript {
    const { title, shots } = splitScript(text, { room: LINE_ROOM });
    return {
        title, shots: shots.map(({ prompt, caption }) => ({ ...(prompt ? { shows: prompt } : {}), ...(caption ? { line: caption } : {}) })),
        said: text.trim().length >= MIN_BRIEF_CHARS && shots.some(({ caption }) => caption), tooMany: shots.length > STORY_LIMITS.maxShotsPerScene,
    };
}

/** A pasted script as a wish: `brief` is what the user said it is about, else its own first words. */
export function pastedWish({ title, shots }: PastedScript, about: string, text: string): Pick<CreateVideo, "brief" | "script"> {
    const said = [about, title, text].map((words) => words.trim()).find((words) => words.length >= MIN_BRIEF_CHARS) ?? text;
    return { brief: said.slice(0, STORY_LIMITS.ideaChars), script: { ...(title ? { title } : {}), shots } };
}

/** Whom the user agreed to send their words to, on this browser; asked again only when a company is new. */
const CONSENT_KEY = "fantasmai:videoCompanies";
function agreedTo(): string[] | undefined {
    try {
        const agreed: unknown = JSON.parse(localStorage.getItem(CONSENT_KEY) ?? "null");
        return Array.isArray(agreed) ? agreed : undefined;
    } catch { return undefined; }
}
export function needsConsent(companies: readonly string[]): boolean {
    const agreed = agreedTo();
    return !agreed || companies.some((company) => !agreed.includes(company));
}
export function agreeTo(companies: readonly string[]) {
    try { localStorage.setItem(CONSENT_KEY, JSON.stringify([...new Set([...agreedTo() ?? [], ...companies])])); } catch { /* asked again next time */ }
}

/**
 * The key a wish is sent with. The same wish keeps its key until its answer has arrived, so pressing again after a lost connection finds the
 * plan that is already being written, and nothing is paid twice.
 */
const SENT_KEY = "fantasmai:videoWish";
let memory: string | null = null;
export function keyFor(wish: object): string {
    const said = JSON.stringify(wish);
    try {
        const sent = JSON.parse(sessionStorage.getItem(SENT_KEY) ?? memory ?? "null") as { said: string; key: string } | null;
        if (sent?.said === said) return sent.key;
    } catch { /* a new one */ }
    const key = crypto.randomUUID();
    memory = JSON.stringify({ said, key });
    try { sessionStorage.setItem(SENT_KEY, memory); } catch { /* kept above */ }
    return key;
}
/** Sends something that is paid for with the key it had before, if its answer was lost. */
export async function sendOnce<T>(said: object, work: (key: string) => Promise<T>): Promise<T> {
    try {
        const answer = await work(keyFor(said));
        answered();
        return answer;
    } catch (error) {
        // Refused: nothing has this key. Any other answer leaves that open, so it is kept for the next press.
        if (REFUSED.has((error as { code?: ApiErrorCode } | undefined)?.code)) answered();
        throw error;
    }
}
export function answered() {
    memory = null;
    try { sessionStorage.removeItem(SENT_KEY); } catch { /* nothing there */ }
}
