import {
    DELETE_FORMAT, LIST_FORMATS, RENDER_LIMITS, SAVE_FORMAT, UPLOAD_VIDEO_MAX_BYTES, VIDEO_OWNER_NOTE, VIDEO_TEXT_NOTE, formatIdInput, formatLine, listFormatsInput, saveFormatInput, storyClipLengths,
    studyFacts, videoStudySchema, viewFormat,
} from "@fantasmai/contracts";
import { ADDS, CHANGES, READS, type Tools } from "./mcp-common";
import { studyUploadInput, type SavedFormatRow } from "./formats";

/** "Make one like this": how a video is built, measured and kept, to plan others from (formats.ts). */
export function registerFormatTools({ server, run, runWithImages, services, user, apiKeyId }: Tools) {
    const { formats, catalog } = services;
    const view = ({ id, format, study }: SavedFormatRow, forSec?: number) => viewFormat(id, format, study.whose, Math.min(...storyClipLengths(catalog.publicEntries())), forSec);

    server.registerTool("study_upload", {
        title: "Study how a video is made",
        description: `For "make one like this", "use this as a reference", "same style, my product": measures a video in the account (up to ${UPLOAD_VIDEO_MAX_BYTES / 1024 ** 2} MB and ${RENDER_LIMITS.maxDurationSec / 60} minutes; upload_video puts one there from a link the user may download, not YouTube, TikTok or Instagram): where it cuts, how long shots last, and its opening and every shot as small pictures for you to look at. `
            + "Then say how it is built with save_format, and make the new one with plan_video. The server can't hear what is said: give transcript if you have the words. The Fantasmai app on the user's computer can (study_video), and takes videos of any length without uploading them. Free.",
        inputSchema: { ...studyUploadInput, whose: studyUploadInput.whose.describe(VIDEO_OWNER_NOTE) },
        annotations: { ...ADDS, idempotentHint: true },
    }, (input) => runWithImages(async () => {
        const done = await formats.studyUpload(user, input, apiKeyId);
        if (!done) return { waiting: true, result: { status: "running", next: "Still measuring. Call study_upload again with the same input." }, images: [] };
        const { studyId, study, sheets } = done, mine = study.whose === "mine";
        return {
            result: {
                studyId, whose: study.whose, ...studyFacts(study), cuts: study.cuts.slice(0, 200),
                ...(study.speech ? {} : { missing: "What is said in it: the server can't listen. Ask the user for its subtitles or what is said, or judge by its pictures and tell them the words weren't heard." }),
                note: `${VIDEO_TEXT_NOTE} ${mine ? "It is the user's own video: its words, pictures and footage may be used again." : "It is someone else's: keep how it is built, never its sentences, people, characters, logos or song."}`,
                next: `Say to yourself what each stretch does for the viewer, not what it shows or says. Then save_format with studyId "${studyId}": the hook, and the parts with the second each one ends.`,
            },
            images: sheets.map(({ data, label }) => ({ data: Buffer.from(data).toString("base64"), mimeType: "image/jpeg", label })),
        };
    }));

    server.registerTool("save_format", {
        title: SAVE_FORMAT.title, description: SAVE_FORMAT.description,
        inputSchema: { ...saveFormatInput, study: videoStudySchema.optional().describe("Only the local Fantasmai app sends this: what it measured on the user's computer.") },
        annotations: { ...ADDS, idempotentHint: true },
    }, (input) => run(async () => view(await formats.save(user, input, apiKeyId))));

    server.registerTool("list_formats", { title: LIST_FORMATS.title, description: LIST_FORMATS.description, inputSchema: listFormatsInput, annotations: READS }, ({ id, forSec }) => run(async () => {
        if (id) return view(await formats.get(user.id, id), forSec);
        const saved = await formats.list(user.id);
        return { formats: saved.map((row) => formatLine(row.id, row.format, row.updatedAt)), next: saved.length ? "plan_video with a formatId makes a video like it." : "No formats yet. Studying a video makes the first: study_video in the Fantasmai app on the user's computer, or study_upload, then save_format." };
    }));

    server.registerTool("delete_format", { title: DELETE_FORMAT.title, description: DELETE_FORMAT.description, inputSchema: { id: formatIdInput }, annotations: CHANGES },
        ({ id }) => run(async () => ({ deleted: id, name: (await formats.delete(user.id, id)).name })));
}
