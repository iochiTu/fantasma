/**
 * The privacy policy and terms of use. Their text lives in the `legal` i18n namespace; the apps show it
 * as screens and the API serves it as public pages at /legal/privacy and /legal/terms (the URLs the
 * App Store and Google Play listings link to).
 */
export const LEGAL_DOCUMENTS = ["privacy", "terms"] as const;
export type LegalDocument = (typeof LEGAL_DOCUMENTS)[number];

/** Section keys in reading order, under `legal:<document>.sections.<key>`. */
export const LEGAL_SECTIONS = {
    privacy: ["collect", "use", "ai", "share", "posting", "retain", "rights", "security", "children", "changes", "contact"],
    terms: ["account", "credits", "content", "rules", "moderation", "ai", "service", "ending", "liability", "stores", "changes", "contact"],
} as const satisfies Record<LegalDocument, readonly string[]>;

/**
 * Values the documents interpolate. Confirm them (and have counsel review the text) before release;
 * when the text changes in substance, move `updated` and tell users as the documents promise.
 */
export const LEGAL_DETAILS = {
    operator: "Fantasmai",
    email: "support@fantasmai.com",
    minAge: 13,
    /** ISO date shown as "Last updated". */
    updated: "2026-12-30",
} as const;

/**
 * Bump when what the app sends to third-party AI services changes in a way users should agree to again
 * (App Store Review Guideline 5.1.2(i): disclose and ask before sharing personal data with third-party AI).
 */
export const AI_CONSENT_VERSION = 1;

export function isLegalDocument(value: unknown): value is LegalDocument {
    return typeof value === "string" && (LEGAL_DOCUMENTS as readonly string[]).includes(value);
}

/** A section body split into blocks: paragraphs, and runs of "• " lines as lists. */
export type LegalBlock = { kind: "paragraph"; text: string } | { kind: "list"; items: string[] };

export function legalBlocks(body: string): LegalBlock[] {
    return body.split(/\n{2,}/).flatMap((chunk): LegalBlock[] => {
        const blocks: LegalBlock[] = [];
        for (const line of chunk.split("\n").map((part) => part.trim()).filter(Boolean)) {
            if (line.startsWith("• ")) {
                const last = blocks.at(-1);
                if (last?.kind === "list") last.items.push(line.slice(2));
                else blocks.push({ kind: "list", items: [line.slice(2)] });
            } else {
                const last = blocks.at(-1);
                if (last?.kind === "paragraph") last.text += ` ${line}`;
                else blocks.push({ kind: "paragraph", text: line });
            }
        }
        return blocks;
    });
}
