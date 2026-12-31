import { newStoryId } from "@fantasmai/contracts";
import { z } from "zod";
import { createZip, readZip } from "@workbench/lib/zip";
import { readFile, saveFile } from "./files";
import { renameFiles, storyFileIds, type LocalStory } from "./local-model";
import { libraryAsset, putStory, readStories, whenFilesLoaded } from "./local-store";

/**
 * Stories live only in this browser, so Back up and restore exports them too: a .zip with `stories.json` (the stories
 * as kept here, and a list of their files) and each file under `files/`. Restoring saves the files to the Library and
 * renames them in the stories; a story whose id is already here comes back as a copy.
 */

const MANIFEST = "stories.json";

const fileSchema = z.object({
    id: z.string().min(1), path: z.string(), kind: z.enum(["image", "video", "audio"]), mimeType: z.string(), bytes: z.number().int().nonnegative(),
    title: z.string(), metadata: z.record(z.string(), z.unknown()).optional(),
}).strict();

/** Enough of a story to restore it; the rest is kept as written. */
export const storySchema = z.object({
    id: z.string().min(1), version: z.number().int(), title: z.string(), idea: z.string(),
    style: z.object({ refAssetIds: z.array(z.string()) }).passthrough(),
    cast: z.array(z.object({ id: z.string(), refAssetIds: z.array(z.string()) }).passthrough()),
    locations: z.array(z.object({ id: z.string(), refAssetIds: z.array(z.string()) }).passthrough()),
    scenes: z.array(z.object({ id: z.string(), shots: z.array(z.object({ id: z.string() }).passthrough()) }).passthrough()),
    takes: z.array(z.object({ id: z.string(), target: z.string(), status: z.string() }).passthrough()),
}).passthrough();

const manifestSchema = z.object({
    app: z.literal("fantasmai-stories"), version: z.literal(1), exportedAt: z.string(),
    stories: z.array(storySchema), files: z.array(fileSchema),
}).strict();

/** Downloads every story here with its files; answers how many stories went in. */
export async function exportStories(filename: string, signal?: AbortSignal): Promise<number> {
    await whenFilesLoaded();
    const stories = await readStories();
    const ids = [...new Set(stories.flatMap(storyFileIds))];
    const files: { entry: z.infer<typeof fileSchema>; blob: Blob }[] = [];
    for (const id of ids) {
        signal?.throwIfAborted();
        const asset = libraryAsset(id);
        if (!asset || asset.kind === "text") continue;
        const blob = await readFile(id).catch(() => undefined);
        if (!blob) continue;
        files.push({
            entry: {
                id, path: `files/${files.length}`, kind: asset.kind, mimeType: blob.type || asset.data.mimeType, bytes: blob.size, title: asset.title ?? "",
                ...(asset.metadata ? { metadata: asset.metadata } : {}),
            },
            blob,
        });
    }
    signal?.throwIfAborted();
    const manifest = { app: "fantasmai-stories", version: 1, exportedAt: new Date().toISOString(), stories, files: files.map(({ entry }) => entry) };
    const zip = await createZip([{ name: MANIFEST, data: JSON.stringify(manifest) }, ...files.map(({ entry, blob }) => ({ name: entry.path, data: blob }))]);
    signal?.throwIfAborted();
    const url = URL.createObjectURL(zip);
    const link = Object.assign(document.createElement("a"), { href: url, download: filename });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return stories.length;
}

/** Restores a stories backup; answers how many stories came back, or null when the file isn't one. */
export async function restoreStories(file: File, signal?: AbortSignal): Promise<number | null> {
    let zip: Map<string, Blob>;
    try { zip = await readZip(file); }
    catch { return null; }
    const manifest = zip.get(MANIFEST);
    if (!manifest) return null;
    const parsed = manifestSchema.safeParse(JSON.parse(await manifest.text()));
    if (!parsed.success) throw new Error("[stories] the backup's stories.json isn't readable");
    const { stories, files } = parsed.data;
    const saved = new Map<string, string>();
    for (const entry of files) {
        signal?.throwIfAborted();
        const blob = zip.get(entry.path);
        if (!blob || blob.size !== entry.bytes) continue;
        const durationSec = typeof entry.metadata?.durationSec === "number" ? entry.metadata.durationSec : undefined;
        saved.set(entry.id, await saveFile(new Blob([blob], { type: entry.mimeType }), { kind: entry.kind, title: entry.title, durationSec, metadata: entry.metadata }));
    }
    const here = new Set((await readStories()).map((doc) => doc.id));
    const now = new Date().toISOString();
    for (const story of stories as unknown as LocalStory[]) {
        signal?.throwIfAborted();
        await putStory(renameFiles(story, saved, { id: here.has(story.id) ? newStoryId("st") : story.id, now }));
    }
    return stories.length;
}
