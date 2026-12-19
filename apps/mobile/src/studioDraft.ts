import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

export type StudioMode = "image" | "short" | "story";

// Keep free-form text out of links and navigation history, including while the consent screen is open.
export type StudioDraft = { text: string; references: string[]; shortMode?: "quickClip" | "shortStory" };
let pending: (StudioDraft & { id: string; mode: StudioMode }) | undefined;
let sequence = 0;

export function openStudio(
    mode: StudioMode,
    text: string,
    references: string[] = [],
    options?: { shortMode?: "quickClip" | "shortStory" },
) {
    const id = String(++sequence);
    pending = { id, mode, text, references, ...(options?.shortMode ? { shortMode: options.shortMode } : {}) };
    router.push({ pathname: `/${mode}`, params: { draft: id } });
}

export function useStudioDraft(mode: StudioMode) {
    const { draft } = useLocalSearchParams<{ draft?: string }>();
    const [initial] = useState(() => pending && pending.id === draft && pending.mode === mode ? pending : undefined);
    useEffect(() => {
        if (pending === initial) pending = undefined;
    }, [initial]);
    return initial;
}
