import {
    ASK_AGAIN_ABOVE_CREDITS, MAX_WAIT_SEC, SERVER_RENDER_LIMITS, SHOW_IN_CHAT, STORY_LIMITS, agentHandOver, askWhatNext, clipsToMake, formatWarnings, picturesToMake, plannedLength, plannedShotLengths, productionOffers, productionPrice, scriptWarnings, serverCanJoin, shotVoiceLine, spokenWords, storyClipLengths, voicesToMake, warningLines,
    BUILTIN_BGM_IDS, CAPTION_LOOKS, type AccountRecipe, type ProductionWait, type Shot, type StoryRecord,
} from "@fantasmai/contracts";
import { z } from "zod";
import { ADDS, CHANGES, LONG_VIDEO_NOTE, READS, STARTS, agentFile, type Tools } from "./mcp-common";
import { assetToContract } from "./serialize";
import type { ProductionRow } from "./production-store";
import { SHOWS_CARD } from "./video-card";
import { changeVideoInput, finishedVideo, planVideoInput, productionMoney, startVideoInput, videoShots } from "./productions";
import { ApiError } from "./errors";

const videoId = z.string().min(1).max(100);

/** Settings worth proposing when the assistant turns an episode into a format. No cast, script, references or personal assets, nor its language, which is often one episode's. */
export function recipeSettings(story: StoryRecord, { plan }: ProductionRow, musicModel?: string): NonNullable<AccountRecipe["defaults"]> {
    const { voice, preset, captionStyle, musicAssetId } = story.style;
    const captions = story.style.captions === false ? "off" : (Object.keys(CAPTION_LOOKS) as (keyof typeof CAPTION_LOOKS)[])
        .find(key => CAPTION_LOOKS[key].animation === captionStyle?.animation);
    const music = musicAssetId ? BUILTIN_BGM_IDS.find(id => musicModel === `builtin:${id}`) : "none";
    return {
        kind: plan.kind, version: plan.version, targetSec: story.targetSec, aspectRatio: story.aspect,
        ...(preset ? { look: { preset } } : {}), ...(voice ? { voice } : {}), ...(captions ? { captions } : {}), ...(music ? { music } : {}),
    };
}
const round = (value: number) => Math.round(value * 10) / 10;
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** What to do about a video that waits, in words for the assistant. */
const WAITING: Record<ProductionWait, string> = {
    pictures: "Its pictures and voices are ready; the clips aren't paid for yet. Look at the pictures with view_files, show them to the user and ask once whether to go on. Yes: start_video with this id. Something looks wrong: change_video. Too expensive: start_video with version \"pictures\".",
    credits: "The account has too few credits to go on. Only the user can add some, in Fantasmai itself (account menu). Then start_video with this id goes on; or with version \"pictures\", which needs far fewer.",
    limit: "It reached the limit the user agreed to. Tell them what is missing and ask for a new one, then start_video with this id and that maxCredits (counted from the beginning).",
    key_limit: "This key or connected app has spent the credits its user allowed it. Only they can raise the cap (Fantasmai web app, Assistants); then start_video goes on.",
    computer: "Everything is made. It plays files from the user's computer, so it can only be joined there: call get_video with the local Fantasmai app.",
    renderer: "Everything is made, but the server can't join videos now. start_video tries again; or joinOn \"device\" has the user's open web app join it.",
};

/** A long video that waits for the user's computer, which joins it. */
const WAITING_LONG = `Everything is made and safe in the account. ${LONG_VIDEO_NOTE} Neither is there now: ask the user to open the web app with that on and keep it open, then call start_video with this id (nothing is paid twice). Or call start_video in the local app.`;

type View = { row: ProductionRow; story: StoryRecord; details?: boolean };

/** Videos made from start to finish: plan, start, follow, change, stop. */
export function registerProductionTools({ server, run, runForCard, services, user, apiKeyId, sign, i18n }: Tools) {
    const { store, stories, productions, catalog } = services;
    const options = { locale: i18n.language, apiKeyId };

    /** One shot as the assistant reads it: enough to show the user the script, and to name what should change. */
    const viewShot = (story: StoryRecord, row: ProductionRow, shot: Shot, index: number, clips: Set<string>) => {
        const names = new Map(story.cast.map((person) => [person.id, person.name]));
        const own = row.plan.ownShotIds.includes(shot.id);
        return {
            shot: index + 1, shows: shot.id === row.plan.cardShotId ? "The closing card with the user's own words (save_brand)" : shot.description, ...(shot.voiceover ? { voiceover: shot.voiceover } : {}), ...(shot.dialogue ? { dialogue: shot.dialogue } : {}),
            ...(shot.characterIds.length ? { characters: shot.characterIds.map((id) => names.get(id) ?? id) } : {}),
            ...(own ? { shotId: shot.id } : {}),
            as: shot.id === row.plan.cardShotId ? "closing card" : own ? "video on the user's computer" : clips.has(shot.id) ? "AI clip" : shot.clipAssetId ? "video" : "moving picture",
            ...(shot.keyframeAssetId ? { pictureAssetId: shot.keyframeAssetId } : {}), ...(shot.clipAssetId ? { videoAssetId: shot.clipAssetId } : {}),
        };
    };

    const next = ({ row, most, price, balance, long }: { row: ProductionRow; most?: number; price: { total: number } | null; balance: number; long: boolean }): string => {
        const wait = `Call get_video with this id and waitSeconds ${MAX_WAIT_SEC} until status isn't "running". Give the user link once, now: the pictures appear on that page as they are made. In between, say in one short line when a part of made is complete. ${row.plan.ownShotIds.length
            ? "The server makes the parts by itself; the video is then joined on the user's computer, where its own files are, so the assistant app there has to stay open."
            : long ? "The server makes the parts by itself, also when this chat is closed; the video is then joined on the user's computer, in their open web app or by the local app, so one of them has to be open at the end."
                : "The server finishes it by itself: the user may close this chat, and their phone app gets a message."}`;
        switch (row.status) {
            case "writing": return `Its script is still being written, also when this chat is closed; nothing else is made or charged yet. Call get_video with this id and waitSeconds ${MAX_WAIT_SEC} until status is "planned", then show the user the plan. Don't call plan_video again for it.`;
            case "planned": {
                if (!price) return "A model it needs is switched off or has no price now: see list_models, or try again later.";
                const short = price.total > balance ? ` The account has only ${balance} credits: offer a cheaper version or a shorter video. Only the user can add credits, in Fantasmai itself (account menu).` : "";
                return `If the user asked only for a preview, show the script, timing, warnings and price and stop. Otherwise fix outstanding issues first (change_video, free). ${row.plan.openings ? "Show the user the openings side by side in one line each and say which you would take; start_video with opening makes the chosen one. If they asked you to decide, choose. " : ""}Then: if the user already named a budget that price.total fits, start_video with maxCredits = that budget, without asking. Otherwise tell them in a few lines what happens in the video and that it costs ${price.total} credits, mention a version from versions if it suits, and ask once whether to make it; on yes, start_video with maxCredits ${price.total}.${short}`;
            }
            case "running": return row.step === "render" && row.plan.joinOn === "computer" ? `Everything is made. The local Fantasmai app joins it now on the user's computer.${long ? "" : " If it doesn't within a few minutes, the server does."} Call get_video there.` : wait;
            case "waiting": return row.waitingFor === "computer" && !row.plan.ownShotIds.length ? WAITING_LONG : WAITING[row.waitingFor!];
            case "stopped": return row.state.writing ? "Stopped before its script was written. start_video with this id has the rest written; plan_video starts another." : "Stopped. What was made is kept, and only that was charged. start_video with this id makes the rest; change_video changes it first.";
            case "failed": return row.state.writing ? "Its script couldn't be written. start_video with this id tries again; or write the script yourself and give it to plan_video, which is free." : `It couldn't be finished. ${most === undefined ? "" : "What was made is kept, and what failed wasn't charged. "}start_video with this id tries the rest again; if it fails again, change the shots that are missing with change_video.`;
            case "done": {
                const { season, episode = 1 } = row.plan, following = season?.episodes[episode];
                const series = !season ? "" : following ? ` It is episode ${episode} of ${season.episodes.length} of "${season.title}". Offer nextEpisode, "${following.title}": plan_video with previousVideoId "${row.id}"${row.plan.recipe ? `, recipeId "${row.plan.recipe.id}" and the new inputs` : ""}, its people and look come along.` : ` It was the last planned episode of "${season.title}".`;
                const reuse = row.plan.recipe ? " Change this episode only unless the user asks you to update the recipe." : " If they like this new format, offer to save it as a recipe. Only on request, read get_video with script true and follow get_guide topic recipes.";
                return `Look at it with view_files before you hand it over. Fix what is wrong or in warnings with change_video, which costs only what changes. Then ${agentHandOver("hosted")}${SHOW_IN_CHAT}${series}${reuse}`;
            }
        }
    };

    /** What the user left for their assistant on the video's page, and what to do with it. */
    const notesOn = ({ status, marks }: ProductionRow) => marks.notes ? {
        userNotes: marks.notes.text,
        notesNext: `The user wrote userNotes on this video's page for their assistant. ${status === "running" || status === "writing" ? "Once it is no longer being made, and u" : "U"}nless they asked for something else now, do them: change_video with notesDone true, in one call that holds all of them. Then say in a line what changes and what it costs, as with any change.`,
    } : {};

    const view = async ({ row, story, details = false }: View): Promise<Record<string, unknown>> => {
        const models = catalog.publicEntries();
        const { plan, state } = row;
        const shots = videoShots(story);
        const clips = new Set(clipsToMake(story, plan).map((shot) => shot.id));
        const [usage, balance] = await Promise.all([store.productionUsage(row.id), store.balance(user.id)]);
        const { spent, most, script: draft } = productionMoney(row, usage);
        const planned = row.status === "planned";
        const left = productionPrice(story, plan, models);
        const script = planned ? draft : 0;
        const price = left && { ...Object.fromEntries(Object.entries(left).filter(([key, value]) => value && key !== "total")), ...(script ? { script } : {}), total: left.total + script };
        const base = { ...plan, clipShotIds: undefined };
        const versions = planned && !plan.ownShotIds.length ? productionOffers(story, base, models).map((offer) => ({ ...offer, credits: offer.credits + script })) : [];
        const count = (missing: Shot[], total: number) => `${total - missing.length} of ${total}`;
        const making = row.status === "running" || row.status === "waiting";
        const lines = shots.filter((shot) => shotVoiceLine(shot));
        const last = finishedVideo(state), done = row.status === "done";
        const [rendered] = last?.jobId ? await store.assetsForJobs([last.jobId]) : [];
        const file = rendered ? agentFile(await assetToContract(rendered, sign)) : undefined;
        const like = planned && plan.formatId ? await services.formats.find(user.id, plan.formatId) : undefined;
        const lengths = like || details ? plannedShotLengths(story, plan, models) : [];
        const known = warningLines(state.warnings);
        const warnings = planned ? [...known, ...(serverCanJoin(story, plan, models) || plan.ownShotIds.length ? [] : [`${LONG_VIDEO_NOTE} Tell the user before they agree to the price.`]), ...scriptWarnings(story, plan, models), ...(like ? formatWarnings(like.format, {
            lengthSec: plannedLength(story, plan, models), shots: shots.length, firstSec: lengths[0] ?? 0, words: spokenWords(lines.map((shot) => shotVoiceLine(shot)).join(" ")),
        }, Math.min(...storyClipLengths(models))) : [])] : known;
        const long = !serverCanJoin(story, plan, models);
        const showPictures = (details || planned || row.waitingFor === "pictures") && shots.length > 0;
        return {
            video: {
                id: row.id, storyId: story.id, title: story.title, status: row.status, ...(making ? { step: row.step } : {}), kind: plan.kind, version: plan.version,
                ...(plan.recipe ? { recipe: plan.recipe } : {}),
                aspectRatio: story.aspect, language: story.contentLocale, lengthSec: round((done ? last?.joinedSec ?? rendered?.durationSec : undefined) ?? plannedLength(story, plan, models)),
                ...(making ? { made: {
                    pictures: count(picturesToMake(story, plan), shots.length - plan.ownShotIds.length), voices: count(voicesToMake(story), lines.length),
                    ...(plan.clipShotIds.length ? { clips: count(clipsToMake(story, plan), plan.clipShotIds.length) } : {}),
                } } : {}),
                ...(plan.season ? { season: details ? plan.season : plan.season.title } : {}), ...(plan.episode ? { episode: plan.episode } : {}),
                // While another version is planned or made, the finished one stays.
                ...(file ? done ? { file } : { earlierFile: file } : {}),
                ...(done && !file ? { onUsersComputer: true } : {}),
                ...(row.errorCode ? { errorCode: row.errorCode, message: i18n.t(`errors:${row.errorCode}`) } : {}),
                spentCredits: spent, ...(most === undefined ? {} : { maxCredits: most }),
            },
            ...(details ? { recipeSettings: recipeSettings(story, row), ...(plan.formatId ? { formatId: plan.formatId } : {}) } : {}),
            ...(showPictures ? { script: shots.map((shot, index) => ({
                ...viewShot(story, row, shot, index, clips),
                ...(details ? { seconds: lengths[index], camera: shot.camera, transition: shot.transition } : {}),
            })) } : {}),
            ...(showPictures && story.cast.length ? { cast: story.cast.map(({ name, description, refAssetIds }) => ({ name, description, ...(refAssetIds.length ? { refAssetIds } : {}) })) } : {}),
            ...(planned || row.waitingFor ? { price, balance: balance.available } : {}),
            ...(versions.length > 1 ? { versions } : {}),
            ...(planned && plan.openings ? { openings: plan.openings.list.map(({ voiceover, dialogue, description }, index) => ({
                opening: index + 1, ...(voiceover ? { voiceover } : {}), ...(dialogue ? { dialogue } : {}), shows: description, ...(index + 1 === plan.openings!.chosen ? { inTheScript: true } : {}),
            })) } : {}),
            ...(warnings.length ? { warnings } : {}),
            ...(row.status === "done" && plan.season?.episodes[plan.episode ?? 1] ? { nextEpisode: { episode: (plan.episode ?? 1) + 1, ...plan.season.episodes[plan.episode ?? 1], previousVideoId: row.id, ...(plan.recipe ? { recipeId: plan.recipe.id } : {}) } } : {}),
            // For the local app, which joins it with the user's own files.
            ...(row.step === "render" && making && plan.joinOn === "computer" ? { joinOnComputer: { storyId: story.id, ownShots: shots.flatMap((shot, index) => plan.ownShotIds.includes(shot.id) ? [{ shot: index + 1, shotId: shot.id }] : []) } } : {}),
            // Its page in the web app: the plan with its price, the pictures as they are made, then the video.
            link: services.appLink.made(story.id),
            ...notesOn(row),
            next: next({ row, most, price, balance: balance.available, long }),
        };
    };
    /** The answer, and beside it what only the card in the chat needs: links to small pictures, which would fill the assistant's memory. */
    const show = async (row: ProductionRow, details = false, more: Record<string, unknown> = {}) => {
        const story = await stories.get(user.id, row.storyId), ids = videoShots(story).flatMap(({ keyframeAssetId }) => keyframeAssetId ?? []).slice(0, 12);
        const [result, assets] = await Promise.all([view({ row, story, details }), ids.length ? store.assetsByIds(user.id, ids) : []]);
        const pictures = Object.fromEntries(await Promise.all(assets.map(async (asset) => [asset.id, (await sign(asset.thumbnailKey ?? asset.storageKey)).url])));
        return { result: { ...result, ...more }, card: { at: services.now(), pictures, ...(row.waitingFor ? { waitingFor: row.waitingFor } : {}), ...(serverCanJoin(story, row.plan, catalog.publicEntries()) ? {} : { long: true }) } };
    };

    server.registerTool("plan_video", {
        title: "Plan a video",
        description: `Start here for any new video up to ${STORY_LIMITS.maxTargetSec / 60} minutes: a short, ad, explainer, drama, documentary or the next episode. Give the user's wish as brief and, best, a script you write yourself (free); the plan answers with the script, the look, what it costs and cheaper or better versions. Nothing is made and nothing is charged yet (a script our text model writes costs a few credits). template gives a proven order of shots, openings lets the user compare hooks, season plans a series. Over ${SERVER_RENDER_LIMITS.maxDurationSec / 60} minutes it is joined on the user's computer. `
            + "A good script: shot 1 stops the scroll in under 3 seconds of speech; 5-8 shots for 30 s; one clear action and one short sentence (at most 14 words) per shot; describe people, places and light so exactly that each picture stands alone; the last line pays off the first. Put people and products that return in cast, with the user's photos as refAssetIds if there are any.",
        inputSchema: planVideoInput,
        annotations: ADDS, _meta: SHOWS_CARD,
    }, (input, extra) => runForCard(async () => {
        const row = await productions.plan(user, input, { ...options, waitMs: MAX_WAIT_SEC * 1000, signal: extra.signal });
        if (row.status !== "failed" || !row.state.writing) return show(row, true);
        // The assistant hears at once why, and nothing half-planned stays behind.
        await productions.dropUnwritten(row);
        throw new ApiError(row.errorCode ?? "INTERNAL", row.state.writing.fields);
    }));

    server.registerTool("start_video", {
        title: "Make the video",
        description: `Makes a planned video from start to finish: characters, pictures, voices, clips, captions, music and the finished file. It charges credits, never more than maxCredits, which the user must have agreed to; parts that fail aren't charged, and what no longer fits becomes a moving picture instead of a clip. It goes on when the chat is closed. Above ${ASK_AGAIN_ABOVE_CREDITS} credits it stops once with the pictures before clips are paid for. Also goes on with a video that waits, stopped or failed. Calling it twice starts it once.`,
        inputSchema: startVideoInput,
        annotations: STARTS, _meta: SHOWS_CARD,
    }, (input) => runForCard(async () => show(await productions.start(user, input, options))));

    server.registerTool("get_video", {
        title: "Follow a video",
        description: "How far a video is, what it cost, warnings, notes the user left on it for you (userNotes), and the finished file with its link. waitSeconds waits until it is finished or needs the user. Without id: the latest videos, to pick one up in a new chat. Free.",
        inputSchema: {
            id: videoId.optional().describe("The video's id."),
            waitSeconds: z.number().int().min(0).max(MAX_WAIT_SEC).optional(),
            script: z.boolean().optional().describe("true: also the script, with each shot's picture and clip."),
        },
        annotations: READS,
    }, ({ id, waitSeconds = 0, script }, extra) => id ? runForCard(async () => {
        const deadline = Date.now() + waitSeconds * 1000;
        const joining = (row: ProductionRow) => row.step === "render" && row.plan.joinOn === "computer" && !row.state.parts["render:video"];
        for (;;) {
            const row = await productions.get(user.id, id);
            const left = deadline - Date.now();
            if (row.status === "writing" && left > 0) return show(await productions.written(row, left, extra.signal), true);
            if (row.status !== "running" || joining(row) || left <= 0 || extra.signal.aborted) return show(row, script);
            await new Promise((resolve) => setTimeout(resolve, Math.min(left, 2000)));
        }
    }) : run(async () => {
        const rows = await productions.db.latest(user.id, 5);
        return {
            videos: await Promise.all(rows.map(async (row) => {
                const story = await stories.get(user.id, row.storyId);
                return { id: row.id, storyId: row.storyId, title: story.title || story.idea.slice(0, 80), status: row.status,
                    ...(row.plan.recipe ? { recipe: row.plan.recipe } : {}), ...(row.waitingFor ? { waitingFor: row.waitingFor } : {}), ...(row.marks.notes ? { userNotes: row.marks.notes.text } : {}), updatedAt: row.updatedAt };
            })),
            next: rows.length ? `get_video with an id shows one.${rows.some((row) => row.marks.notes) ? " Where userNotes stands, the user left you something to change: read that video first." : ""}` : "No videos yet: plan_video.",
        };
    }));

    /** The assistant's post text, for the video's page. What the user wrote or changed there isn't replaced. */
    const keepPost = async (row: ProductionRow, { caption, hashtags }: { caption: string; hashtags: string[] }) => {
        const before = row.marks.post;
        if (before && before.by === undefined) return;
        const [story, names] = await Promise.all([stories.get(user.id, row.storyId), productions.db.keyNames(user.id, [apiKeyId])]);
        let tags = "";
        for (const tag of hashtags) if (`${tags} ${tag}`.trim().length <= 200) tags = `${tags} ${tag}`.trim();
        await productions.db.mark(user.id, row.id, { post: { title: story.title.slice(0, 100).trim(), description: caption || before?.description || "", tags: tags || before?.tags || "", sayAi: before?.sayAi ?? true, by: (names.get(apiKeyId ?? "") ?? "").slice(0, 64) } });
    };

    server.registerTool("show_video", {
        title: "Show a video in the chat",
        description: "Shows the user one of their videos in the chat, where the assistant's app can: the finished video in a player with your post text to copy, or how far it is. Use it once to hand over a finished video, with the caption and hashtags you wrote, and when the user asks to see one. Free. The post text is kept with the video, so the user finds it on its page when they post; words they wrote themselves stay.",
        inputSchema: {
            id: videoId.describe("The video's id."),
            caption: z.string().trim().max(2200).optional().describe("The post caption you wrote, in the video's language, without the hashtags."),
            hashtags: z.array(z.string().trim().min(1).max(60)).max(15).optional().describe("4-6 of them, e.g. \"#catfacts\"."),
        },
        annotations: { ...READS, readOnlyHint: false }, _meta: SHOWS_CARD,
    }, ({ id, caption = "", hashtags = [] }) => runForCard(async () => {
        const row = await productions.get(user.id, id), done = row.status === "done";
        const post = caption || hashtags.length ? { post: { caption, hashtags: hashtags.map((tag) => `#${tag.replace(/^#+/, "").replace(/\s+/g, "")}`) } } : {};
        if (post.post) await keepPost(row, post.post);
        return show(row, true, { ...post, ...(done ? { next: `If the user sees the card, don't repeat what is in it: say in a line or two what you made, what it cost and what to check. If your app shows no cards, give them the link, title, caption and hashtags as text. ${askWhatNext("hosted")}` } : {}) });
    }));

    server.registerTool("change_video", {
        title: "Change a video",
        description: "Changes a planned, stopped or finished video and says what that costs; start_video then makes only what changed. \"Make shot 2 darker\": {shots: [{shot: 2, note: \"darker, at night\"}]}. \"A shorter hook\": {shots: [{shot: 1, voiceover: \"…\"}]}. \"In Spanish\": copyInLanguage \"es\" with every shot's line translated, which keeps this one and reuses its pictures and clips. \"The same with another hook, to compare\": copy true and shot 1's new line. To add or reorder shots use save_story_script on its storyId, then plan_video with that storyId. userNotes on a video are changes the user left for you: when this call makes all of them, add notesDone true. Free until it is started.",
        inputSchema: { ...changeVideoInput, notesDone: z.boolean().optional().describe("true: this change does everything in the video's userNotes, which then disappear from its page.") },
        annotations: CHANGES, _meta: SHOWS_CARD,
    }, ({ notesDone, ...input }) => runForCard(async () => {
        const changed = await productions.change(user, input, options);
        // On the video they were written on: a change of a finished one may be a copy.
        const noted = notesDone ? await productions.db.mark(user.id, input.id, { notes: null }) : undefined;
        return show(noted?.id === changed.id ? noted : changed, true);
    }));

    server.registerTool("stop_video", {
        title: "Stop a video",
        description: "Stops making a video. What is made is kept in its story and was charged; what is being made is canceled and its credits come back. start_video goes on later.",
        inputSchema: {
            id: videoId.describe("The video's id."),
            joinedOnComputerSec: z.number().positive().max(3600).optional().describe("Only the local Fantasmai app sends this: it joined the video on the user's computer, and this is its length."),
        },
        annotations: CHANGES,
    }, ({ id, joinedOnComputerSec }) => runForCard(async () => show(joinedOnComputerSec ? await productions.joinedOnComputer(user, id, joinedOnComputerSec) : await productions.stop(user, id))));
}
