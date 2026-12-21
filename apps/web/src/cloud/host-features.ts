import { SPEECH_VOICES, type SpeechVoice } from "@fantasmai/contracts";
import type { ModelCapability } from "@infinite-canvas/shared/models";
import { Clapperboard } from "lucide-react";
import { i18n, t } from "@workbench/lib/i18n";
import { setHostFeatures, type HostFeatures, type HostHomeMode, type HostModelConstraints, type HostModelOptionMeta } from "@workbench/services/host-features";
import { decodeGroupModel } from "@workbench/stores/use-config-store";
import { CloudExternalAgentPanel, SidebarAgentSpotlight } from "./agents";
import { CLOUD_GROUP_ID, catalogEntries, catalogEntry, workbenchCapability } from "./channels";
import { MAX_IMAGES_PER_JOB } from "./generation-options";
import { FantasmaiModelsNotice, formatModelPrices } from "./model-settings";
import { GlobalNewsSidebar } from "./news-sidebar";
import { shortsHomeMode } from "./shorts/widgets";
import { HomeStoriesTab, SidebarStoriesSection } from "./stories/widgets";

const storiesHomeMode: HostHomeMode = {
    id: "stories",
    label: () => t("workbench:cloud.stories.title"),
    icon: Clapperboard,
    Component: HomeStoriesTab,
};

const VOICE_KEYS = {
    "calm-woman": "workbench:cloud.stories.voices.calmWoman",
    "wise-woman": "workbench:cloud.stories.voices.wiseWoman",
    "friendly-man": "workbench:cloud.stories.voices.friendlyMan",
    "deep-man": "workbench:cloud.stories.voices.deepMan",
    "patient-man": "workbench:cloud.stories.voices.patientMan",
} as const satisfies Record<SpeechVoice, string>;

const HIDDEN_SETTINGS_TABS = ["builtin:local-proxy", "builtin:object-storage", "builtin:plugins"] as const;

/** Safe early features passed to startBrowser() in Cloud mode before workbench stores finish loading. */
export function initialCloudHostFeatures(): HostFeatures {
    return {
        hiddenSettingsTabs: HIDDEN_SETTINGS_TABS,
        hideConfigImportExport: true,
        hideGenerationOptionEditor: true,
        disableUrlChannelImport: true,
        maxImageCount: MAX_IMAGES_PER_JOB,
    };
}

/**
 * Early features for Own-key mode: restores upstream Channels, Local Proxy, and Config Import/Export.
 * If a signed-in Cloud session still lives in localStorage, third-party plugins remain blocked to protect it.
 */
export function initialOwnKeyHostFeatures(hasCloudSession: boolean): HostFeatures {
    return {
        hiddenSettingsTabs: hasCloudSession ? ["builtin:object-storage", "builtin:plugins"] : ["builtin:object-storage"],
        hideConfigImportExport: false,
        hideGenerationOptionEditor: false,
        disableUrlChannelImport: false,
    };
}

function describeCloudModel(model: string): HostModelOptionMeta | undefined {
    const selected = decodeGroupModel(model);
    if (selected?.groupId !== CLOUD_GROUP_ID) return undefined;
    const entry = catalogEntry(selected.model);
    if (!entry) return undefined;
    const prices = formatModelPrices(entry, i18n.language);
    return {
        label: entry.displayName,
        badge: t(`workbench:cloud.modelsPage.tiers.${entry.tier}`),
        subtitle: prices.join(" · "),
    };
}

function cloudModelConstraints(capability: ModelCapability, model: string): HostModelConstraints | undefined {
    const selected = decodeGroupModel(model);
    if (selected?.groupId !== CLOUD_GROUP_ID) return undefined;
    const entry = catalogEntry(selected.model);
    if (!entry) return undefined;
    if (capability === "image") {
        return {
            aspectRatios: entry.aspectRatios ?? ["1:1", "16:9", "9:16"],
            maxImageCount: MAX_IMAGES_PER_JOB,
            hideImageExtras: true,
        };
    }
    if (capability === "video") {
        return {
            aspectRatios: entry.aspectRatios ?? ["16:9", "9:16", "1:1"],
            durationsSec: entry.durationsSec,
            resolutions: entry.resolutions,
            hideVideoCustomDimensions: true,
        };
    }
    if (capability === "audio") {
        return {
            audioVoices: SPEECH_VOICES.map((value) => ({ value, label: t(VOICE_KEYS[value]) })),
            hideAudioExtras: true,
        };
    }
    return undefined;
}

const cloudHomeHero = {
    badge: () => t("workbench:cloud.home.badge"),
    headline: () => t("workbench:cloud.home.headline"),
    subtitle: () => t("workbench:cloud.home.subtitle"),
    platforms: ["TikTok", "Instagram Reels", "YouTube Shorts"] as const,
};

/** Registers the full Fantasmai Cloud UI overrides once the catalog and workbench are active. */
export function registerCloudHostFeatures() {
    const hasAudio = catalogEntries().some((entry) => entry.enabled && workbenchCapability(entry) === "audio");
    setHostFeatures({
        ...initialCloudHostFeatures(),
        settingsTabTitleOverrides: {
            "builtin:channels": () => t("workbench:cloud.modelsPage.tab"),
        },
        externalAgentComponent: CloudExternalAgentPanel,
        hiddenCapabilities: hasAudio ? [] : ["audio"],
        describeModel: describeCloudModel,
        modelConstraints: cloudModelConstraints,
        sidebarTopAction: SidebarAgentSpotlight,
        sidebarSection: SidebarStoriesSection,
        rightSidebar: GlobalNewsSidebar,
        homeHero: cloudHomeHero,
        homeModes: [shortsHomeMode, storiesHomeMode],
        defaultHomeMode: "shorts",
        homeModesFirst: true,
    });
}

/** Registers Own-key host features once the workbench stores are initialized (adds Shorts and Stories to Home and Sidebar, and the way back to Fantasmai's models). */
export function registerOwnKeyHostFeatures(hasCloudSession: boolean) {
    setHostFeatures({
        ...initialOwnKeyHostFeatures(hasCloudSession),
        channelSetupNotice: FantasmaiModelsNotice,
        sidebarSection: SidebarStoriesSection,
        homeHero: cloudHomeHero,
        homeModes: [shortsHomeMode, storiesHomeMode],
        defaultHomeMode: "shorts",
        homeModesFirst: true,
    });
}
