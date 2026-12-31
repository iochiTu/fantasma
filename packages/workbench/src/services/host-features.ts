import { useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import type { ModelCapability } from "@infinite-canvas/shared/models";

export type HostModelOptionMeta = {
    label?: string;
    subtitle?: string;
    badge?: string;
};

export type HostModelConstraints = {
    aspectRatios?: readonly string[];
    maxImageCount?: number;
    hideImageExtras?: boolean;
    durationsSec?: readonly number[];
    resolutions?: readonly string[];
    hideVideoCustomDimensions?: boolean;
    audioVoices?: readonly { value: string; label: string }[];
    hideAudioExtras?: boolean;
};

export type HostHomeMode = {
    id: string;
    label: () => string;
    icon?: ComponentType<{ className?: string }>;
    Component: ComponentType;
};

/** A page of the host's own in Settings, after the channels. */
export type HostSettingsTab = { id: string; title: () => string; icon: ReactNode; Content: ComponentType<{ signal: AbortSignal }> };

export type HostHomeHero = {
    badge?: () => string;
    headline?: () => string;
    subtitle?: () => string;
    platforms?: readonly string[];
};

/**
 * Declarative UI and feature overrides a host (such as Fantasmai Cloud) can inject without
 * branching on host internals throughout upstream workbench components.
 */
export type HostFeatures = {
    hiddenSettingsTabs?: readonly string[];
    hideConfigImportExport?: boolean;
    hideGenerationOptionEditor?: boolean;
    settingsTabTitleOverrides?: Partial<Record<string, () => string>>;
    settingsTabs?: readonly HostSettingsTab[];
    /** Everyday settings alongside the language picker, before the editor defaults. */
    preferenceControls?: ComponentType;
    /** Channels the host keeps by itself: usable, but not listed for editing. */
    hiddenChannels?: readonly string[];
    externalAgentComponent?: ComponentType;
    hiddenApplicationActions?: readonly string[];
    disableUrlChannelImport?: boolean;
    /** Shown under the key form of a channel that has no models yet. */
    channelSetupNotice?: ComponentType;
    hiddenCapabilities?: readonly ModelCapability[];
    maxImageCount?: number;
    describeModel?: (model: string) => HostModelOptionMeta | undefined;
    modelConstraints?: (capability: ModelCapability, model: string) => HostModelConstraints | undefined;
    /** Size, length and cover of a video or sound, read without a media element: a hidden tab never loads those. */
    readMediaInfo?: (blob: Blob) => Promise<{ width: number; height: number; durationMs?: number; poster?: Blob } | undefined>;
    sidebarTopAction?: ComponentType<{ collapsed: boolean; folded: boolean }>;
    sidebarSection?: ComponentType;
    rightSidebar?: ComponentType;
    /** What is around every page but an open canvas, in place of the sidebar and top bar. `children` is where the page goes. */
    shell?: ComponentType<{ children: ReactNode }>;
    homeHero?: HostHomeHero;
    homeModes?: readonly HostHomeMode[];
    defaultHomeMode?: string;
    homeModesFirst?: boolean;
};

let current: HostFeatures = {};
const listeners = new Set<() => void>();

export function getHostFeatures(): HostFeatures {
    return current;
}

export function setHostFeatures(features: HostFeatures) {
    current = features;
    listeners.forEach((listener) => listener());
}

export function useHostFeatures(): HostFeatures {
    return useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        () => current,
    );
}
