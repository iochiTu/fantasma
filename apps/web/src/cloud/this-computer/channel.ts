import { THIS_COMPUTER_ADDRESS } from "@fantasmai/contracts";
import { callScripts } from "@infinite-canvas/plugin-sdk/builtin";
import type { ModelChannel } from "@infinite-canvas/shared/channels";
import { builtinPlugin } from "@workbench/lib/plugins/registry";
import { t } from "@workbench/lib/i18n";
import type { ChannelAdapter } from "@workbench/services/channels/runtime";
import { THIS_COMPUTER_ID } from "./models";
import { localModels } from "./state";

const SCRIPT_IDS = { image: "builtin:this-computer-image", video: "builtin:this-computer-video" } as const;

/** Null when it is off or no model is ready. Its address and ids never change: a clip being made is found again by them. */
function localChannel(): ModelChannel | null {
    const models = localModels();
    return models.length ? {
        id: THIS_COMPUTER_ID, name: t("workbench:cloud.thisComputer.title"), baseUrl: THIS_COMPUTER_ADDRESS,
        groups: [{ id: THIS_COMPUTER_ID, name: t("workbench:cloud.thisComputer.title"), apiKey: "", hasApiKey: true, models: models.map(({ id, kind }) => ({ name: id, capability: kind, scriptId: SCRIPT_IDS[kind] })) }],
    } : null;
}

/** The host's channels with this computer's after them. It is never saved with them: what is ready says what it holds. */
export function withThisComputer(inner: ChannelAdapter): ChannelAdapter {
    const add = (channels: ModelChannel[]) => { const local = localChannel(); return local ? [...channels, local] : channels; };
    return {
        async load() { const channels = await inner.load(); return channels && add(channels); },
        async save(channels) { return add(await inner.save(channels.filter(({ id }) => id !== THIS_COMPUTER_ID))); },
        async listModels(channel, group, format, signal) {
            return channel.id === THIS_COMPUTER_ID ? localModels().map(({ id }) => id) : inner.listModels(channel, group, format, signal);
        },
    };
}

/** The workbench asks for a call script before it makes anything; these never run, since adapter.ts takes every call. */
export function registerLocalScripts() {
    for (const capability of ["image", "video"] as const) builtinPlugin.extensions.contribute(callScripts, {
        id: SCRIPT_IDS[capability],
        value: { name: t("workbench:cloud.thisComputer.title"), description: t("workbench:cloud.thisComputer.scriptHint"), capability, source: `throw new Error("Models on this computer run in the local app, not in the browser.");` },
    });
}
