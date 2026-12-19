import "./random-uuid";
import { initializePlugins } from "../services/plugins/runtime";
import { createBrowserStorage } from "../services/storage/browser";
import { prepareBrowserStorage } from "../services/storage/browser-stores";
import { initializeStorage } from "../services/storage/runtime";
import { initializeChannels } from "../services/channels/runtime";
import { initializeModels } from "../services/api/models/runtime";
import { initializeNetwork } from "../services/network/runtime";
import { initializeWorkspaceConfig } from "../services/workspace-config/runtime";
import { createBrowserWorkspaceConfig } from "../services/workspace-config/browser";
import { loadWorkspaceConfig } from "../stores/use-workspace-config-store";
import { initializeStorageInspection } from "../services/storage-inspection/runtime";
import { createBrowserStorageInspection } from "../services/storage-inspection/browser";
import type { ModelAdapter } from "../services/api/models/types";
import type { ChannelAdapter } from "../services/channels/runtime";
import type { PluginAdapter } from "@infinite-canvas/shared/plugins";
import { setHostFeatures, type HostFeatures } from "../services/host-features";

/** Lets a host wrap the browser's adapters, e.g. to add models served by its own API or restrict plugins. */
export type BrowserStartOptions = {
    channels?: (browser: ChannelAdapter) => ChannelAdapter | Promise<ChannelAdapter>;
    models?: (browser: ModelAdapter) => ModelAdapter | Promise<ModelAdapter>;
    plugins?: (browser: PluginAdapter) => PluginAdapter | Promise<PluginAdapter>;
    features?: HostFeatures;
};

export async function startBrowser(options: BrowserStartOptions = {}) {
    if (options.features) setHostFeatures(options.features);
    await prepareBrowserStorage();
    const storage = createBrowserStorage();
    initializeStorage(storage);
    initializeStorageInspection(createBrowserStorageInspection());
    initializeWorkspaceConfig(createBrowserWorkspaceConfig());
    await loadWorkspaceConfig();
    const { createBrowserNetwork } = await import("../services/network/browser");
    initializeNetwork(createBrowserNetwork());
    // 模型脚本库在导入时读取存储，必须等存储初始化后再加载。
    const { createBrowserModels } = await import("../services/api/models/browser");
    const { createBrowserChannels } = await import("../services/channels/browser");
    const browserChannels = createBrowserChannels();
    initializeChannels(options.channels ? await options.channels(browserChannels) : browserChannels);
    const { loadChannelConfig } = await import("../stores/use-config-store");
    await loadChannelConfig();
    const browserModels = createBrowserModels();
    initializeModels(options.models ? await options.models(browserModels) : browserModels);
    const { createBrowserPlugins } = await import("../services/plugins/browser");
    const browserPlugins = createBrowserPlugins();
    initializePlugins(options.plugins ? await options.plugins(browserPlugins) : browserPlugins);
}
