import type { Asset, GenerationJob } from "@fantasmai/contracts";
import type { FileLink } from "./blobs";
import type { AssetRow, JobRow, Store } from "./store";

/** Turns a storage key into a time-limited link for the current client. */
export type Signer = (key: string) => Promise<FileLink>;

export async function assetToContract(row: AssetRow, sign: Signer): Promise<Asset> {
    const { url, expiresAt } = await sign(row.storageKey);
    return {
        id: row.id,
        kind: row.kind,
        contentType: row.contentType,
        url,
        urlExpiresAt: expiresAt,
        bytes: row.bytes,
        width: row.width,
        height: row.height,
        durationSec: row.durationSec,
        source: row.source,
        prompt: row.prompt,
        modelId: row.modelId,
        jobId: row.jobId,
        parentAssetIds: row.parentAssetIds,
        createdAt: row.createdAt,
    };
}

/** Jobs as clients see them: progress from their tasks, results with signed URLs. */
export async function jobsToContract(store: Store, jobs: JobRow[], sign: Signer): Promise<GenerationJob[]> {
    const ids = jobs.map((job) => job.id);
    const [tasks, assets] = await Promise.all([store.tasksForJobs(ids), store.assetsForJobs(ids)]);
    const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
    return Promise.all(jobs.map(async (job) => {
        const own = tasks.filter((task) => task.jobId === job.id);
        const results = await Promise.all(own.flatMap((task) => {
            const asset = task.assetId ? assetsById.get(task.assetId) : undefined;
            return asset ? [assetToContract(asset, sign)] : [];
        }));
        return {
            id: job.id,
            kind: job.kind,
            status: job.status,
            modelId: job.modelId,
            prompt: job.prompt,
            heldCredits: job.heldCredits,
            chargedCredits: job.chargedCredits,
            progress: { done: own.filter((task) => task.status !== "queued" && task.status !== "submitted").length, total: Math.max(own.length, 1) },
            results,
            parentAssetIds: job.parentAssetIds,
            errorCode: job.errorCode,
            createdAt: job.createdAt,
            updatedAt: job.updatedAt,
            finishedAt: job.finishedAt,
        };
    }));
}

export async function jobToContract(store: Store, job: JobRow, sign: Signer): Promise<GenerationJob> {
    return (await jobsToContract(store, [job], sign))[0];
}
