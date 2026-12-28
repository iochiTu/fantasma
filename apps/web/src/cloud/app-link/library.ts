import { LIBRARY_FILE, assetResponseSchema } from "@fantasmai/contracts";
import { t } from "@workbench/lib/i18n";
import { useAssetStore, type Asset } from "@workbench/stores/use-asset-store";
import { CloudApiError, cloudJson } from "../api";
import { copyFile } from "../stories/import";
import { whenFilesLoaded } from "../stories/local-store";
import { CommandProblem } from "./problem";

export const libraryId = (id: string) => `file/${id}`;

/** A file an assistant names, `file/…` of this browser's Library or `a_…` of the account, which is copied here first. */
export async function libraryFile(given: string, field: string, signal: AbortSignal, kinds?: readonly Asset["kind"][]): Promise<Asset> {
    await whenFilesLoaded();
    signal.throwIfAborted();
    let id = LIBRARY_FILE.test(given) ? given.slice("file/".length) : undefined;
    if (!id) {
        try {
            const { asset } = await cloudJson(`/v1/assets/${encodeURIComponent(given)}`, assetResponseSchema, { signal });
            id = await copyFile(asset, signal, t("workbench:cloud.agents.render.source"));
        } catch (error) {
            if (error instanceof CloudApiError && error.status !== undefined && error.status < 500) throw new CommandProblem("no_such_file", field);
            throw error;
        }
    }
    const asset = useAssetStore.getState().assets.find((item) => item.id === id);
    if (!asset || (kinds && !kinds.includes(asset.kind))) throw new CommandProblem("no_such_file", field);
    return asset;
}

export const fileSeconds = (asset: Asset): number | undefined => (typeof asset.metadata?.durationSec === "number" && asset.metadata.durationSec > 0 ? asset.metadata.durationSec : undefined);
