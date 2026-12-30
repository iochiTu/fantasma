import { MIN_BRIEF_CHARS, type CreateVideo, type ProductionKind } from "@fantasmai/contracts";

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

/** Whom the user agreed to send their words to, on this browser; asked again only when a company is new. */
const CONSENT_KEY = "fantasmai:videoCompanies";
export function needsConsent(companies: readonly string[]): boolean {
    try {
        const agreed: unknown = JSON.parse(localStorage.getItem(CONSENT_KEY) ?? "null");
        return !Array.isArray(agreed) || companies.some((company) => !agreed.includes(company));
    } catch { return true; }
}
export function agreeTo(companies: readonly string[]) {
    try { localStorage.setItem(CONSENT_KEY, JSON.stringify(companies)); } catch { /* asked again next time */ }
}

/**
 * The key a wish is sent with. The same wish keeps its key until its answer has arrived, so pressing again after a lost connection finds the
 * plan that is already being written, and nothing is paid twice.
 */
const SENT_KEY = "fantasmai:videoWish";
let memory: string | null = null;
export function keyFor(wish: CreateVideo): string {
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
export function answered() {
    memory = null;
    try { sessionStorage.removeItem(SENT_KEY); } catch { /* nothing there */ }
}
