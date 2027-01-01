import type { SavedLookView } from "@fantasmai/contracts";

/** The form of a look (page.tsx). Pure; tested in tests/looks.test.ts. An empty field is one the look doesn't have. */
export type LookDraft = { name: string; handle: string; accentColor: string; backgroundColor: string; voice: string; captions: string; closingText: string; closingLine: string; usual: boolean };

export const draftOf = (look?: Pick<SavedLookView, "name" | "usual" | "brand">): LookDraft => ({
    name: look?.name ?? "", handle: look?.brand.handle ?? "", accentColor: look?.brand.colors?.accent ?? "", backgroundColor: look?.brand.colors?.background ?? "",
    voice: look?.brand.voice ?? "", captions: look?.brand.captions ?? "", closingText: look?.brand.closing?.title ?? "", closingLine: look?.brand.closing?.line ?? "", usual: look?.usual ?? false,
});

/** Only what changed is sent; what was emptied is taken away. */
export function changedLook(before: LookDraft, now: LookDraft): Record<string, string | boolean | null> {
    const { usual, name, ...parts } = now;
    // Without the words of the card there is no line below them.
    if (!parts.closingText.trim()) parts.closingLine = "";
    return {
        ...(name.trim() && name.trim() !== before.name ? { name: name.trim() } : {}), ...(usual && !before.usual ? { usual: true } : {}),
        ...Object.fromEntries((Object.keys(parts) as (keyof typeof parts)[]).flatMap((key) => { const value = parts[key].trim(); return value === before[key] ? [] : [[key, value || null]]; })),
    };
}
