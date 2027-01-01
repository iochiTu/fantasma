import {
    RETENTION_ADVICE, isAppStoryId, plannedShotLengths, retentionReport, shotVoiceLine, storyCaptions, storyMusicVolume, type Brand, type ProductionPlan, type StoryRecord,
} from "@fantasmai/contracts";
import { z } from "zod";
import { makeCoverInput, saveBrandInput, whichLookInput } from "./brand";
import { ApiError } from "./errors";
import { ADDS, CHANGES, READS, agentFile, type Tools } from "./mcp-common";
import { videoShots } from "./productions";
import { assetToContract } from "./serialize";

const NOTHING_PLANNED: Pick<ProductionPlan, "clipShotIds" | "ownShotIds" | "redo"> = { clipShotIds: [], ownShotIds: [], redo: { pictures: [], clips: [] } };

/** A saved look as save_brand takes it, so that it can be read and changed with the same names. */
export const viewBrand = ({ handle, logoAssetId, colors, voice, captions, closing }: Brand) => ({
    handle, logoAssetId, accentColor: colors?.accent, backgroundColor: colors?.background, voice, captions, closingText: closing?.title, closingLine: closing?.line,
});

/** The user's own look, covers, and a second opinion on a video (brand.ts, contracts retention.ts). */
export function registerBrandTools({ server, run, services, user, apiKeyId, sign }: Tools) {
    const { brands, productions, stories, catalog } = services;

    /** A video (pv_…) or a story (st_…), told apart by asking for both, as get_generation does with batches. */
    const find = async (id: string): Promise<{ story: StoryRecord; plan?: ProductionPlan; videoId?: string }> => {
        if (isAppStoryId(id)) throw new ApiError("VALIDATION_FAILED", { id: ["in_the_browser"] });
        const row = await productions.db.get(user.id, id);
        return { story: await stories.get(user.id, row?.storyId ?? id), ...(row ? { plan: row.plan, videoId: row.id } : {}) };
    };

    server.registerTool("save_brand", {
        title: "The user's own look",
        description: "Saves once what makes the user's videos look like theirs: @handle, logo, colors, narrator, caption style, and the words every video ends on. From then on plan_video puts it on every new video by itself. Give only what changes; null removes a part; without any input it shows what is saved. "
            + "Use what the user says or has on their logo, website or earlier videos, and ask nothing that isn't needed. Videos made before stay as they are. Free.",
        inputSchema: { ...saveBrandInput, ...whichLookInput },
        annotations: { ...CHANGES, idempotentHint: true },
    }, (input) => run(async () => {
        const saved = await brands.saveNamed(user, input), looks = await brands.list(user.id);
        return {
            brand: saved ? viewBrand(saved.brand) : null,
            ...(looks.length > 1 ? { name: saved?.name, usual: saved?.usual, looks: looks.map(({ name, usual }) => ({ name, usual })) } : {}),
            next: saved && !saved.usual ? `It is on a video when plan_video names it (brandName: "${saved.name}"). Others get the usual look.`
                : saved ? "plan_video uses it from now on; brand: false leaves it out of one video. A next episode gets the handle, logo and closing card, and keeps the voice and captions of its series."
                : "Nothing is saved yet. Give a handle, a logo (upload_image first), accentColor, voice, captions or closingText.",
        };
    }));

    server.registerTool("make_cover", {
        title: "Make a cover",
        description: "Makes a cover or thumbnail: large, correctly spelled words over a picture of the video, with the user's logo and color if they saved a look (save_brand). Works once the video's pictures are made, or on any image with pictureAssetId. Look at it with view_files. Free.",
        inputSchema: makeCoverInput,
        annotations: ADDS,
    }, (input) => run(async () => {
        const of = input.id ? (await find(input.id)).story.id : undefined, video = of ? await productions.db.ofStory(user.id, of) : undefined;
        const cover = await brands.cover(user, input, of ? { storyId: of, look: video?.plan.brand } : undefined, apiKeyId);
        // The video's own page shows it too.
        if (video) await productions.db.mark(user.id, video.id, { coverAssetId: cover.id });
        return { cover: agentFile(await assetToContract(cover, sign)), link: services.appLink.made(cover.id), next: "Look at it with view_files, then show it to the user (show_files) with its link. A long title gets small: 3 to 5 words are best. Another shot number, theme or title makes another one, free." };
    }));

    server.registerTool("check_video", {
        title: "Check what makes people leave",
        description: "Finds why people would swipe a video away: a slow opening, a line too long for its shot, a picture that stays too long, an end that says nothing, no captions or music, each with the shot and what to do. For \"is it good?\", \"why does nobody watch it?\", or before clips are paid for. It measures the script and the lengths, not the pictures: look at those yourself with view_files. Free.",
        inputSchema: { id: z.string().min(1).max(110).describe("The video (pv_…; get_video without id lists them) or story (st_…).") },
        annotations: READS,
    }, ({ id }) => run(async () => {
        const { story, plan, videoId } = await find(id);
        const lengths = plannedShotLengths(story, plan ?? NOTHING_PLANNED, catalog.publicEntries());
        const shots = videoShots(story).map((shot, index) => ({
            id: shot.id, number: index + 1, line: shotVoiceLine(shot), seconds: lengths[index]!, spokenSec: shot.voiceSec, own: Boolean(plan?.ownShotIds.includes(shot.id)),
        })).filter((shot) => shot.id !== plan?.cardShotId);
        if (!shots.length) throw new ApiError("VALIDATION_FAILED", { id: ["no_shots"] });
        const report = retentionReport({ shots, captions: storyCaptions(story), music: Boolean(story.style.musicAssetId) && storyMusicVolume(story) > 0, closing: Boolean(plan?.cardShotId) });
        return {
            score: report.score, verdict: { strong: "strong", good: "good, with something to improve", needsWork: "needs work" }[report.grade],
            findings: report.issues.map(({ code, severity, shotIndex }) => {
                const shot = shotIndex === undefined ? undefined : shots[shotIndex];
                return { ...(shot ? { shot: shot.number, ...(videoId ? {} : { shotId: shot.id }), says: shot.line, lengthSec: Math.round(shot.seconds * 10) / 10 } : {}), important: severity === "warning", ...RETENTION_ADVICE[code] };
            }),
            next: !report.issues.length ? "Nothing stands out. Look at its pictures and at whether the first line makes you want the second: numbers can't judge that."
                : videoId ? `Write the better lines yourself, tell the user what you change and why, then change_video with id "${videoId}"; it says what that costs.`
                    : "Write the better lines yourself, tell the user what you change and why, then update_story_shot for a line, update_story for captions or music.",
        };
    }));
}
