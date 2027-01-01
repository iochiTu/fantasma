import { BROWSER_RENDER_PROVIDER, type Asset, type GenerationJob, type StoryRecord, type StorySummary } from "@fantasmai/contracts";
import type { FileLink } from "./blobs";
import type { AssetRow, JobRow, Store } from "./store";

/** Turns a storage key into a time-limited link for the current client. */
export type Signer = (key: string) => Promise<FileLink>;

export async function assetToContract(row: AssetRow, sign: Signer): Promise<Asset> {
    const [{ url, expiresAt }, thumb] = await Promise.all([
        sign(row.storageKey),
        row.thumbnailKey ? sign(row.thumbnailKey) : Promise.resolve(undefined),
    ]);
    return {
        id: row.id,
        kind: row.kind,
        contentType: row.contentType,
        url,
        urlExpiresAt: expiresAt,
        ...(thumb ? { thumbnailUrl: thumb.url } : {}),
        bytes: row.bytes,
        width: row.width,
        height: row.height,
        durationSec: row.durationSec,
        source: row.source,
        prompt: row.prompt,
        modelId: row.modelId,
        jobId: row.jobId,
        parentAssetIds: row.parentAssetIds,
        ...((row.apiKeyId || row.forAgent) && (row.source === "generated" || row.kind === "video") ? { agentMade: true as const } : {}),
        createdAt: row.createdAt,
    };
}

/** Collects every unique asset id referenced anywhere on a StoryRecord. */
function storyReferencedAssetIds(story: StoryRecord): string[] {
    const ids = new Set<string>();
    const add = (id: string | undefined) => { if (id) ids.add(id); };
    for (const id of story.style.refAssetIds) add(id);
    add(story.style.musicAssetId);
    add(story.style.logoAssetId);
    for (const member of [...story.cast, ...story.locations]) {
        for (const id of member.refAssetIds) add(id);
        for (const take of member.takes) add(take.assetId);
    }
    for (const scene of story.scenes) {
        for (const shot of scene.shots) {
            add(shot.keyframeAssetId);
            add(shot.voiceAssetId);
            add(shot.clipAssetId);
            for (const take of shot.takes) add(take.assetId);
            for (const take of shot.voiceTakes) add(take.assetId);
            for (const take of shot.clipTakes) add(take.assetId);
        }
    }
    add(story.animatic?.assetId);
    add(story.render?.assetId);
    return [...ids];
}

/** Embeds signed Asset metadata directly on a StoryRecord so clients avoid N+1 `GET /v1/assets/:id` waterfalls. */
export async function attachStoryAssets(store: Store, userId: string, story: StoryRecord, sign: Signer): Promise<StoryRecord> {
    const ids = storyReferencedAssetIds(story);
    if (!ids.length) return { ...story, assets: {} };
    const rows = await store.assetsByIds(userId, ids);
    const entries = await Promise.all(rows.map(async (row) => [row.id, await assetToContract(row, sign)] as const));
    return { ...story, assets: Object.fromEntries(entries) };
}

/** Signs cover thumbnail URLs for story summaries in one batched query. */
export async function attachStoryCovers(store: Store, userId: string, summaries: StorySummary[], sign: Signer): Promise<StorySummary[]> {
    const ids = [...new Set(summaries.map((s) => s.coverAssetId).filter((id): id is string => Boolean(id)))];
    if (!ids.length) return summaries;
    const rows = await store.assetsByIds(userId, ids);
    const byId = new Map(rows.map((row) => [row.id, row]));
    return Promise.all(summaries.map(async (summary) => {
        const asset = summary.coverAssetId ? byId.get(summary.coverAssetId) : undefined;
        const key = asset?.thumbnailKey ?? (asset?.kind === "image" ? asset.storageKey : undefined);
        return key ? { ...summary, coverUrl: (await sign(key)).url } : summary;
    }));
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
            render: job.kind === "render" ? { on: job.provider === BROWSER_RENDER_PROVIDER ? "device" as const : "server" as const } : undefined,
            errorCode: job.errorCode,
            ...(job.productionId ? { videoId: job.productionId } : {}),
            createdAt: job.createdAt,
            updatedAt: job.updatedAt,
            finishedAt: job.finishedAt,
        };
    }));
}

export async function jobToContract(store: Store, job: JobRow, sign: Signer): Promise<GenerationJob> {
    return (await jobsToContract(store, [job], sign))[0];
}
