import { channelWrites, loadChannelConfig, useConfigStore } from "@workbench/stores/use-config-store";
import { registerLocalScripts } from "./channel";
import { isLocalModel, localModelValue } from "./models";
import { localEntryNamed, localModels, lookAtThisComputer, onThisComputer, thisComputer, turnOffThisComputer } from "./state";

const FIELDS = { image: "imageModel", video: "videoModel" } as const;
export type LocalKind = keyof typeof FIELDS;

/** New pictures or clips start with this model, everywhere (the same choice as Settings → Preferences). */
export const preferLocalModel = (kind: LocalKind, id: string) => useConfigStore.getState().updateConfig(FIELDS[kind], localModelValue(id));

/** The model of this computer that new pictures or clips start with, if the user chose one. */
export const preferredLocalEntry = (kind: LocalKind) => localEntryNamed(useConfigStore.getState().config[FIELDS[kind]]);

export function stopUsingThisComputer() {
    const { config, updateConfig } = useConfigStore.getState();
    // Empty, so that loading the channels again picks one of the others.
    for (const field of Object.values(FIELDS)) if (isLocalModel(config[field])) updateConfig(field, "");
    turnOffThisComputer();
}

/** After the workbench has started, in both modes: the models on offer follow what the local app says. */
export function startThisComputer() {
    registerLocalScripts();
    const names = () => localModels().map(({ id }) => id).join();
    let offered = names();
    onThisComputer(() => {
        if (thisComputer().looking || names() === offered) return;
        offered = names();
        void channelWrites.flush().then(loadChannelConfig).catch((error) => console.error("[this computer] the models couldn't be offered", error));
    });
    void lookAtThisComputer();
}
