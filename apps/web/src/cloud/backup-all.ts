import { assetFolderSchema, assetSchema } from "@infinite-canvas/shared/sync-records";
import { serializeAsset } from "@workbench/lib/asset-utils";
import { exportProjectArchive, importProjectArchive } from "@workbench/lib/canvas/work-archive";
import { readAgentThreads, saveAgentThread, type CreateAgentThread } from "@workbench/services/create/agent-logs";
import { serializeLog, type CreateLog } from "@workbench/services/create/logs";
import { storage } from "@workbench/services/storage/runtime";
import { useCanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import { appendImportedAssets, flushAssetWrites, useAssetStore } from "@workbench/stores/use-asset-store";
import { useCreateSessionStore } from "@workbench/stores/use-create-session-store";
import { z } from "zod";
import { collectionOf, restoredLog, restoredShort, storageKeys, withFiles } from "./backup-records";
import { readShortProjects, saveShortProject, type ShortProject } from "./shorts/store";
import { renameFiles, type LocalStory } from "./stories/local-model";
import { putStory, readStories, whenFilesLoaded } from "./stories/local-store";
import { storySchema } from "./stories/backup";
import { patchTranscript, readTranscripts, saveTranscript, type Transcript } from "./transcripts/store";
import { unzipBlobs, zipBlobs } from "./zip";

/**
 * "Back up everything": all this browser keeps in one .zip: the Library, canvases, Shorts, stories, transcripts with their clips, and the
 * conversations of the Create page. `backup.json` has the records as they are kept here and lists the files; canvases are archives of their
 * own, in upstream's format. Restoring puts back what is missing, under its old id, and leaves what is here as it is: doing it twice adds nothing.
 */

const MANIFEST = "backup.json";
const COLLECTIONS = ["images", "media", "previews"] as const;
const LOGS = { image: "imageRecords", video: "videoRecords", audio: "audioRecords" } as const;

const withId = z.object({ id: z.string().min(1) });
const manifestSchema = z.object({
    app: z.literal("fantasmai-backup"), version: z.literal(1), exportedAt: z.string(),
    assets: z.array(assetSchema), folders: z.array(assetFolderSchema),
    canvases: z.array(withId.extend({ path: z.string() })),
    shorts: z.array(withId.extend({ title: z.string(), shots: z.array(withId.passthrough()), renders: z.array(z.object({ assetId: z.string() }).passthrough()) }).passthrough()),
    stories: z.array(storySchema),
    transcripts: z.array(withId.extend({ title: z.string(), sentences: z.array(z.unknown()) }).passthrough()),
    logs: z.array(withId.extend({ kind: z.enum(["image", "video", "audio"]), status: z.string(), createdAt: z.number() }).passthrough()),
    threads: z.array(withId.extend({ items: z.array(z.unknown()), messages: z.array(z.unknown()) }).passthrough()),
    files: z.array(z.object({ collection: z.enum(COLLECTIONS), key: z.string().regex(/^[\w:.-]{1,200}$/), path: z.string(), mimeType: z.string(), bytes: z.number().int().nonnegative() })),
});
type Manifest = z.infer<typeof manifestSchema>;

async function readLogs(): Promise<CreateLog[]> {
    const logs: CreateLog[] = [];
    for (const collection of Object.values(LOGS)) await storage[collection].iterate<CreateLog, void>((log) => { if (log?.id) logs.push(serializeLog(log)); });
    return logs;
}

/** `missing`: files and canvases that couldn't be read any more; everything else is in the backup. */
export async function packEverything(signal?: AbortSignal): Promise<{ zip: Blob; missing: number }> {
    await whenFilesLoaded();
    const { assets, folders } = useAssetStore.getState(), logs = await readLogs(), threads = await readAgentThreads(signal);
    const packed: { name: string; data: Blob }[] = [], files: Manifest["files"] = [], canvases: Manifest["canvases"] = [], kept: Manifest["assets"] = [], added = new Set<string>();
    let missing = 0;
    const add = async (collection: (typeof COLLECTIONS)[number], key: string): Promise<boolean> => {
        signal?.throwIfAborted();
        if (added.has(`${collection}/${key}`)) return true;
        const blob = await storage[collection].getItem<Blob>(key).catch(() => null);
        if (!blob) return false;
        added.add(`${collection}/${key}`);
        const path = `files/${files.length}`;
        files.push({ collection, key, path, mimeType: blob.type, bytes: blob.size });
        packed.push({ name: path, data: blob });
        return true;
    };
    for (const asset of assets) {
        const { data } = asset, key = "storageKey" in data ? data.storageKey : undefined;
        if (key && !(await add(collectionOf(key), key))) { missing++; continue; }
        if (key && asset.kind === "video") await add("previews", key);
        kept.push(serializeAsset(asset));
    }
    for (const key of storageKeys([logs, threads])) if (!(await add(collectionOf(key), key))) missing++;
    for (const project of useCanvasStore.getState().projects) {
        const archive = await exportProjectArchive([project], signal ?? new AbortController().signal).catch((error: unknown) => {
            signal?.throwIfAborted();
            console.warn("[backup] a canvas couldn't be read", project.id, error);
        });
        if (!archive) { missing++; continue; }
        canvases.push({ id: project.id, path: `canvases/${canvases.length}.zip` });
        packed.push({ name: canvases.at(-1)!.path, data: archive });
    }
    const manifest = {
        app: "fantasmai-backup", version: 1, exportedAt: new Date().toISOString(), assets: kept, folders, canvases,
        shorts: await readShortProjects(), stories: await readStories(), transcripts: await readTranscripts(), logs, threads, files,
    };
    return { zip: await zipBlobs([{ name: MANIFEST, data: new Blob([JSON.stringify(manifest)]) }, ...packed], { signal }), missing };
}

/** Puts back what a backup of everything has and this browser doesn't. Null when the file isn't one. `lost`: files in it that couldn't be read. */
export async function restoreEverything(file: Blob, signal?: AbortSignal): Promise<{ projects: number; files: number; lost: number } | null> {
    const zip = await unzipBlobs(file).catch(() => undefined), described = zip?.get(MANIFEST);
    if (!zip || !described) return null;
    const manifest = manifestSchema.parse(JSON.parse(await described.text()));
    await whenFilesLoaded();
    let projects = 0, lost = 0;

    const back = new Set<string>();
    for (const { collection, key, path, mimeType, bytes } of manifest.files) {
        signal?.throwIfAborted();
        const blob = zip.get(path);
        if (blob?.size !== bytes) { lost++; continue; }
        if (!(await storage[collection].getItem(key))) await storage[collection].setItem(key, new Blob([await blob.arrayBuffer()], { type: mimeType }));
        back.add(key);
    }
    const library = useAssetStore.getState(), assetIds = new Set(library.assets.map(({ id }) => id)), folderIds = new Set(library.folders.map(({ id }) => id));
    const assets = manifest.assets.filter((asset) => !assetIds.has(asset.id) && !("storageKey" in asset.data && asset.data.storageKey && !back.has(asset.data.storageKey)));
    appendImportedAssets(assets as typeof library.assets, manifest.folders.filter(({ id }) => !folderIds.has(id)));
    await flushAssetWrites();

    const oldestFirst = <T extends { updatedAt?: unknown }>(records: T[]) => [...records].sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)));
    const files = new Map(useAssetStore.getState().assets.map(({ id }) => [id, id])), now = new Date().toISOString();
    const stories = new Set((await readStories()).map(({ id }) => id));
    for (const story of manifest.stories as unknown as LocalStory[]) {
        if (stories.has(story.id)) continue;
        await putStory({ ...renameFiles(story, files, { now }), updatedAt: story.updatedAt ?? now });
        projects++;
    }
    const shorts = new Set((await readShortProjects()).map(({ id }) => id));
    for (const short of oldestFirst(manifest.shorts as unknown as ShortProject[])) {
        if (shorts.has(short.id)) continue;
        await saveShortProject(restoredShort(short));
        projects++;
    }
    const transcripts = new Set((await readTranscripts()).map(({ id }) => id));
    for (const transcript of oldestFirst(manifest.transcripts as unknown as Transcript[])) {
        if (transcripts.has(transcript.id)) { await patchTranscript(transcript.id, (here) => withFiles(here, transcript)); continue; }
        await saveTranscript(transcript);
        projects++;
    }
    const talks = new Set<string>();
    for (const log of manifest.logs as unknown as CreateLog[]) {
        const records = storage[LOGS[log.kind]];
        if (await records.getItem(log.id)) continue;
        await records.setItem(log.id, restoredLog(log));
        talks.add(log.sessionId || log.id);
    }
    for (const thread of manifest.threads as unknown as CreateAgentThread[]) {
        if (await storage.agentRecords.getItem(thread.id)) continue;
        await saveAgentThread(thread);
        talks.add(thread.id);
    }
    if (talks.size) await useCreateSessionStore.getState().refresh();
    projects += talks.size;
    for (const { id, path } of manifest.canvases) {
        signal?.throwIfAborted();
        if (useCanvasStore.getState().projects.some((project) => project.id === id)) continue;
        const archive = zip.get(path);
        try {
            if (!archive) throw new Error("[backup] a canvas is missing");
            await importProjectArchive(archive, signal ?? new AbortController().signal, { keepId: !useCanvasStore.getState().deletedProjects.some((project) => project.id === id) });
            projects++;
        } catch (error) {
            signal?.throwIfAborted();
            console.warn("[backup] a canvas couldn't be restored", id, error);
            lost++;
        }
    }
    return { projects, files: assets.length, lost };
}
