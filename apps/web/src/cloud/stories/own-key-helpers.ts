import type { ModelCatalogEntry, SpeechVoice } from "@fantasmai/contracts";
import type { ModelChannel } from "@infinite-canvas/shared/channels";
import type { ModelCapability } from "@infinite-canvas/shared/models";
import { localEntryNamed } from "../this-computer/state";

/** Unified model choice shared by Cloud catalog models and Own-key configured channel models. */
export type StoryModelOption = {
    id: string;
    label: string;
    badge?: string;
    subtitle?: string;
    catalog?: ModelCatalogEntry;
};

/** Maps Story semantic voices onto standard OpenAI TTS voice names for Own-key audio scripts. */
export const OWN_KEY_VOICE_MAP = {
    "calm-woman": "alloy",
    "wise-woman": "shimmer",
    "friendly-man": "echo",
    "deep-man": "onyx",
    "patient-man": "fable",
} as const satisfies Record<SpeechVoice, string>;

export function ownKeySpeechVoice(voice: SpeechVoice): string {
    return OWN_KEY_VOICE_MAP[voice];
}

/** Flattens user-configured channel groups into selectable Story model options for one capability. */
export function channelModelOptions(channels: readonly ModelChannel[], capability: ModelCapability): StoryModelOption[] {
    const options: StoryModelOption[] = [];
    const seen = new Set<string>();
    for (const channel of channels) {
        const badge = channel.name.trim() || undefined;
        for (const group of channel.groups) {
            for (const model of group.models) {
                if (model.capability !== capability) continue;
                const id = `${group.id}::${model.name}`;
                if (seen.has(id)) continue;
                seen.add(id);
                options.push({ id, label: localEntryNamed(id)?.displayName ?? model.name, ...(badge ? { badge } : {}) });
            }
        }
    }
    return options;
}

/**
 * Picks an Own-key model matching `capability`: requested choice first, else configured default,
 * else the first configured channel model. Stale Cloud IDs (`fantasmai::...`) are skipped automatically.
 */
export function pickOwnKeyModelFromChannels(
    channels: readonly ModelChannel[],
    configuredDefault: string | undefined,
    capability: ModelCapability,
    requested?: string,
): string | undefined {
    const options = channelModelOptions(channels, capability);
    if (!options.length) return undefined;
    const allowed = new Set(options.map((option) => option.id));
    for (const candidate of [requested, configuredDefault]) {
        if (candidate && allowed.has(candidate)) return candidate;
    }
    return options[0]?.id;
}
