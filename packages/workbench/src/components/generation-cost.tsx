import { useSyncExternalStore, type ComponentType } from "react";
import type { AiConfig } from "@workbench/stores/use-config-store";

/** What a generate button would start. Images run as one job per output, as the canvas and Create page send them. */
export type GenerationCostProps = {
    capability: "image" | "video" | "audio" | "text";
    /** The selected model, as the model picker stores it (group and model). */
    model: string;
    count: number;
    showLabel?: boolean;
    /** Optional prompt/text used by character-priced capabilities like speech. */
    prompt?: string;
    config: AiConfig;
};

let provider: ComponentType<GenerationCostProps> | null = null;
const listeners = new Set<() => void>();

/** Lets the host show what a generation costs (e.g. Fantasmai credits) next to the generate buttons. */
export function provideGenerationCost(component: ComponentType<GenerationCostProps> | null) {
    provider = component;
    listeners.forEach((listener) => listener());
}

/** Nothing unless the host provided a cost display. */
export function GenerationCost(props: GenerationCostProps) {
    const Cost = useSyncExternalStore((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => provider);
    return Cost ? <Cost {...props} /> : null;
}
