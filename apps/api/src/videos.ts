import {
    LISTED_FRAMES, LISTED_WITH_FRAMES, MAX_WAIT_SEC, VIDEO_LOOKS, changeVideoRequestSchema, chooseClips, clipsToMake, createVideoSchema, finishStorySchema, makeVideoCoverSchema, rewriteVideoSchema, picturesToMake, plannedLength, plannedShotLengths, productionOffers, productionPrice, serverCanJoin, shotVoiceLine, startVideoSchema, storyShots,
    storyImageModel, storySpeechModel, storyVideoModel, updateVideoSchema, voicesToMake,
    type ModelCatalogEntry, type ProductionPlan, type Shot, type StoryRecord, type UnderstoodChange, type Video, type VideoShot, type VideoSummary, type VideosResponse,
} from "@fantasmai/contracts";
import type { Catalog } from "./catalog";
import { ApiError } from "./errors";
import type { BrandService } from "./brand";
import type { ProductionRow } from "./production-store";
import type { VideoWriter } from "./video-writer";
import { finishedVideo, productionMoney, videoShots, type ProductionService } from "./productions";
import { assetToContract, type Signer } from "./serialize";
import type { AssetRow, Store, UserRow } from "./store";
import type { StoryService } from "./stories";
import type { StoryEdits } from "./story-edits";

/**
 * Whole videos for the user's own pages (`/v1/videos`, session only): asked for in one sentence, agreed to at one price, followed,
 * whoever started them. The work is ProductionService's, the same as for assistants; here it is said in facts, not in sentences.
 */

type Deps = { store: Store; catalog: Catalog; stories: StoryService; edits: StoryEdits; productions: ProductionService; brands: Pick<BrandService, "list" | "cover">; writer: VideoWriter; /** A video can be measured here (formats.ts). */ measures: boolean; /** Words can be drawn here (cards.ts). */ covers: boolean; photos: boolean };

/** Until enough scripts were written to know better. */
const USUAL_WRITING_CREDITS = 5;
const LOOK_AGAIN_MS = 1500;

/** Whom our providers' names stand for. Others are shown by the name they have in the settings. */
const COMPANIES: [RegExp, string][] = [
    [/^bfl/, "Black Forest Labs"], [/^minimax/, "MiniMax"], [/^compshare|^modelverse/, "Compshare"], [/^fal/, "fal.ai"], [/^openrouter/, "OpenRouter"], [/^openai$/, "OpenAI"],
];
const companyOf = (provider: string) => COMPANIES.find(([name]) => name.test(provider))?.[1] ?? `${provider.charAt(0).toUpperCase()}${provider.slice(1)}`;

/** What a short of 30 seconds made of slowly moving pictures costs about: seven shots with a line each. */
export function usualPictureCredits(models: ModelCatalogEntry[]): number | undefined {
    const line = "Every morning the same thing happens here, and nobody ever asks why it does.";
    const shots = Array.from({ length: 7 }, (_, index) => ({ id: `${index}`, order: index, description: "", camera: "", durationSec: 4, voiceover: line, characterIds: [], transition: "cut", takes: [], voiceTakes: [], clipTakes: [] })) as unknown as Shot[];
    const story = { cast: [], locations: [], style: { refAssetIds: [] }, scenes: [{ id: "s", order: 0, title: "", summary: "", shots }] } as unknown as StoryRecord;
    return productionPrice(story, { clipShotIds: [], sheetIds: [], ownShotIds: [], redo: { pictures: [], clips: [] } }, models)?.total;
}

/** What a shot is in the video. One with a video that wasn't made for it plays the user's own. */
function playsAs(shot: Shot, plan: ProductionPlan, clips: ReadonlySet<string>): VideoShot["as"] {
    if (shot.id === plan.cardShotId) return "card";
    if (clips.has(shot.id) || shot.clipTakes.some((take) => take.assetId && take.assetId === shot.clipAssetId)) return "clip";
    return shot.clipAssetId || plan.ownShotIds.includes(shot.id) ? "own" : "picture";
}

/** How many of each part are there, of how many. */
function madeOf(story: StoryRecord, plan: ProductionPlan): Video["made"] {
    const shots = videoShots(story), lines = shots.filter((shot) => shotVoiceLine(shot)).length, drawn = shots.length - plan.ownShotIds.length, clips = plan.clipShotIds.length;
    return { pictures: [drawn - picturesToMake(story, plan).length, drawn], voices: [lines - voicesToMake(story).length, lines], clips: [clips - clipsToMake(story, plan).length, clips] };
}

/** Where a shot's words are: said by somebody in it, or by the narrator. */
const lineField = (shot: Shot | undefined) => shot?.dialogue?.trim() && !shot.voiceover?.trim() ? "dialogue" : "voiceover";

export class VideoService {
    constructor(private readonly deps: Deps) {}

    /** By its own id or its story's, which its page's address names. */
    async row(userId: string, id: string): Promise<ProductionRow> {
        const { db } = this.deps.productions;
        const row = id.startsWith("st_") ? await db.ofStory(userId, id) : await db.get(userId, id);
        if (!row) throw new ApiError("NOT_FOUND");
        return row;
    }

    async create(user: UserRow, input: unknown, { locale, requestKey }: { locale: string; requestKey?: string }): Promise<ProductionRow> {
        if (!requestKey) throw new ApiError("VALIDATION_FAILED", { "Idempotency-Key": ["required"] });
        const { script, after, format, ...request } = createVideoSchema.parse(input), { productions, stories } = this.deps;
        if (request.photos?.length && !this.deps.photos) throw new ApiError("VALIDATION_FAILED", { photos: ["not_offered"] });
        const before = after ? await this.row(user.id, after) : undefined;
        if (before && !videoShots(await stories.get(user.id, before.storyId)).length) throw new ApiError("VALIDATION_FAILED", { after: ["not_written"] });
        // The cheapest version first: the user sees what the others cost, and chooses. A pasted script is used as it is, so nothing is written or charged.
        return productions.plan(user, {
            ...request, ...(before ? { previousVideoId: before.id } : {}), ...(format?.from === "recipe" ? { recipeId: format.id, inputs: format.inputs } : format ? { formatId: format.id } : {}), photos: request.photos?.length ? request.photos : undefined, version: "pictures",
            ...(script ? { script: { title: script.title || undefined, scenes: [{ shots: script.shots.map(({ shows, line }) => ({ description: shows || line, voiceover: line || undefined })) }] } } : {}),
        }, { locale, requestKey, writerFollows: true, ...(script ? { pasted: true as const } : {}) });
    }

    /** A story made step by step, on the phone say, gets one price for what it still misses. One that is a video already is answered as it is. */
    async finish(user: UserRow, input: unknown, locale: string): Promise<ProductionRow> {
        const { storyId } = finishStorySchema.parse(input), { productions, stories } = this.deps, story = await stories.get(user.id, storyId);
        const known = await productions.db.ofStory(user.id, storyId);
        if (known) return known;
        const kind = storyShots(story).some((shot) => shot.dialogue?.trim()) ? "drama" : story.targetSec > 60 ? "explainer" : "short";
        return productions.plan(user, { storyId, brief: story.idea || story.title, kind, version: "pictures" }, { locale });
    }

    /** The script of a plan again, unlike what it was and unlike the video it resembles. */
    async rewrite(user: UserRow, id: string, input: unknown, locale: string): Promise<ProductionRow> {
        const { note } = rewriteVideoSchema.parse(input), row = await this.row(user.id, id), { productions, stories, writer } = this.deps;
        return productions.rewrite(user, row, note, { locale, unlike: (await writer.twin(row, await stories.get(user.id, row.storyId)))?.words });
    }

    async understand(user: UserRow, id: string, input: unknown, locale: string, sign: Signer): Promise<UnderstoodChange> {
        const row = await this.row(user.id, id), video = await this.view(user, row, sign);
        return this.deps.writer.understand(user, row, video.shots, { contentLocale: video.language }, input, locale);
    }

    /**
     * What the user pointed at. A finished video stays as it is, and a new version of it is planned; another one is planned again itself.
     * Nothing is made before that is started, so the answer says what it costs (goOn).
     */
    async change(user: UserRow, id: string, input: unknown, { locale, requestKey }: { locale: string; requestKey?: string }): Promise<ProductionRow> {
        if (!requestKey) throw new ApiError("VALIDATION_FAILED", { "Idempotency-Key": ["required"] });
        const { shots, look, ...settings } = changeVideoRequestSchema.parse(input), { productions, stories } = this.deps;
        const row = await this.row(user.id, id), known = videoShots(await stories.get(user.id, row.storyId));
        if (shots && known.every((shot) => shots.some((item) => item.id === shot.id && item.leaveOut))) throw new ApiError("VALIDATION_FAILED", { shots: ["none_left"] });
        return productions.change(user, {
            id: row.id, ...settings, ...(row.status === "done" ? { copy: true } : {}), ...(look ? { look: { preset: VIDEO_LOOKS[look] } } : {}),
            shots: shots?.map(({ id: shot, redraw, line, move, leaveOut }) => leaveOut ? { shot, remove: true } : {
                shot, ...(redraw === undefined ? {} : { redo: "picture", ...(redraw ? { note: redraw } : {}) }), ...(move ? { animate: true } : {}),
                ...(line === undefined ? {} : { [lineField(known.find((item) => item.id === shot))]: line }),
            }),
        }, { locale, requestKey });
    }

    /** A cover from one of its pictures, in the look that is on it. It costs nothing; the newest stays with the video, and all are in the Library. */
    async cover(user: UserRow, id: string, input: unknown): Promise<ProductionRow> {
        const { shotId, badge, ...request } = makeVideoCoverSchema.parse(input), { productions, stories, brands } = this.deps, row = await this.row(user.id, id);
        const at = videoShots(await stories.get(user.id, row.storyId)).findIndex((shot) => shot.id === shotId);
        if (at < 0) throw new ApiError("VALIDATION_FAILED", { shotId: ["no_such_shot"] });
        const cover = await brands.cover(user, { ...request, ...(badge ? { badge } : {}), shot: at + 1 }, { storyId: row.storyId, look: row.plan.brand });
        return await productions.db.mark(user.id, row.id, { coverAssetId: cover.id }) ?? row;
    }

    async start(user: UserRow, id: string, input: unknown, locale: string): Promise<ProductionRow> {
        const request = startVideoSchema.parse(input), { productions, stories, catalog } = this.deps;
        const row = await this.row(user.id, id), story = await stories.get(user.id, row.storyId);
        // Nobody has to keep a computer on for what the server can join.
        const joinOn = !row.plan.ownShotIds.length && serverCanJoin(story, row.plan, catalog.publicEntries()) ? { joinOn: "server" as const } : {};
        return productions.start(user, { id: row.id, ...request, ...joinOn }, { locale });
    }

    async stop(user: UserRow, id: string): Promise<ProductionRow> {
        return this.deps.productions.stop(user, (await this.row(user.id, id)).id);
    }

    async update(user: UserRow, id: string, input: unknown, locale: string): Promise<ProductionRow> {
        const { title, shots, marks, opening, look } = updateVideoSchema.parse(input), { productions, edits, stories } = this.deps;
        let row = await this.row(user.id, id);
        if (shots?.length) {
            // Once parts are made, a change has a price: that is agreed to first (change_video).
            if (row.status !== "planned") throw new ApiError("VALIDATION_FAILED", { shots: ["not_a_plan"] });
            const known = storyShots(await stories.get(user.id, row.storyId));
            row = await productions.change(user, {
                id: row.id,
                shots: shots.map(({ id: shot, shows, line }) => ({ shot, description: shows, ...(line === undefined ? {} : { [lineField(known.find((item) => item.id === shot))]: line }) })),
            }, { locale });
        }
        if (opening) row = await productions.choose(user, row, opening);
        if (look !== undefined) row = await productions.wear(user, row, look);
        if (title) await edits.updateSettings(user, row.storyId, { title });
        return title || marks ? await productions.db.mark(user.id, row.id, marks ?? {}) ?? row : row;
    }

    /** Deletes it, with its story when that was started for it. Files that were made stay in the Library. */
    async delete(user: UserRow, id: string): Promise<void> {
        const { productions } = this.deps;
        await productions.dropUnwritten(await productions.stop(user, (await this.row(user.id, id)).id));
    }

    /** Waits until the video is no longer as the client knows it, or the time is up. */
    async changed(userId: string, id: string, since: string | undefined, waitSec: number, signal: AbortSignal): Promise<ProductionRow> {
        const until = Date.now() + Math.min(MAX_WAIT_SEC, Math.max(0, waitSec)) * 1000;
        for (;;) {
            const row = await this.row(userId, id), left = until - Date.now();
            if (!since || row.updatedAt !== since || left <= 0 || signal.aborted) return row;
            await new Promise<void>((resolve) => {
                const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
                const timer = setTimeout(done, Math.min(left, LOOK_AGAIN_MS));
                signal.addEventListener("abort", done, { once: true });
            });
        }
    }

    async view(user: UserRow, row: ProductionRow, sign: Signer): Promise<Video> {
        const { store, stories, catalog, productions, brands, writer } = this.deps;
        const { plan, state } = row, planned = productions.isOpen(row), models = catalog.publicEntries();
        const story = await stories.get(user.id, row.storyId), shots = videoShots(story);
        const last = finishedVideo(state);
        const [usage, balance, names, looks, pictures, finished, copies, like, covers] = await Promise.all([
            store.productionUsage(row.id), store.balance(user.id), productions.db.keyNames(user.id, [row.madeByKeyId, state.agreed?.keyId, plan.scriptKeyId]), brands.list(user.id),
            store.assetsByIds(user.id, shots.flatMap((shot) => shot.keyframeAssetId ?? [])), last?.jobId ? store.assetsForJobs([last.jobId]) : Promise.resolve([] as AssetRow[]),
            productions.db.versions(user.id, plan.versionOf ?? row.id), planned && !plan.versionOf ? writer.twin(row, story) : undefined,
            row.marks.coverAssetId ? store.assetsByIds(user.id, [row.marks.coverAssetId]) : [],
        ]);
        // Plans from before there were several say nothing about theirs.
        const look = looks.find((item) => plan.brand === undefined ? item.usual && item.brand.handle && item.brand.handle === story.style.watermark : item.id === plan.brand);
        const signed = new Map(await Promise.all(pictures.map(async (asset) => [asset.id, await assetToContract(asset, sign)] as const)));
        const file = finished[0] ? await assetToContract(finished[0], sign) : undefined;
        const { spent, script } = productionMoney(row, usage);
        const clips = new Set(clipsToMake(story, plan).map((shot) => shot.id)), lengths = plannedShotLengths(story, plan, models);
        const written = !state.writing && shots.length > 0, open = written && row.status !== "running" && row.status !== "done";
        const price = (of: ProductionPlan) => { const found = open ? productionPrice(story, of, models) : null; return found && { credits: found.total, maxCredits: Math.max(1, spent + found.total) }; };
        const goOn = price(plan), stills = price({ ...plan, clipShotIds: [] });
        const todo = open ? [["picture", picturesToMake(story, plan)], ["voice", voicesToMake(story)], ["clip", clipsToMake(story, plan)]] as const : [];
        const missing = (shot: Shot) => { const kinds = todo.flatMap(([kind, list]) => list.some((item) => item.id === shot.id) ? kind : []); return kinds.length ? { todo: kinds } : {}; };
        const gaveUp = (shot: Shot) => {
            const code = (["picture", "clip"] as const).map((kind) => state.parts[`${kind}:${shot.id}`]?.gaveUp).find(Boolean);
            return code ? { failed: code === "MODERATION_BLOCKED" ? "refused" as const : "failed" as const } : {};
        };
        return {
            id: row.id, storyId: story.id, title: story.title || (row.status === "writing" ? "" : story.idea.slice(0, 80)), brief: story.idea, status: row.status, step: row.step, ...(row.waitingFor ? { waitingFor: row.waitingFor } : {}), ...(row.errorCode ? { errorCode: row.errorCode } : {}),
            kind: plan.kind, version: plan.version, aspectRatio: story.aspect, language: story.contentLocale,
            lengthSec: Math.round(((row.status === "done" ? last?.joinedSec ?? finished[0]?.durationSec : undefined) ?? plannedLength(story, plan, models)) * 10) / 10,
            ...(state.writing ? { writing: { scenes: state.writing.outline?.scenes.map((scene) => scene.title) ?? [], written: Object.keys(state.writing.shots).length } } : {}),
            shots: shots.map((shot, index) => {
                const line = shotVoiceLine(shot), picture = shot.keyframeAssetId ? signed.get(shot.keyframeAssetId) : undefined;
                return {
                    id: shot.id, seconds: Math.round(lengths[index]! * 10) / 10, shows: shot.description, ...(line ? { line } : {}), ...(!shot.voiceover?.trim() && shot.dialogue?.trim() ? { dialogue: true } : {}),
                    as: playsAs(shot, plan, clips),
                    ...(picture ? { picture } : {}), ...gaveUp(shot), ...missing(shot),
                };
            }),
            made: madeOf(story, plan),
            versions: written && row.status === "planned" ? this.versions(story, plan, balance.available).map((version) => ({ ...version, maxCredits: Math.max(1, version.credits + script) })) : [],
            ...(goOn ? { goOn } : {}), ...(stills && clips.size ? { goOnWithPictures: stills } : {}),
            spent, writingCredits: state.draftCredits,
            ...(state.agreed ? { agreed: { credits: state.agreed.credits, at: state.agreed.at, ...(state.agreed.keyId ? { where: names.get(state.agreed.keyId) ?? "" } : {}) } } : {}),
            ...(row.madeByKeyId ? { askedIn: names.get(row.madeByKeyId) ?? "" } : {}),
            ...(plan.pasted ? { pasted: true } : {}), ...(plan.scriptKeyId ? { scriptIn: names.get(plan.scriptKeyId) ?? "" } : {}), ...(plan.fromPhotos ? { fromPhotos: true } : {}),
            number: plan.versionNumber ?? 1,
            copies: copies.length < 2 ? [] : copies.map((copy) => ({
                id: copy.id, storyId: copy.storyId, number: copy.plan.versionNumber ?? 1, status: copy.status, finished: Boolean(finishedVideo(copy.state)), ...(copy.plan.inLanguage ? { language: copy.plan.inLanguage } : {}),
            })),
            writtenHere: Boolean(plan.writtenHere), long: written && !serverCanJoin(story, plan, models),
            // Videos from before there were codes have sentences in English, which say nothing to most people.
            warnings: state.warnings.filter((warning) => typeof warning !== "string"),
            ...(file ? { file } : {}), onDevice: Boolean(last && !file), ...(covers[0]?.kind === "image" ? { cover: await assetToContract(covers[0], sign) } : {}),
            ...(look ? { look: look.brand.handle ?? look.name, ...(planned ? { lookId: look.id } : {}) } : {}),
            ...(planned && plan.openings ? { openings: { chosen: plan.openings.chosen, list: plan.openings.list.map((opening) => ({ line: shotVoiceLine(opening) || undefined, shows: opening.description })) } } : {}),
            ...(productions.canOpen(row, story) ? { canOpen: true } : {}), ...(plan.episode ? { episode: plan.episode } : {}), ...(like ? { like: { storyId: like.storyId, title: like.title } } : {}), ...(plan.keptAs ? { keptAs: plan.keptAs } : {}),
            marks: row.marks, createdAt: row.createdAt, updatedAt: row.updatedAt,
        };
    }

    /** What the plan costs in each version. When the account can't pay for any clips as they are offered, also the most it can. */
    private versions(story: StoryRecord, plan: ProductionPlan, available: number): Video["versions"][number][] | Omit<Video["versions"][number], "maxCredits">[] {
        const models = this.deps.catalog.publicEntries(), own = productionPrice(story, plan, models);
        if (!own) return [];
        const mine = { version: plan.version, clips: clipsToMake(story, plan).length, credits: own.total };
        // Files on the user's computer play in it: what is planned is the only version.
        if (plan.ownShotIds.length) return [mine];
        const offers = productionOffers(story, plan, models).map((offer) => offer.version === plan.version ? mine : offer);
        if (!offers.some((offer) => offer.version === mine.version)) offers.push(mine);
        if (!offers.some((offer) => offer.clips > 0 && offer.credits <= available)) {
            const clipShotIds = chooseClips(story, { ...plan, version: "some_clips" }, models, { most: available }), price = productionPrice(story, { ...plan, clipShotIds }, models);
            const at = offers.findIndex((offer) => offer.version === "some_clips");
            if (clipShotIds.length && price && plan.version !== "some_clips") offers.splice(at < 0 ? offers.length : at, at < 0 ? 0 : 1, { version: "some_clips", clips: clipShotIds.length, credits: price.total });
        }
        return offers.filter((offer, index) => !offers.slice(0, index).some((earlier) => earlier.clips === offer.clips && earlier.credits === offer.credits)).sort((a, b) => a.credits - b.credits);
    }

    async list(user: UserRow, limit: number, sign: Signer): Promise<VideosResponse> {
        const { store, catalog, productions, writer, brands, measures, covers: drawsWords } = this.deps;
        await catalog.refresh();
        const models = catalog.publicEntries(), rows = await productions.db.latest(user.id, limit);
        const [stories, names, writing, formats, looks] = await Promise.all([
            store.listStories(user.id, limit, undefined, "", rows.map((row) => row.storyId)), productions.db.keyNames(user.id, rows.map((row) => row.madeByKeyId)), productions.db.usualDraftCredits(), writer.usable(user.id), brands.list(user.id),
        ]);
        const covers = new Map((await store.assetsByIds(user.id, stories.flatMap((story) => story.coverAssetId ?? []))).map((asset) => [asset.id, asset]));
        const usualPictures = usualPictureCredits(models);
        const open = new Set(rows.filter(({ status }) => status === "running" || status === "planned" || status === "waiting").slice(0, LISTED_WITH_FRAMES));
        return {
            videos: await Promise.all(rows.map(async (row) => {
                const story = stories.find((item) => item.id === row.storyId), cover = story?.coverAssetId ? covers.get(story.coverAssetId) : undefined;
                const key = cover?.thumbnailKey ?? (cover?.kind === "image" ? cover.storageKey : undefined);
                return {
                    id: row.id, storyId: row.storyId, title: story?.title || story?.idea.slice(0, 80) || "", status: row.status, step: row.step, ...(row.waitingFor ? { waitingFor: row.waitingFor } : {}),
                    ...(row.madeByKeyId ? { askedIn: names.get(row.madeByKeyId) ?? "" } : {}), marks: row.marks, createdAt: row.createdAt, updatedAt: row.updatedAt,
                    ...(key ? { coverUrl: (await sign(key)).url } : {}), finished: Boolean(finishedVideo(row.state)),
                    number: row.plan.versionNumber ?? 1, ...(row.plan.versionOf ? { versionOf: row.plan.versionOf } : {}),
                    ...(open.has(row) ? await this.glance(user, row, sign) : {}),
                };
            })),
            photos: this.deps.photos, formats, like: measures, covers: drawsWords, looks: looks.map(({ id, name, usual }) => ({ id, name, usual })), companies: this.companies(models), usual: { words: writer.usualCredits(), writing: writing ?? USUAL_WRITING_CREDITS, ...(usualPictures ? { pictures: usualPictures } : {}) },
        };
    }

    /** What a list shows of a video that isn't finished. */
    private async glance(user: UserRow, row: ProductionRow, sign: Signer): Promise<Pick<VideoSummary, "frames" | "made">> {
        const story = await this.deps.stories.get(user.id, row.storyId), ids = videoShots(story).flatMap(({ keyframeAssetId }) => keyframeAssetId ?? []).slice(0, LISTED_FRAMES);
        const pictures = new Map((await this.deps.store.assetsByIds(user.id, ids)).map((asset) => [asset.id, asset]));
        const frames = await Promise.all(ids.flatMap((id) => pictures.get(id) ?? []).map(async (asset) => (await sign(asset.thumbnailKey ?? asset.storageKey)).url));
        return { frames, made: madeOf(story, row.plan) };
    }

    /** Everyone the user's words may go to: whoever writes, and each provider that may make a picture, a voice or a clip, those that step in included. */
    private companies(models: ModelCatalogEntry[]): string[] {
        const { catalog } = this.deps, text = catalog.get("text-quality");
        const media = [storyImageModel(models), storySpeechModel(models), storyVideoModel(models)].flatMap((model) => model ? catalog.servingRoutes(model.id).map((route) => route.provider) : []);
        return [...new Set([...(text?.enabled ? [text.provider] : []), ...media].map(companyOf))];
    }
}
