import { ASK_AGAIN_ABOVE_CREDITS } from "./agent-guide";
import { CLOSING_CARD_SEC } from "./brand";
import { speechCredits, type ModelCatalogEntry } from "./catalog";
import { RENDER_LIMITS, fitsServer, renderCredits, serverRenderCredits, type CAPTION_LOOKS } from "./render";
import type { BuiltinBgmId } from "./builtin-audio";
import type { AccountRecipe } from "./recipes";
import type { Season } from "./seasons";
import { snapDuration } from "./shorts";
import {
    FALLBACK_CLIP_SECONDS, shotClipCredits, shotClipSeconds, shotNeedsVoice, shotVoiceLine, storyImageModel, storyShots, storySpeechModel, storyVideoModel,
    type Shot, type Story,
} from "./story";

/**
 * One sentence, one video (AGENT_PLATFORM_PLAN.md, part 2). A production is a story the server makes from start to finish by
 * itself: sheets, pictures, voices, clips and the finished video, for at most the credits the user agreed to. This file holds
 * what doesn't need a server: what a plan costs, which shots are worth a clip, and what is wrong with the result.
 */

export const PRODUCTION_KINDS = ["short", "explainer", "ad", "drama", "documentary"] as const;
export type ProductionKind = (typeof PRODUCTION_KINDS)[number];

/** `pictures`: every shot is a slowly moving still. `some_clips`: the most important ones are AI clips. `all_clips`: all of them. */
export const PRODUCTION_VERSIONS = ["pictures", "some_clips", "all_clips"] as const;
export type ProductionVersion = (typeof PRODUCTION_VERSIONS)[number];

export const PRODUCTION_STEPS = ["planned", "cast", "pictures", "voice", "clips", "render", "check", "done"] as const;
export type ProductionStep = (typeof PRODUCTION_STEPS)[number];

/** `writing`: our text model writes its script; there is no plan yet. `waiting`: for the user (ProductionWait). `failed`: it can't be finished as it is; what was made stays. */
export const PRODUCTION_STATUSES = ["writing", "planned", "running", "waiting", "done", "failed", "stopped"] as const;
export type ProductionStatus = (typeof PRODUCTION_STATUSES)[number];

/** What a waiting production needs: a look at its pictures, credits, a higher limit, room under the key's cap, or the user's computer. */
export const PRODUCTION_WAITS = ["pictures", "credits", "limit", "key_limit", "computer", "renderer"] as const;
export type ProductionWait = (typeof PRODUCTION_WAITS)[number];

/** Who joins the video: as for renders, or the local app on the user's computer (the server steps in when it doesn't). */
export const PRODUCTION_JOINS = ["auto", "server", "device", "computer"] as const;
export type ProductionJoin = (typeof PRODUCTION_JOINS)[number];

/** What a kind of video is like until the user or the assistant says otherwise. */
export const PRODUCTION_DEFAULTS: Record<ProductionKind, { targetSec: number; music: BuiltinBgmId; captions: keyof typeof CAPTION_LOOKS; stylePreset: string; version: ProductionVersion; note: string }> = {
    short: {
        targetSec: 30, music: "upbeat", captions: "viral", stylePreset: "cinematic", version: "some_clips",
        note: "It is a short for TikTok, Reels and Shorts. Every shot has a voiceover line of at most 14 words; the lines together tell the whole thing. No dialogue. Every shot shows something new.",
    },
    explainer: {
        targetSec: 30, music: "storytime", captions: "viral", stylePreset: "cinematic", version: "some_clips",
        note: "It explains one thing: a question, two or three clear points, and an ending that leads back to the question. Every shot has a voiceover line of at most 14 words. No dialogue. State only facts you are sure of.",
    },
    ad: {
        targetSec: 15, music: "upbeat", captions: "viral", stylePreset: "clean product commercial", version: "some_clips",
        note: "It is an ad: a problem, the product, the proof, then price and where to get it. Every shot has a voiceover line of at most 12 words.",
    },
    drama: {
        targetSec: 60, music: "suspense", captions: "drama", stylePreset: "cinematic", version: "some_clips",
        note: "It is a short drama. Faces and small actions tell it. One speaker per shot, at most 12 words, as dialogue. End on the turn or on an open question.",
    },
    documentary: {
        targetSec: 90, music: "storytime", captions: "minimal", stylePreset: "documentary", version: "pictures",
        note: "It is a short documentary with one narrator. Every shot has a voiceover line of at most 20 words. Open with the most surprising image or fact, and state only facts you are sure of.",
    },
};

const HAS_CJK = /[぀-ヿ㐀-鿿가-힯豈-﫿]/g;
/** About how long a line takes to say: 2.7 words, or 4.5 characters of Chinese, Japanese or Korean, a second. */
export function spokenSeconds(line: string): number {
    const cjk = line.match(HAS_CJK)?.length ?? 0;
    const words = line.replace(HAS_CJK, " ").split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
    return Math.round((words / 2.7 + cjk / 4.5) * 10) / 10;
}

/** Lines are priced as if they took this much longer than expected, so that a slow voice rarely costs a video its clips. */
const SLOW_VOICE = 1.15;
/** How long a shot's line takes: as read, or, before that, as long as it may take. */
const lineSeconds = (shot: Shot) => shot.voiceSec ?? spokenSeconds(shotVoiceLine(shot)) * SLOW_VOICE;

/** A clip shows its line to the end when it is at least this much longer than it. */
const CLIP_TAIL_SEC = 0.2;

/**
 * The length a shot needs so that its line isn't cut off by its clip: its own, or the next one the model makes. Null when no
 * clip is long enough; a still is held for as long as its line lasts.
 */
export function clipSecondsFor(shot: Pick<Shot, "durationSec">, spokenSec: number, durations: readonly number[]): number | null {
    const own = snapDuration(shot.durationSec, durations);
    if (own + 1e-9 >= spokenSec + CLIP_TAIL_SEC) return own;
    return [...durations].sort((a, b) => a - b).find((seconds) => seconds + 1e-9 >= spokenSec + CLIP_TAIL_SEC) ?? null;
}

/** A shot's length when nobody chose one: long enough for its line, at least 4 seconds. */
export const naturalShotSeconds = (line: string, durations: readonly number[]) =>
    clipSecondsFor({ durationSec: 4 }, spokenSeconds(line) * SLOW_VOICE, durations) ?? Math.max(...durations);

/** What a production still has to do, and what of it was made before but has to be made again. */
export type ProductionPlan = {
    kind: ProductionKind;
    version: ProductionVersion;
    /** The shots that become AI clips, the most important first. */
    clipShotIds: string[];
    /** Characters and places to draw a sheet of. */
    sheetIds: string[];
    /** Shots that play a video on the user's computer, put in when it is joined there: nothing is made for them. */
    ownShotIds: string[];
    /** Made before, but changed since: made again. */
    redo: { pictures: string[]; clips: string[] };
    /** Extra direction for a shot's next picture and clip ("darker"). */
    notes: Record<string, string>;
    /** Stop once the pictures and voices are there, for the user to look at before the clips are paid for. */
    askBeforeClips: boolean;
    joinOn: ProductionJoin;
    resolution: "720p" | "1080p";
    /** The saved format it follows ("make one like this"): its lines are kept from repeating the original's. */
    formatId?: string;
    /** A snapshot of the version used by this episode. Its script and settings survive recipe deletion. */
    recipe?: { id: string; version: number; title: string; requires?: AccountRecipe["requires"]; inputs: Record<string, string>; adaptation?: string };
    /** The card it ends on (brand.ts): a drawn picture that never becomes a clip. */
    cardShotId?: string;
    /** Several ways to open it, of which one is in the script now; chosen before it is made. */
    openings?: { shotId: string; chosen: number; list: ProductionOpening[] };
    /** The series it belongs to, and which of its episodes it is. */
    season?: Season;
    episode?: number;
    /** Our text model wrote the script. Unset: the assistant or the user did. */
    writtenHere?: true;
    /** Its story was started for it, and goes with it. */
    ownStory?: true;
    /** The user pasted the script (the box's "Paste a script"). */
    pasted?: true;
    /** Its pictures are drawn after the user's photos, so details may differ from them. */
    fromPhotos?: true;
    /** The saved look on it (brand.ts): its id, or false when the user wants it without one. Unset: as it was planned before there were several. */
    brand?: string | false;
    /** What our text model was told to write it by, to write it again. */
    rules?: { note: string; plot: string };
    /** The format that was kept from it (recipes.ts). */
    keptAs?: string;
    /** Another version of the video with this id, the first one, which stays as it is. `versionNumber`: which one, from 2. */
    versionOf?: string;
    versionNumber?: number;
    /** Set in a version in another language. */
    inLanguage?: string;
    /** The key or app whose assistant wrote the first version's script, in a version of it that somebody else asked for. */
    scriptKeyId?: string;
};

/** One way to open a video: what shot 1 says, and what it shows if that differs from the script's. */
export type ProductionOpening = { voiceover?: string; dialogue?: string; description?: string; camera?: string; characters?: string[] };

export type ProductionPrice = { sheets: number; pictures: number; voices: number; clips: number; joining: number; total: number };

type PlannedStory = Pick<Story, "cast" | "locations" | "scenes" | "style">;
type Models = ModelCatalogEntry[];

/** The lengths clips can have. */
export const storyClipLengths = (models: Models): readonly number[] => storyVideoModel(models)?.durationsSec ?? FALLBACK_CLIP_SECONDS;

/**
 * The people a sheet is drawn of, so they look the same everywhere: those in at least two shots, with nothing yet to follow.
 * One shot needs no sheet: its picture is the look.
 */
export function sheetsWorthMaking(story: PlannedStory): string[] {
    const shots = storyShots(story).filter((shot) => !shot.hidden && !shot.clipAssetId);
    return story.cast.filter((person) => !person.refAssetIds.length && !person.locked && shots.filter((shot) => shot.characterIds.includes(person.id)).length > 1).map((person) => person.id);
}

/** Shots whose picture is still to be drawn. */
export function picturesToMake(story: PlannedStory, plan: Pick<ProductionPlan, "ownShotIds" | "redo" | "cardShotId">): Shot[] {
    return storyShots(story).filter((shot) => !shot.hidden && !plan.ownShotIds.includes(shot.id) && ((!shot.keyframeAssetId && !shot.clipAssetId) || plan.redo.pictures.includes(shot.id)));
}

/** Shots whose line is still to be read. A video of the user's own computer keeps its line too. */
export const voicesToMake = (story: PlannedStory): Shot[] => storyShots(story).filter((shot) => !shot.hidden && shotNeedsVoice({ ...shot, voiceTakes: [] }));

/** Shots that could still become a clip. */
const animatable = (story: PlannedStory, plan: Pick<ProductionPlan, "ownShotIds" | "redo" | "cardShotId">): Shot[] =>
    storyShots(story).filter((shot) => !shot.hidden && shot.id !== plan.cardShotId && !plan.ownShotIds.includes(shot.id) && (!shot.clipAssetId || plan.redo.pictures.includes(shot.id) || plan.redo.clips.includes(shot.id)));

/** Shots whose clip is still to be made, in the plan's order. */
export function clipsToMake(story: PlannedStory, plan: Pick<ProductionPlan, "clipShotIds" | "ownShotIds" | "redo" | "cardShotId">): Shot[] {
    const open = new Map(animatable(story, plan).map((shot) => [shot.id, shot]));
    return plan.clipShotIds.flatMap((id) => open.get(id) ?? []);
}

/**
 * The shots in the order they are worth a clip: the opening, which decides whether people stay, then the ending, then those in
 * between, spread out so that stills never pile up.
 */
export function clipOrder(shotIds: string[]): string[] {
    if (shotIds.length < 3) return [...shotIds];
    const order = [0, shotIds.length - 1];
    while (order.length < shotIds.length) {
        const taken = [...order].sort((a, b) => a - b);
        let widest = 0, at = 0;
        for (let index = 1; index < taken.length; index++) {
            const gap = taken[index]! - taken[index - 1]!;
            if (gap > widest) { widest = gap; at = Math.floor((taken[index]! + taken[index - 1]!) / 2); }
        }
        order.push(at);
    }
    return order.map((index) => shotIds[index]!);
}

/** How long a shot plays in the finished video, as far as is known before it is made. */
function plannedSeconds(shot: Shot, asClip: boolean, models: Models): number {
    if (shot.clipAssetId && !asClip) return shot.clipTrim ? shot.clipTrim.endSec - shot.clipTrim.startSec : shot.clipSec ?? shot.durationSec;
    if (asClip) return clipSecondsFor(shot, lineSeconds(shot), storyClipLengths(models)) ?? shot.durationSec;
    const spoken = shot.voiceSec ?? spokenSeconds(shotVoiceLine(shot));
    return Math.max(shot.durationSec, spoken ? spoken + 0.3 : 0);
}

const shownShots = (story: PlannedStory): Shot[] => storyShots(story).filter((shot) => !shot.hidden);

/** About how long the finished video will be. */
export const plannedLength = (story: PlannedStory, plan: Pick<ProductionPlan, "clipShotIds" | "ownShotIds" | "redo" | "cardShotId">, models: Models): number =>
    Math.round(plannedShotLengths(story, plan, models).reduce((sum, seconds) => sum + seconds, 0) * 10) / 10;

/** The same for each shot that is shown, in order. */
export function plannedShotLengths(story: PlannedStory, plan: Pick<ProductionPlan, "clipShotIds" | "ownShotIds" | "redo" | "cardShotId">, models: Models): number[] {
    const clips = new Set(clipsToMake(story, plan).map((shot) => shot.id));
    return storyShots(story).filter((shot) => !shot.hidden).map((shot) => plannedSeconds(shot, clips.has(shot.id), models));
}

/** Whether our server can join it. A longer one is joined on the user's computer, by their web app or the local app. */
export const serverCanJoin = (story: PlannedStory, plan: Pick<ProductionPlan, "clipShotIds" | "ownShotIds" | "redo" | "cardShotId">, models: Models): boolean =>
    fitsServer({ durationSec: plannedLength(story, plan, models), clips: shownShots(story).length });

/** A clip's price at the length its line needs. */
export function productionClipCredits(shot: Shot, models: Models): number | null {
    const model = storyVideoModel(models);
    if (!model) return null;
    const seconds = clipSecondsFor(shot, lineSeconds(shot), storyClipLengths(models));
    // No clip is long enough for the line: this shot stays a still.
    return seconds === null ? null : shotClipCredits(model, { durationSec: seconds });
}

/** What joining a video of about this size costs, with room for voices that take longer than expected. A long one is joined in the user's web app, for half. */
export function joiningCredits(seconds: number, shots: number): number {
    const durationSec = Math.min(RENDER_LIMITS.maxDurationSec, seconds * 1.1);
    return fitsServer({ durationSec: seconds, clips: shots }) ? serverRenderCredits(durationSec) : renderCredits(durationSec);
}

/**
 * What a plan still costs, step by step. Failed parts cost nothing, so one retry of each is in it. Null when a model it needs is
 * switched off or has no price.
 */
export function productionPrice(story: PlannedStory, plan: Pick<ProductionPlan, "clipShotIds" | "sheetIds" | "ownShotIds" | "redo" | "cardShotId">, models: Models): ProductionPrice | null {
    const image = storyImageModel(models), speech = storySpeechModel(models);
    const pictures = picturesToMake(story, plan), lines = voicesToMake(story), clips = clipsToMake(story, plan);
    if ((pictures.length || plan.sheetIds.length) && image?.pricing.unit !== "image") return null;
    if (lines.length && !speech) return null;
    const perPicture = image?.pricing.unit === "image" ? Math.ceil(image.pricing.credits) : 0;
    const sheets = [...story.cast, ...story.locations].filter((item) => plan.sheetIds.includes(item.id) && !item.refAssetIds.length).length * perPicture;
    const voices = lines.reduce((sum, shot) => sum + (speechCredits(speech!, shotVoiceLine(shot)) ?? NaN), 0);
    const moving = clips.reduce((sum, shot) => sum + (productionClipCredits(shot, models) ?? NaN), 0);
    // One that plays the user's own files can only be joined on their computer, which is free.
    const joining = plan.ownShotIds.length ? 0 : joiningCredits(plannedLength(story, plan, models), shownShots(story).length);
    const total = sheets + pictures.length * perPicture + voices + moving + joining;
    return Number.isFinite(total) ? { sheets, pictures: pictures.length * perPicture, voices, clips: moving, joining, total } : null;
}

/**
 * The shots that become clips. `some_clips` takes a third of them (a drama as many as fit), `all_clips` every one, both the most
 * important first and never past `most` credits for the whole video. Shots named in `animate` go first; ones in `still` never move.
 */
export function chooseClips(story: PlannedStory, plan: Omit<ProductionPlan, "clipShotIds" | "notes" | "askBeforeClips" | "joinOn" | "resolution">, models: Models,
    { most, animate = [], still = [] }: { most: number; animate?: string[]; still?: string[] }): string[] {
    if (plan.version === "pictures" && !animate.length) return [];
    // Without a model for clips there are none, and no reason to refuse the video.
    const open = animatable(story, plan).filter((shot) => !still.includes(shot.id) && productionClipCredits(shot, models) !== null).map((shot) => shot.id);
    const order = [...new Set([...animate.filter((id) => open.includes(id)), ...clipOrder(open)])];
    const wanted = plan.version === "all_clips" || (plan.version === "some_clips" && plan.kind === "drama") ? order.length
        : Math.max(animate.length, plan.version === "pictures" || !open.length ? 0 : Math.max(1, Math.round(open.length / 3)));
    const chosen: string[] = [];
    for (const id of order.slice(0, wanted)) {
        const price = productionPrice(story, { ...plan, clipShotIds: [...chosen, id] }, models);
        if (price && price.total <= most) chosen.push(id);
    }
    return chosen;
}

export type ProductionOffer = { version: ProductionVersion; clips: number; credits: number };

/** The same video in its cheaper and better versions, cheapest first, without repeating two that turn out the same. */
export function productionOffers(story: PlannedStory, plan: Parameters<typeof chooseClips>[1], models: Models, most = ASK_AGAIN_ABOVE_CREDITS): ProductionOffer[] {
    const offers = PRODUCTION_VERSIONS.flatMap((version): ProductionOffer[] => {
        const clipShotIds = chooseClips(story, { ...plan, version }, models, { most: version === "all_clips" ? Infinity : most });
        const price = productionPrice(story, { ...plan, clipShotIds }, models);
        return price ? [{ version, clips: clipShotIds.length, credits: price.total }] : [];
    });
    return offers.filter((offer, index) => !offers.slice(0, index).some((earlier) => earlier.clips === offer.clips));
}

const numbers = (list: number[]) => list.length > 1 ? `Shots ${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : `Shot ${list[0]}`;

/** "Shot 2 plays", "Shots 1 and 3 play", "All 5 shots play": some of a video's shots, with the words that follow them. */
const shotsThat = (list: number[], all: number, one: string, more: string) => `${list.length > 1 && list.length === all ? `All ${all} shots` : numbers(list)} ${list.length > 1 ? more : one}`;

/**
 * Why a video stays longer than asked, shot by shot. A shot has a shortest length: the video model's, or its line's. Asking for
 * less changes nothing, which an assistant can't know unless it is told.
 */
function howToShorten(shots: Shot[], targetSec: number, plan: Pick<ProductionPlan, "ownShotIds">, clips: ReadonlySet<string>, models: Models): string[] {
    const lengths = [...storyClipLengths(models)].sort((a, b) => a - b), least = lengths[0]!;
    const why = shots.map((shot) => {
        const asClip = clips.has(shot.id);
        if (plan.ownShotIds.includes(shot.id)) return "own";
        if (shot.clipAssetId && !asClip) return "video";
        const shortest = plannedSeconds({ ...shot, durationSec: least }, asClip, models);
        return plannedSeconds(shot, asClip, models) > shortest + 0.05 ? "longer" : shortest > least + 0.05 ? "line" : "least";
    });
    const say = (reason: string, one: string, more = one) => {
        const at = why.flatMap((item, index) => item === reason ? [index + 1] : []);
        return at.length ? [`${shotsThat(at, shots.length, one, more)}.`] : [];
    };
    // What fits when every line is short; a video can be cut down to about a second.
    const videos = why.filter((item) => item === "video" || item === "own").length;
    const fit = Math.max(1, videos + Math.floor((targetSec + least / 2 - videos) / least));
    return [
        ...say("longer", `can be shorter: durationSec becomes the nearest of ${lengths.join(", ")}`),
        ...say("video", "plays a video: give videoAssetId again with a shorter part (startSec, endSec)", "play videos: give videoAssetId again with a shorter part (startSec, endSec)"),
        ...say("own", `plays the user's file: it counts as at least ${least} s here, but in the video exactly the part you chose plays`, `play the user's files: they count as at least ${least} s here, but in the video exactly the parts you chose play`),
        ...say("line", "can't be shorter than its line: say it in fewer words", "can't be shorter than their lines: say them in fewer words"),
        ...say("least", `can't be shorter: ${least} s is the least a shot lasts, whatever durationSec says`),
        ...(fit < shots.length ? [`At most ${fit} of the ${shots.length} shots fit in ${Math.round(targetSec)} s: take out the others (remove: true) and move what matters in their lines to those that stay.`] : []),
    ];
}

/** What would make a planned video weak, found before anything is paid for. In English, for the assistant to act on. */
export function scriptWarnings(story: PlannedStory & Pick<Story, "targetSec" | "aspect">, plan: Pick<ProductionPlan, "clipShotIds" | "ownShotIds" | "redo" | "cardShotId">, models: Models): string[] {
    // Nothing is said on the closing card, and its length is ours.
    const shots = storyShots(story).filter((shot) => !shot.hidden && shot.id !== plan.cardShotId), first = shots[0];
    if (!first) return [];
    const longest = Math.max(...storyClipLengths(models)), length = plannedLength(story, plan, models);
    const at = (test: (shot: Shot) => boolean) => shots.flatMap((shot, index) => test(shot) ? [index + 1] : []);
    const long = at((shot) => spokenSeconds(shotVoiceLine(shot)) + CLIP_TAIL_SEC > longest);
    const speakers = at((shot) => Boolean(shot.voiceover?.trim() && shot.dialogue?.trim()));
    return [
        ...(plannedSeconds(first, false, models) > 6.5 ? ["The opening is slow: shot 1 lasts more than 6 seconds. Say the hook in fewer words, or split the shot."] : []),
        ...(!shotVoiceLine(first) && shots.some((shot) => shotVoiceLine(shot)) ? ["Nothing is said in shot 1, so the hook is only a picture. Give it the strongest line."] : []),
        ...(long.length ? [`${numbers(long)}: the line takes more than ${longest} s to say. Split it over two shots.`] : []),
        ...(speakers.length ? [`${numbers(speakers)}: narrator and dialogue in one shot are read in one voice. Give each a shot of its own.`] : []),
        ...(Math.abs(length - story.targetSec) > Math.max(4, story.targetSec * 0.3) ? [`It will last about ${Math.round(length)} s, not the ${story.targetSec} s asked for. ${length > story.targetSec ? howToShorten(shots, story.targetSec - (plan.cardShotId ? CLOSING_CARD_SEC : 0), plan, new Set(clipsToMake(story, plan).map((shot) => shot.id)), models).join(" ") : "Add shots or lines."}`] : []),
    ];
}

/** What the server had to do differently from the plan, or what is wrong with the result. Each reader says it in its own words. */
export const PRODUCTION_WARNINGS = [
    "clip_failed", "clip_refused", "clip_over_limit", "line_too_long", "neighbour_picture", "old_picture_kept", "reworded", "voice_missing", "line_cut", "card_missing",
    "look_may_differ", "picture_missing", "long_caption", "length",
] as const;
export type ProductionWarningCode = (typeof PRODUCTION_WARNINGS)[number];
export type ProductionWarning = {
    code: ProductionWarningCode;
    /** Its number in the video, from 1. */
    shot?: number;
    /** `reworded`: what the shot shows now. `look_may_differ`: who couldn't be drawn beforehand. */
    value?: string;
    /** `neighbour_picture`: the safety check refused the shot's own. */
    refused?: boolean;
    /** `length`: how long it is, and how long it should have been. */
    seconds?: number;
    asked?: number;
};

const WARNING_WORDS: Record<ProductionWarningCode, (warning: ProductionWarning, shots: string) => string> = {
    clip_failed: (_, shots) => `${shots}: a slowly moving picture, because its clip couldn't be made.`,
    clip_refused: (_, shots) => `${shots}: a slowly moving picture, because the safety check refused its clip.`,
    clip_over_limit: (_, shots) => `${shots}: a slowly moving picture instead of a clip, to stay within the credits.`,
    line_too_long: (_, shots) => `${shots}: a slowly moving picture, because the line is longer than the longest clip.`,
    neighbour_picture: ({ refused }, shots) => `${shots}: shows its neighbour's picture, because ${refused ? "the safety check refused its own" : "its own couldn't be made"}.`,
    old_picture_kept: (_, shots) => `${shots}: keeps its old picture, because the new one couldn't be made.`,
    reworded: ({ value }, shots) => `${shots}: the safety check refused it, so it shows something else now: "${value ?? ""}"`,
    voice_missing: (_, shots) => `${shots}: the line is only a caption, because it couldn't be read aloud.`,
    line_cut: (_, shots) => `${shots}: the end of the line is cut off, because the clip is shorter than it.`,
    card_missing: () => "The closing card is missing: this server can't draw words into pictures now.",
    look_may_differ: ({ value }) => `${value ?? "Someone"} couldn't be drawn beforehand, so ${value ?? "they"} may look a little different from shot to shot.`,
    picture_missing: (_, shots) => `${shots}: no picture, so it isn't in the video.`,
    long_caption: (_, shots) => `${shots}: the caption is long and fills much of the picture.`,
    length: ({ seconds, asked }) => `It lasts ${seconds} s; ${asked} s were asked for.`,
};

/** The warnings in English, for assistants: the same one about several shots is said once. Videos made before there were codes keep their sentences. */
export function warningLines(warnings: readonly (ProductionWarning | string)[]): string[] {
    const said = new Map<string, { warning: ProductionWarning | string; shots: number[] }>();
    for (const warning of warnings) {
        const { shot, ...rest } = typeof warning === "string" ? { shot: undefined, text: warning } : warning, key = JSON.stringify(rest);
        const known = said.get(key);
        if (!known) said.set(key, { warning, shots: shot === undefined ? [] : [shot] });
        else if (shot !== undefined && !known.shots.includes(shot)) known.shots.push(shot);
    }
    return [...said.values()].map(({ warning, shots }) => typeof warning === "string" ? warning : WARNING_WORDS[warning.code](warning, shots.length ? numbers(shots.sort((a, b) => a - b)) : "It"));
}

/** What to tell the user about a video whose parts are all made, or fix before they see it. */
export function finishedWarnings(story: PlannedStory & Pick<Story, "targetSec">, finishedSec: number | undefined): ProductionWarning[] {
    const shots = storyShots(story).filter((shot) => !shot.hidden);
    const at = (code: ProductionWarningCode, test: (shot: Shot) => boolean): ProductionWarning[] => shots.flatMap((shot, index) => test(shot) ? [{ code, shot: index + 1 }] : []);
    return [
        ...at("picture_missing", (shot) => !shot.keyframeAssetId && !shot.clipAssetId),
        ...at("voice_missing", (shot) => Boolean(shotVoiceLine(shot)) && !shot.voiceAssetId),
        ...at("line_cut", (shot) => Boolean(shot.clipAssetId && shot.voiceSec && shot.voiceSec > (shot.clipTrim ? shot.clipTrim.endSec - shot.clipTrim.startSec : shot.clipSec ?? shot.durationSec) + CLIP_TAIL_SEC)),
        ...at("long_caption", (shot) => shotVoiceLine(shot).length > 140),
        ...(finishedSec && Math.abs(finishedSec - story.targetSec) > Math.max(5, story.targetSec * 0.35) ? [{ code: "length" as const, seconds: Math.round(finishedSec), asked: story.targetSec }] : []),
    ];
}

/** The length a shot's clip is made at once its voice is known. */
export function lengthForVoice(shot: Shot, models: Models): number | null {
    const model = storyVideoModel(models);
    return model ? clipSecondsFor({ durationSec: shotClipSeconds(model, shot) }, shot.voiceSec ?? 0, storyClipLengths(models)) : null;
}
