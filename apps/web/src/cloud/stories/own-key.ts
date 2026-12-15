import type { ModelCapability } from "@infinite-canvas/shared/models";
import { useMemo } from "react";
import { decodeGroupModel, useConfigStore, type AiConfig } from "@workbench/stores/use-config-store";
import { CLOUD_GROUP_ID } from "../channels";
import {
    OWN_KEY_VOICE_MAP,
    channelModelOptions,
    ownKeySpeechVoice,
    pickOwnKeyModelFromChannels,
    type StoryModelOption,
} from "./own-key-helpers";

export { OWN_KEY_VOICE_MAP, channelModelOptions, ownKeySpeechVoice, pickOwnKeyModelFromChannels, type StoryModelOption };

const DEFAULT_CONFIG_KEYS = {
    image: "imageModel",
    video: "videoModel",
    audio: "audioModel",
    text: "textModel",
} as const satisfies Record<ModelCapability, keyof AiConfig>;

/** Selects a configured Own-key model for a capability, ignoring stale Cloud model selections. */
export function pickOwnKeyModel(config: AiConfig, capability: ModelCapability, requested?: string): string | undefined {
    const configuredDefault = config[DEFAULT_CONFIG_KEYS[capability]];
    return pickOwnKeyModelFromChannels(
        config.channels,
        typeof configuredDefault === "string" ? configuredDefault : undefined,
        capability,
        requested,
    );
}

/** Replaces persisted `fantasmai::*` model selections when starting in Own-key mode. */
export function clearStaleCloudModelSelections(): void {
    const { config, updateConfig } = useConfigStore.getState();
    const fields = [
        ["model", "image"],
        ["imageModel", "image"],
        ["videoModel", "video"],
        ["textModel", "text"],
        ["audioModel", "audio"],
    ] as const satisfies ReadonlyArray<readonly [keyof AiConfig, ModelCapability]>;
    for (const [field, capability] of fields) {
        const value = config[field];
        if (typeof value !== "string" || !value) continue;
        if (decodeGroupModel(value)?.groupId === CLOUD_GROUP_ID) {
            updateConfig(field, pickOwnKeyModel(config, capability) ?? "");
        }
    }
}

/** Reactive Story model lists and defaults backed by the user's configured workbench channels. */
export function useOwnKeyStoryModels() {
    const config = useConfigStore((state) => state.config);
    return useMemo(() => {
        const imageModels = channelModelOptions(config.channels, "image");
        const videoModels = channelModelOptions(config.channels, "video");
        const speechModels = channelModelOptions(config.channels, "audio");
        const textModels = channelModelOptions(config.channels, "text");
        return {
            imageModels,
            videoModels,
            speechModels,
            textModels,
            defaultImage: imageModels.find((item) => item.id === config.imageModel) ?? imageModels[0],
            defaultVideo: videoModels.find((item) => item.id === config.videoModel) ?? videoModels[0],
            defaultSpeech: speechModels.find((item) => item.id === config.audioModel) ?? speechModels[0],
            defaultText: textModels.find((item) => item.id === config.textModel) ?? textModels[0],
        };
    }, [config.channels, config.imageModel, config.videoModel, config.audioModel, config.textModel]);
}

/** Opens the upstream Channels configuration dialog so the user can add or select API keys. */
export function openChannelSettings(): void {
    useConfigStore.getState().openConfigDialog(false, "builtin:channels");
}
