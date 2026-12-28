import {
    BUILTIN_AUDIO_NOTES, BUILTIN_BGM_IDS, BUILTIN_SFX_IDS, MAX_CLIP_SEC, UPLOAD_VIDEO_MAX_BYTES, askWhatNext, assetKindSchema, builtinAudioTrack,
} from "@fantasmai/contracts";
import { z } from "zod";
import { decodeCursor, encodeCursor } from "./cursor";
import { ApiError } from "./errors";
import { ADDS, FETCHES, READS, STARTS, agentFile, assetId, type Tools } from "./mcp-common";
import { SHOWS_CARD } from "./video-card";
import { assetToContract } from "./serialize";
import { builtinSound } from "./productions";
import type { AssetRow } from "./store";

const VIEW_FILES = 4;
const VIEW_FRAMES = 6;
/** The most files a card in the chat shows at once. */
const SHOWN_FILES = 8;
/** Larger pictures are shown as their preview, and stills are taken from videos up to this size. */
const VIEW_IMAGE_BYTES = 1024 * 1024;
const VIEW_VIDEO_BYTES = 100 * 1024 * 1024;

/** The times to look at: evenly across the video, a little inside its ends. */
export function viewTimes(durationSec: number, frames: number): number[] {
    return Array.from({ length: frames }, (_, index) => Math.round(durationSec * (index + 0.5) / frames * 100) / 100);
}

const base64 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");

/** The account's files: finding and seeing them, and putting files in. */
export function registerFileTools({ server, run, runForCard, runWithImages, services, user, apiKeyId, sign }: Tools) {
    const { store, assets, blobs } = services;
    const listed = async (row: AssetRow) => {
        const asset = await assetToContract(row, sign);
        const { prompt = "", source, modelId, createdAt, urlExpiresAt } = asset;
        return { ...agentFile(asset), link: services.appLink.made(asset.id), ...(prompt ? { prompt: prompt.length > 300 ? `${prompt.slice(0, 299)}…` : prompt } : {}), source, ...(modelId ? { modelId } : {}), createdAt, urlExpiresAt };
    };

    server.registerTool("list_files", {
        title: "Find files in the account",
        description: "Finds images, videos and audio kept in the account, newest first: everything generated, rendered or uploaded, on any device. Each has its id (for the other tools), prompt or name, size, length, a download url that runs out, and link, its page for the user. Use it when the user mentions something they made earlier, or, with ids, to get fresh urls. Free.",
        inputSchema: {
            ids: z.array(assetId).min(1).max(50).optional().describe("Just these files; the other filters are then ignored."),
            kind: assetKindSchema.optional(),
            query: z.string().max(200).optional().describe("Only files whose prompt or name has all of these words. Try one or two."),
            limit: z.number().int().min(1).max(50).optional().describe("Default 20."),
            cursor: z.string().max(300).optional().describe("nextCursor from the page before."),
        },
        annotations: READS,
    }, ({ ids, kind, query, limit = 20, cursor }) => run(async () => {
        if (ids) {
            const found = new Map((await store.assetsByIds(user.id, ids)).map((row) => [row.id, row]));
            const missing = ids.filter((id) => !found.has(id));
            return { files: await Promise.all([...new Set(ids)].flatMap((id) => found.get(id) ?? []).map(listed)), ...(missing.length ? { missing } : {}) };
        }
        const rows = await store.listAssets(user.id, { kind, search: query?.trim() || undefined, hideIntermediates: true, cursor: decodeCursor(cursor), limit: limit + 1 });
        const page = rows.slice(0, limit), last = page.at(-1);
        if (!page.length) return { files: [], next: query || kind ? "Nothing matches. Try fewer or other words, or none: the newest come first." : "The account has no files yet." };
        return { files: await Promise.all(page.map(listed)), ...(rows.length > limit && last ? { nextCursor: encodeCursor(last.createdAt, last.id) } : {}) };
    }));

    server.registerTool("view_files", {
        title: "Look at images and videos",
        description: `Shows you up to ${VIEW_FILES} of the account's images or videos as pictures (stills across a video), so you can check what was made before building on it: faces, hands, text, whether shots match, where to trim. Do it before turning a still into a clip, and before giving the user a finished video. Free.`,
        inputSchema: {
            ids: z.array(assetId).min(1).max(VIEW_FILES),
            frames: z.number().int().min(1).max(VIEW_FRAMES).optional().describe(`How many stills to take across each video. Default 3, at most ${VIEW_FRAMES}.`),
        },
        annotations: READS,
    }, ({ ids, frames = 3 }) => runWithImages(async () => {
        const found = new Map((await store.assetsByIds(user.id, ids)).map((row) => [row.id, row]));
        const images: { data: string; mimeType: string; label: string }[] = [];
        const problems: string[] = [];
        for (const id of new Set(ids)) {
            const row = found.get(id);
            if (!row) { problems.push(id.startsWith("m_") ? `${id}: this file is on the user's computer, not in the account. Look at it with view_local_media, of the app on their computer.`
                : id.startsWith("file/") ? `${id}: this file is in the user's web app, not in the account. Look at its project with view_app_project.` : `${id}: this account has no such file.`); continue; }
            if (row.kind === "audio") { problems.push(`${id}: audio can't be looked at.`); continue; }
            const stills = row.kind === "video" && row.bytes <= VIEW_VIDEO_BYTES && services.renderer?.sampleFrames ? viewTimes(row.durationSec ?? 1, frames) : [];
            const video = stills.length ? await blobs.read(row.storageKey) : undefined;
            const taken = video ? await services.renderer!.sampleFrames!(video, row.contentType, stills, AbortSignal.timeout(45_000)).catch(() => []) : [];
            if (taken.length) {
                taken.forEach((still, index) => images.push({ data: base64(still), mimeType: "image/jpeg", label: `${id} at ${stills[index]} s of ${row.durationSec ?? "?"} s` }));
                continue;
            }
            const key = row.thumbnailKey ?? (row.kind === "image" && row.bytes <= VIEW_IMAGE_BYTES ? row.storageKey : undefined);
            const bytes = key ? await blobs.read(key) : undefined;
            if (bytes) images.push({ data: base64(bytes), mimeType: row.thumbnailKey ? "image/webp" : row.contentType, label: `${id}${row.kind === "video" ? " (its cover)" : ""}` });
            else problems.push(`${id}: no preview is available here. If you can open its url (list_files), look at it there; otherwise ask the user to.`);
        }
        return { result: { shown: images.length, ...(problems.length ? { problems } : {}) }, images };
    }));

    server.registerTool("show_files", {
        title: "Show pictures, clips or voices in the chat",
        description: `Shows the user up to ${SHOWN_FILES} of the account's files in the chat, where the assistant's app can: pictures side by side, clips and voices in a player, each with a button to open it. Use it to hand over pictures, clips, covers and voiceovers the user asked for, and to let them choose between versions; view_files is for your own eyes. For a video from plan_video use show_video. Free, changes nothing.`,
        inputSchema: {
            ids: z.array(assetId).min(1).max(SHOWN_FILES).describe("The files, in the order to show them."),
            title: z.string().trim().min(1).max(120).optional().describe("What they are, in the user's language, e.g. \"Three covers\"."),
        },
        annotations: READS, _meta: SHOWS_CARD,
    }, ({ ids, title }) => runForCard(async () => {
        const found = new Map((await store.assetsByIds(user.id, ids)).map((row) => [row.id, row]));
        const wanted = [...new Set(ids)], missing = wanted.filter((id) => !found.has(id));
        const assets = await Promise.all(wanted.flatMap((id) => found.get(id) ?? []).map((row) => assetToContract(row, sign)));
        if (!assets.length) throw new ApiError("NOT_FOUND");
        return {
            result: {
                ...(title ? { title } : {}), files: assets.map((asset) => ({ ...agentFile(asset), link: services.appLink.made(asset.id) })), ...(missing.length ? { missing } : {}),
                next: `If the user sees the card, don't list the files again. If your app shows no cards, put each picture in your message as ![what it shows](url) and give the link of each. ${askWhatNext("hosted")}`,
            },
            card: { at: services.now(), pictures: Object.fromEntries(assets.flatMap(({ id, kind, url, thumbnailUrl }) => kind === "image" || thumbnailUrl ? [[id, thumbnailUrl ?? url]] : [])) },
        };
    }));

    const oneFile = {
        url: z.string().url().max(2048).optional().describe("A public link to the file itself."),
        data: z.string().optional().describe("The file as base64, or a data: URI. Only for small files; links are better."),
    };
    const importFile = async (kind: "image" | "audio", input: { url?: string; data?: string }) => {
        if (!input.url === !input.data) throw new ApiError("VALIDATION_FAILED", { _: ["url_or_data_required"] });
        return assets.importFile(user.id, input.url ? { url: input.url } : { data: input.data! }, { kinds: [kind], apiKeyId });
    };
    const STORED = "It is kept in the account's cloud storage, which can cost credits past a free amount (get_account).";

    server.registerTool("upload_image", {
        title: "Upload image",
        description: `Puts a PNG, JPEG or WebP image (up to 20 MB) in the account, to use as a character or style reference, a clip's first or last frame, or a still in a video. Returns asset.id. ${STORED}`,
        inputSchema: oneFile, annotations: FETCHES,
    }, (input) => run(async () => ({ asset: await assetToContract(await importFile("image", input), sign) })));

    server.registerTool("upload_audio", {
        title: "Upload audio",
        description: `Puts an MP3, M4A, AAC, WAV or Ogg file (up to 20 MB) in the account: the user's music or a recorded voice, for render_video or a story's music. Only sound the user may use; add_music has free music. Returns asset.id. ${STORED}`,
        inputSchema: oneFile, annotations: FETCHES,
    }, (input) => run(async () => ({ asset: await assetToContract(await importFile("audio", input), sign) })));

    server.registerTool("upload_video", {
        title: "Upload video",
        description: `Puts an MP4 (up to ${UPLOAD_VIDEO_MAX_BYTES / 1024 ** 2} MB and ${MAX_CLIP_SEC / 60} minutes) in the account from a public link: the user's own footage, or a clip made with code (Remotion, three.js, Blender, Manim…). Then join it with AI clips in render_video, or put it in a story with use_story_clip. Files on the user's computer need the local agent's upload_local_file instead. Returns asset.id. ${STORED} Tell the user first.`,
        inputSchema: {
            url: z.string().url().max(2048).describe("A public link to the MP4 file itself."),
            name: z.string().trim().min(1).max(200).optional().describe("What to call it."),
        },
        annotations: FETCHES,
    }, (input) => run(async () => ({ asset: await assetToContract(await services.deviceRenders.importVideo(user.id, input, { apiKeyId }), sign) })));

    server.registerTool("add_music", {
        title: "Add music or a sound effect",
        description: `Puts one of Fantasmai's own royalty-free sounds in the account and returns asset.id. Music, repeated for as long as the video: ${BUILTIN_BGM_IDS.map((id) => `${id} (${BUILTIN_AUDIO_NOTES[id]})`).join("; ")}. Effects: ${BUILTIN_SFX_IDS.map((id) => `${id} (${BUILTIN_AUDIO_NOTES[id]})`).join("; ")}. `
            + "Then: music goes in render_video's music (volume 0.2, duck true) or update_story's musicAssetId; effects go in render_video's audioCues. Free, and each is saved only once.",
        inputSchema: { sound: z.enum([...BUILTIN_BGM_IDS, ...BUILTIN_SFX_IDS]) },
        annotations: { ...STARTS },
    }, ({ sound }) => run(async () => {
        const track = builtinAudioTrack(sound), row = await builtinSound(services, user, sound, apiKeyId);
        return { asset: await assetToContract(row, sign), suggestedVolume: track.defaultVolume };
    }));

    server.registerTool("delete_asset", {
        title: "Delete file",
        description: "Deletes a file from the account for good: links to it stop working and it drops out of stories. Only files this key or connected app made; the user deletes the rest in the app (account menu, Cloud storage). Ask the user first. Refused while an unfinished job uses it.",
        inputSchema: { id: assetId.describe("The asset id.") },
        annotations: { ...ADDS, destructiveHint: true },
    }, ({ id }) => run(async () => {
        if (id.startsWith("st_")) throw new ApiError("VALIDATION_FAILED", { id: ["story_not_file"] });
        await assets.delete(user.id, id, apiKeyId);
        return { deleted: true, id };
    }));
}
