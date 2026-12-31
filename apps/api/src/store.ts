import { createHash, randomInt, randomUUID } from "node:crypto";
import { BROWSER_RENDER_PROVIDER, REFERRAL_CODE_ALPHABET, REFERRAL_CODE_LENGTH, RENDER_MODEL_ID, shotVoice, shotVoiceLine, storageCredits, type ApiErrorCode, type AssetKind, type CharacterFields, type LocationFields, type CreditBalance, type CreditEntry, type CreditReason, type GenerationRequest, type GenerationStatus, type JobKind, type RenderRequest, type RenderResolution, type PurchaseStatus, type ReportReason, type ShortBatch, type ShortBatchClipStatus, type ShortBatchStatus, type ShotTransition, type StoryBatch, type StoryBatchKind, type StoryBatchStatus, type StoryRecord, type StorySummary } from "@fantasmai/contracts";
import type { Locale } from "@fantasmai/i18n";
import type { StaffRole } from "@fantasmai/contracts";
import type { Database, Row, Sql } from "./db";

/**
 * deletedAt: the account was deleted; its identity can't use it again. role: staff in the admin portal (admin.ts).
 * suspendedAt: staff suspended the account; it is turned away until they lift it.
 */
export type UserRow = {
    id: string; externalId: string; email?: string; displayName: string; locale: Locale; createdAt: string; deletedAt?: string;
    role?: StaffRole; suspendedAt?: string; suspendedReason?: string;
};


/** How a text request ended, for the usage log (text_requests). */
export type TextRequestRecord = {
    purpose?: "chat" | "prompt" | "image" | "video"; providerCostMicrousd?: number;
    apiKeyId?: string; modelId: string; provider: string; promptTokens: number; completionTokens: number; estimated: boolean;
    status: "succeeded" | "failed" | "canceled"; errorCode?: string; durationMs: number;
};

export async function recordTextRequest(sql: Sql, userId: string, record: TextRequestRecord, charge = 0, now = Date.now()) {
    await sql.query(`INSERT INTO text_requests (id, user_id, api_key_id, model_id, provider, prompt_tokens, completion_tokens, estimated,
        credits, status, error_code, duration_ms, created_at, purpose, provider_cost_microusd)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`, [
        `tr_${randomUUID()}`, userId, record.apiKeyId ?? null, record.modelId, record.provider, Math.round(record.promptTokens), Math.round(record.completionTokens),
        record.estimated, Math.max(charge, 0), record.status, record.errorCode ?? null, Math.max(0, Math.round(record.durationMs)), iso(now),
        record.purpose ?? "chat", record.providerCostMicrousd ?? null,
    ]);
}

export type ContentReportRow = { id: string; userId: string; assetId: string; reason: ReportReason; details: string; createdAt: string };

/** How an address that had its signup credits is remembered (signup_grants), also once its account is deleted: not the address itself. Strips +tag aliases. */
export function emailHash(email: string): string {
    const cleaned = email.trim().toLowerCase();
    const at = cleaned.lastIndexOf("@");
    const canonical = at > 0 ? `${cleaned.slice(0, at).replace(/\+.*$/, "")}${cleaned.slice(at)}` : cleaned;
    return createHash("sha256").update(canonical).digest("hex");
}

export type JobRow = {
    id: string;
    userId: string;
    kind: JobKind;
    modelId: string;
    provider: string;
    status: GenerationStatus;
    prompt: string;
    request: GenerationRequest | RenderRequest;
    parentAssetIds: string[];
    heldCredits: number;
    holdActive: boolean;
    chargedCredits?: number;
    errorCode?: ApiErrorCode;
    deadlineAt: number;
    createdAt: string;
    updatedAt: string;
    finishedAt?: string;
    /** The API key that made the job; unset for the user's own session. */
    apiKeyId?: string;
    /** The production it is a part of (productions.ts), whose credit limit it counts towards. */
    productionId?: string;
    idempotencyKey?: string;
};

export type TaskStatus = "queued" | "submitted" | "succeeded" | "failed" | "canceled";

/** A provider a task left for the model's next route, and why (a gateway error code, e.g. PROVIDER_BALANCE). */
export type TaskFailover = { provider: string; code: string; detail?: string; at: string };

export type TaskRow = {
    id: string;
    jobId: string;
    idx: number;
    provider: string;
    status: TaskStatus;
    unitCredits: number;
    handle?: Record<string, string>;
    attempts: number;
    nextAt: number;
    assetId?: string;
    errorCode?: ApiErrorCode;
    errorDetail?: string;
    /** Providers it left for the next route, oldest first. */
    failovers?: TaskFailover[];
};

export type AssetRow = {
    id: string;
    userId: string;
    kind: AssetKind;
    contentType: string;
    storageKey: string;
    thumbnailKey?: string;
    bytes: number;
    width?: number;
    height?: number;
    durationSec?: number;
    source: "generated" | "upload";
    prompt?: string;
    modelId?: string;
    jobId?: string;
    parentAssetIds: string[];
    /** The API key or connected app that made it, if one did. */
    apiKeyId?: string;
    /** It is a part of a video that one asked for (assetsForJobs, listAssets). */
    forAgent?: true;
    /**
     * Set for a file its client keeps itself (`keep: false`): it stays out of the Library and the cleanup sweep removes it
     * at this time, unless the client deleted it first.
     */
    expiresAt?: string;
    createdAt: string;
};

export type NewJob = Omit<JobRow, "id" | "status" | "holdActive" | "chargedCredits" | "errorCode" | "createdAt" | "updatedAt" | "finishedAt"> & {
    taskCredits: number[];
    maxActiveJobs: number;
    /** When provided, creates the story_takes row atomically in the same DB transaction as the job. */
    storyTake?: { storyId: string; target: TakeTarget; targetId: string };
};

/** existing: the Idempotency-Key was used before, and job is the job that request made (nothing new was created). */
export type CreateJobResult = { ok: true; job: JobRow; takeId?: string; existing?: boolean } | { ok: false; reason: "insufficient_credits" | "too_many_jobs" | "key_limit" | "video_limit" };
export type HoldResult =
    | { ok: true; holdId: string; credits: number; expiresAt: number; existing?: boolean }
    | { ok: false; reason: "insufficient_credits" | "too_many_requests" | "key_limit" | "video_limit" | "idempotency_conflict" };
export type BrowserRenderSettleResult =
    | { ok: true; id: string; status: "succeeded" | "canceled"; chargedCredits: number }
    | { ok: false; reason: "not_found" | "expired" };

/** A personal API key, or an app connected through OAuth (oauthClientId set, no secret). */
export type ApiKeyRow = {
    id: string;
    userId: string;
    name: string;
    hint: string;
    oauthClientId?: string;
    creditLimit: number | null;
    createdAt: string;
    lastUsedAt?: string;
    revokedAt?: string;
    expiresAt?: string;
};
/** A key and what it has spent (charged, plus held by work still running). */
export type ApiKeyUsageRow = ApiKeyRow & { creditsUsed: number };

export type SyncObjectRow = { path: string; revision: string; storageKey: string; contentType: string; bytes: number; updatedAt: string };

export type SyncWrite = {
    userId: string;
    path: string;
    storageKey: string;
    contentType: string;
    bytes: number;
    /** ifMatch: only replace this revision; ifNoneMatch: only create. Neither: write unconditionally. */
    condition: { ifMatch?: string; ifNoneMatch?: boolean };
    quotaBytes: number;
};

export type SyncWriteResult =
    | { ok: true; revision: string; created: boolean; replacedKey?: string }
    | { ok: false; reason: "conflict" | "quota" };

/** A user's referral numbers, as stored. */
export type ReferralStats = { code: string; invited: number; rewarded: number; creditsEarned: number; redeemedCode?: string };

export type RedeemResult =
    | { ok: true }
    | { ok: false; reason: "unknown_code" | "own_code" | "newer_account" | "already_redeemed" | "too_late" };

/** What an inviter earns when an invited account's first generation is charged. */
export type ReferralRewards = { referrerCredits: number; maxRewardsPerReferrer: number };

export type PurchaseRow = {
    id: string;
    userId: string;
    packId: string;
    credits: number;
    /** In the currency's smallest unit. */
    amount: number;
    currency: string;
    provider: string;
    checkoutId?: string;
    /** Stripe PaymentIntent id (when paid on Stripe), used to match refund and dispute webhooks. */
    paymentIntentId?: string;
    /** In-app purchases: the store's transaction id. */
    transactionId?: string;
    sandbox: boolean;
    status: PurchaseStatus;
    createdAt: string;
    paidAt?: string;
    refundedAt?: string;
    /** Credits that refunds and a dispute took back so far. */
    refundedCredits: number;
};

/** The story fields a write may change (scenes and shots go separately). */
export type StoryFields = Pick<StoryRecord, "projectId" | "title" | "idea" | "format" | "aspect" | "targetSec" | "contentLocale" | "logline" | "step" | "style">
    & { cast: CharacterFields[]; locations: LocationFields[] };
/** A shot to store, with its id already chosen (an existing one of the story, or a new one). */
/** A scene or shot as a script write names it (`resolveScript` keeps the ids the story already has). */
import type { SceneWrite, ShotWrite } from "@fantasmai/contracts";
export type { SceneWrite, ShotWrite };
export type StoryWrite = {
    userId: string;
    storyId: string;
    /** The version the writer read: the write happens only if the story is still at it. */
    version: number;
    fields?: Partial<StoryFields>;
    /** The whole script: scenes and shots left out are deleted. */
    scenes?: SceneWrite[];
    /** One scene's shots: its shots left out are deleted. */
    sceneShots?: { sceneId: string; shots: ShotWrite[] };
    /** One shot's picks (keyframe, clip) and Timeline edits (transition, clip trim, left out). */
    shotPick?: {
        shotId: string; keyframeAssetId?: string; clipAssetId?: string; transition?: ShotTransition;
        /** For the clip `assetId`; null clears it. */
        clipTrim?: { assetId: string; startSec: number; endSec: number } | null;
        hidden?: boolean;
    };
};
/**
 * What a take belongs to: a character's or a location's reference sheets, a shot's keyframes ("shot"), voice lines
 * ("voice") or clips ("clip", target id the shot's), or the story's animatic or full renders ("animatic", "render",
 * target id the story's).
 */
export type TakeTarget = "character" | "location" | "shot" | "voice" | "clip" | "animatic" | "render";
/** Takes shown per character, location or shot: the newest ones. */
const TAKES_PER_TARGET = 12;
export type StoryWriteResult = { ok: true; story: StoryRecord } | { ok: false; reason: "not_found" | "conflict" };

/** Story fields and their columns; JSONB ones are sent as JSON text. */
const STORY_COLUMNS: [field: keyof StoryFields, column: string, jsonb?: true][] = [
    ["projectId", "project_id"], ["title", "title"], ["idea", "idea"], ["format", "format"], ["aspect", "aspect"],
    ["targetSec", "target_sec"], ["contentLocale", "content_locale"], ["logline", "logline"], ["step", "step"],
    ["style", "style", true], ["cast", "cast_members", true], ["locations", "locations", true],
];

const iso = (ms: number) => new Date(ms).toISOString();
const opt = <T>(value: unknown): T | undefined => (value === null || value === undefined ? undefined : value as T);
const optNumber = (value: unknown) => (value === null || value === undefined ? undefined : Number(value));
/** A TIMESTAMPTZ as an ISO string: drivers return Date objects. */
const time = (value: unknown) => (value instanceof Date ? value : new Date(String(value))).toISOString();
const optTime = (value: unknown) => (value === null || value === undefined ? undefined : time(value));
/** JSONB arrives parsed; a string is tolerated in case a driver leaves it as text. */
const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;

/** JSON with object keys sorted, so two equal metadata objects compare equal regardless of key order. */
function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    if (value && typeof value === "object") {
        return `{${Object.keys(value).sort().filter((key) => (value as Record<string, unknown>)[key] !== undefined)
            .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
}

function toUser(row: Row): UserRow {
    return {
        id: String(row.id), externalId: String(row.external_id), email: opt(row.email), displayName: String(row.display_name), locale: row.locale as Locale, createdAt: time(row.created_at), deletedAt: optTime(row.deleted_at),
        role: row.role === "admin" || row.role === "operator" ? row.role : undefined, suspendedAt: optTime(row.suspended_at), suspendedReason: opt(row.suspended_reason),
    };
}

function toPurchase(row: Row): PurchaseRow {
    return {
        id: String(row.id), userId: String(row.user_id), packId: String(row.pack_id), credits: Number(row.credits), amount: Number(row.amount),
        currency: String(row.currency), provider: String(row.provider), checkoutId: opt(row.checkout_id), paymentIntentId: opt(row.payment_intent_id), transactionId: opt(row.transaction_id),
        sandbox: Boolean(row.sandbox), status: row.status as PurchaseStatus, createdAt: time(row.created_at), paidAt: optTime(row.paid_at), refundedAt: optTime(row.refunded_at),
        refundedCredits: Math.min(Number(row.credits), Number(row.refunded_credits) + Number(row.disputed_credits)),
    };
}

function toSyncObject(row: Row): SyncObjectRow {
    return { path: String(row.path), revision: String(row.revision), storageKey: String(row.storage_key), contentType: String(row.content_type), bytes: Number(row.bytes), updatedAt: time(row.updated_at) };
}

function toJob(row: Row): JobRow {
    return {
        id: String(row.id),
        userId: String(row.user_id),
        kind: row.kind as JobRow["kind"],
        modelId: String(row.model_id),
        provider: String(row.provider),
        status: row.status as GenerationStatus,
        prompt: String(row.prompt),
        request: json(row.request),
        parentAssetIds: json(row.parent_asset_ids),
        heldCredits: Number(row.held_credits),
        holdActive: Boolean(row.hold_active),
        chargedCredits: optNumber(row.charged_credits),
        errorCode: opt(row.error_code),
        deadlineAt: Number(row.deadline_at),
        createdAt: time(row.created_at),
        updatedAt: time(row.updated_at),
        finishedAt: optTime(row.finished_at),
        apiKeyId: opt(row.api_key_id),
        productionId: opt(row.production_id),
        idempotencyKey: opt(row.idempotency_key),
    };
}

/** Every file a story row names: reference images (style, cast and locations) and its music. */
function storyRefIds(row: Row): string[] {
    const style = json<StoryRecord["style"]>(row.style);
    const cast = json<StoryRecord["cast"]>(row.cast_members);
    const locations = json<StoryRecord["locations"] | null>(row.locations) ?? [];
    return [...new Set([
        ...(style.refAssetIds ?? []), ...cast.flatMap((item) => item.refAssetIds ?? []), ...locations.flatMap((item) => item.refAssetIds ?? []),
        ...(style.musicAssetId ? [style.musicAssetId] : []), ...(style.logoAssetId ? [style.logoAssetId] : []),
    ])];
}

type Take = StoryRecord["cast"][number]["takes"][number];
/** A take as read, with what only the server looks at: a clip's first frame and its file's length. */
type TakeRow = Take & { firstFrame?: string; durationSec?: number };
type TakeList = TakeRow[];
const publicTake = ({ firstFrame: _firstFrame, durationSec: _durationSec, ...take }: TakeRow): Take => take;

/**
 * Take rows (joined with their jobs) by "kind:target id", newest first. A finished take whose file was deleted
 * drops out, like a deleted reference image; one the user's web app made never had a file here and says so.
 */
function takesByTarget(rows: Row[]): Map<string, TakeList> {
    const byTarget = new Map<string, TakeList>();
    for (const row of rows) {
        const status = row.status as GenerationStatus;
        const elsewhere = status === "succeeded" && !row.asset_id && row.on_device === true;
        if (status === "succeeded" && !row.asset_id && !elsewhere) continue;
        const key = `${row.target_kind}:${row.target_id}`;
        const list = byTarget.get(key) ?? [];
        if (list.length >= TAKES_PER_TARGET) continue;
        const kind = row.kind === "render" ? "video" : (row.kind as Take["kind"] | undefined) ?? "image";
        list.push({
            id: String(row.id), kind, modelId: String(row.model_id), prompt: String(row.prompt), status,
            credits: Number(row.charged_credits ?? row.held_credits), selected: false, createdAt: time(row.created_at),
            ...(row.asset_id ? { assetId: String(row.asset_id) } : {}),
            ...(elsewhere ? { renderedOn: "device" as const } : {}),
            ...(typeof row.voice === "string" ? { voice: row.voice } : {}),
            ...(typeof row.first_frame === "string" ? { firstFrame: row.first_frame } : {}),
            ...(row.asset_duration_sec === null || row.asset_duration_sec === undefined ? {} : { durationSec: Number(row.asset_duration_sec) }),
        });
        byTarget.set(key, list);
    }
    return byTarget;
}

/** The cast or locations as stored: takes are rows of their own, never part of the JSON. */
const withoutTakes = <T extends { takes?: unknown }>(items: T[]) => items.map(({ takes: _takes, ...item }) => item);

/**
 * `live`: the files it names that still exist, with their lengths; a deleted file drops out of the story instead of showing broken.
 * `takes`: from takesByTarget; a take is selected when its image is one of its target's reference images.
 */
export type StoryBatchRow = {
    id: string;
    storyId: string;
    userId: string;
    kind: StoryBatchKind;
    modelId?: string;
    shotIds: string[];
    completedShotIds: string[];
    failedShotIds: string[];
    status: StoryBatchStatus;
    errorCode?: ApiErrorCode;
    notify: boolean;
    /** The key or connected app that started it, if an agent did. */
    apiKeyId?: string;
    createdAt: string;
    updatedAt: string;
    finishedAt?: string;
};

function toStoryBatchRow(row: Row): StoryBatchRow {
    return {
        id: String(row.id),
        storyId: String(row.story_id),
        userId: String(row.user_id),
        kind: row.kind as StoryBatchKind,
        modelId: opt(row.model_id),
        shotIds: json<string[]>(row.shot_ids),
        completedShotIds: json<string[]>(row.completed_shot_ids),
        failedShotIds: json<string[]>(row.failed_shot_ids),
        status: row.status as StoryBatchStatus,
        errorCode: opt(row.error_code),
        notify: Boolean(row.notify),
        apiKeyId: opt(row.api_key_id),
        createdAt: time(row.created_at),
        updatedAt: time(row.updated_at),
        finishedAt: optTime(row.finished_at),
    };
}

export function storyBatchToContract(row: StoryBatchRow): StoryBatch {
    const done = row.completedShotIds.length;
    const failed = row.failedShotIds.length;
    const total = row.shotIds.length;
    return {
        id: row.id,
        kind: row.kind,
        ...(row.modelId ? { modelId: row.modelId } : {}),
        total,
        done,
        failed,
        pending: row.status === "running" ? Math.max(0, total - done - failed) : 0,
        status: row.status,
        ...(row.errorCode ? { errorCode: row.errorCode } : {}),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    };
}

/** One clip of a Short Story batch as stored: the request it starts, and how far it got. */
export type ShortBatchClipRow = {
    key: string;
    request: GenerationRequest;
    status: ShortBatchClipStatus;
    jobId?: string;
    errorCode?: ApiErrorCode;
    /** Starts that failed for an unexpected reason (the database was down, say); the clip gives up after a few. */
    attempts?: number;
};

export type ShortBatchRow = {
    id: string;
    userId: string;
    idempotencyKey?: string;
    title: string;
    clips: ShortBatchClipRow[];
    credits: number;
    status: ShortBatchStatus;
    errorCode?: ApiErrorCode;
    notify: boolean;
    createdAt: string;
    updatedAt: string;
    finishedAt?: string;
};

function toShortBatchRow(row: Row): ShortBatchRow {
    return {
        id: String(row.id),
        userId: String(row.user_id),
        idempotencyKey: opt(row.idempotency_key),
        title: String(row.title ?? ""),
        clips: json<ShortBatchClipRow[]>(row.clips),
        credits: Number(row.credits),
        status: row.status as ShortBatchStatus,
        errorCode: opt(row.error_code),
        notify: Boolean(row.notify),
        createdAt: time(row.created_at),
        updatedAt: time(row.updated_at),
        finishedAt: optTime(row.finished_at),
    };
}

export function shortBatchToContract(row: ShortBatchRow): ShortBatch {
    return {
        id: row.id,
        status: row.status,
        ...(row.errorCode ? { errorCode: row.errorCode } : {}),
        credits: row.credits,
        clips: row.clips.map((clip) => ({
            key: clip.key,
            status: clip.status,
            ...(clip.jobId ? { jobId: clip.jobId } : {}),
            ...(clip.errorCode ? { errorCode: clip.errorCode } : {}),
        })),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        ...(row.finishedAt ? { finishedAt: row.finishedAt } : {}),
    };
}

function toStory(row: Row, scenes: Row[], shots: Row[], live?: ReadonlyMap<string, number | undefined>, takes = new Map<string, TakeList>(), spentCredits = 0, batches: StoryBatch[] = []): StoryRecord {
    const refs = (ids: string[] | undefined) => (ids ?? []).filter((id) => !live || live.has(id));
    const withTakes = <T extends { id: string; refAssetIds?: string[]; locked?: boolean }>(kind: TakeTarget, item: T) => {
        const refAssetIds = refs(item.refAssetIds);
        return {
            ...item, refAssetIds, locked: item.locked ?? false,
            takes: (takes.get(`${kind}:${item.id}`) ?? []).map((take) => ({ ...publicTake(take), selected: !!take.assetId && refAssetIds.includes(take.assetId) })),
        };
    };
    const style = json<StoryRecord["style"]>(row.style);
    const cast = json<StoryRecord["cast"]>(row.cast_members).map((character) => withTakes("character", character));
    const locations = (json<StoryRecord["locations"] | null>(row.locations) ?? []).map((location) => withTakes("location", location));
    // A character taken out of the cast drops out of the shots that named it; a removed location, out of its scenes.
    const castIds = new Set(cast.map((character) => character.id));
    const locationIds = new Set(locations.map((location) => location.id));
    const { musicAssetId: music, logoAssetId: logo, ...withoutFiles } = style;
    const animatic = takes.get(`animatic:${String(row.id)}`)?.[0];
    const render = takes.get(`render:${String(row.id)}`)?.[0];
    const byScene = new Map<string, Row[]>();
    for (const shot of shots) byScene.set(String(shot.scene_id), [...(byScene.get(String(shot.scene_id)) ?? []), shot]);
    return {
        id: String(row.id), projectId: opt<string>(row.project_id) ?? null, title: String(row.title), idea: String(row.idea),
        format: row.format as StoryRecord["format"], aspect: row.aspect as StoryRecord["aspect"], targetSec: Number(row.target_sec),
        contentLocale: String(row.content_locale), logline: String(row.logline), step: row.step as StoryRecord["step"],
        style: {
            ...withoutFiles, refAssetIds: refs(style.refAssetIds),
            // Music or a logo whose file was deleted drops out, like a reference image.
            ...(music && (!live || live.has(music)) ? { musicAssetId: music } : {}), ...(logo && (!live || live.has(logo)) ? { logoAssetId: logo } : {}),
        },
        cast, locations,
        scenes: scenes.map((scene) => ({
            id: String(scene.id), order: Number(scene.position), title: String(scene.title), summary: String(scene.summary),
            ...(scene.target_sec === null || scene.target_sec === undefined ? {} : { targetSec: Number(scene.target_sec) }),
            ...(typeof scene.location_id === "string" && locationIds.has(scene.location_id) ? { locationId: scene.location_id } : {}),
            shots: (byScene.get(String(scene.id)) ?? []).map((shot) => {
                const shotTakes = takes.get(`shot:${String(shot.id)}`) ?? [];
                // The keyframe picked, while its file exists; else the newest one made, so a batch needs no picking.
                const picked = typeof shot.keyframe_asset_id === "string" && (!live || live.has(shot.keyframe_asset_id)) ? shot.keyframe_asset_id : undefined;
                const keyframeAssetId = picked ?? shotTakes.find((take) => take.status === "succeeded" && take.assetId)?.assetId;
                const lines = {
                    ...(shot.dialogue === null || shot.dialogue === undefined ? {} : { dialogue: String(shot.dialogue) }),
                    ...(shot.voiceover === null || shot.voiceover === undefined ? {} : { voiceover: String(shot.voiceover) }),
                };
                const characterIds = json<string[]>(shot.character_ids).filter((id) => castIds.has(id));
                // The voice line that reads the line as it is now, in the speaker's (or story's) voice now: an edit or voice change needs a new one.
                const line = shotVoiceLine(lines);
                const expectedVoice = shotVoice({ style, cast }, { ...lines, characterIds });
                const voiceTakes = takes.get(`voice:${String(shot.id)}`) ?? [];
                const spoken = line ? voiceTakes.find((take) => take.status === "succeeded" && take.assetId && take.prompt === line && take.voice === expectedVoice) : undefined;
                // The clip picked, while its file exists; else the newest one made from the keyframe as it is now.
                const clipTakes = takes.get(`clip:${String(shot.id)}`) ?? [];
                const pickedClip = typeof shot.clip_asset_id === "string" && (!live || live.has(shot.clip_asset_id)) ? shot.clip_asset_id : undefined;
                const trim = json<{ assetId: string; startSec: number; endSec: number } | null>(shot.clip_trim);
                const clip = pickedClip ? clipTakes.find((take) => take.assetId === pickedClip) ?? { assetId: pickedClip, durationSec: live?.get(pickedClip) }
                    : keyframeAssetId ? clipTakes.find((take) => take.status === "succeeded" && take.assetId && take.firstFrame === keyframeAssetId) : undefined;
                return {
                    id: String(shot.id), order: Number(shot.position), description: String(shot.description), camera: String(shot.camera),
                    durationSec: Number(shot.duration_sec), characterIds,
                    ...lines,
                    transition: shot.transition as StoryRecord["scenes"][number]["shots"][number]["transition"],
                    ...(keyframeAssetId ? { keyframeAssetId } : {}),
                    takes: shotTakes.map((take) => ({ ...publicTake(take), selected: !!take.assetId && take.assetId === keyframeAssetId })),
                    ...(spoken ? { voiceAssetId: spoken.assetId, ...(spoken.durationSec ? { voiceSec: spoken.durationSec } : {}) } : {}),
                    voiceTakes: voiceTakes.map((take) => ({ ...publicTake(take), selected: take === spoken })),
                    ...(clip?.assetId ? { clipAssetId: clip.assetId, ...(clip.durationSec ? { clipSec: clip.durationSec } : {}) } : {}),
                    clipTakes: clipTakes.map((take) => ({ ...publicTake(take), selected: !!take.assetId && take.assetId === clip?.assetId })),
                    // A trim belongs to the clip it was set on: another clip plays whole until it is trimmed.
                    ...(trim && clip?.assetId && trim.assetId === clip.assetId ? { clipTrim: { startSec: trim.startSec, endSec: trim.endSec } } : {}),
                    ...(shot.hidden === true ? { hidden: true } : {}),
                };
            }),
        })),
        ...(animatic ? { animatic: { ...publicTake(animatic), selected: true } } : {}),
        ...(render ? { render: { ...publicTake(render), selected: true } } : {}),
        batches,
        spentCredits,
        version: Number(row.version), createdAt: time(row.created_at), updatedAt: time(row.updated_at),
    };
}

function toApiKey(row: Row): ApiKeyRow {
    return {
        id: String(row.id), userId: String(row.user_id), name: String(row.name), hint: String(row.hint), oauthClientId: opt(row.oauth_client_id),
        creditLimit: row.credit_limit === null || row.credit_limit === undefined ? null : Number(row.credit_limit),
        createdAt: time(row.created_at), lastUsedAt: optTime(row.last_used_at), revokedAt: optTime(row.revoked_at),
        expiresAt: optTime(row.expires_at),
    };
}

/** How often a key's last_used_at is written (it's for display, not auditing). */
const KEY_TOUCH_MS = 60_000;
const RUNNING_PAGE = 50;
/** How long a text request's hold is kept after it expired, so the request is still charged when it ends (holdCredits). */
const OPEN_REQUEST_MS = 24 * 60 * 60_000;

function toTask(row: Row): TaskRow {
    return {
        id: String(row.id),
        jobId: String(row.job_id),
        idx: Number(row.idx),
        provider: String(row.provider),
        status: row.status as TaskStatus,
        unitCredits: Number(row.unit_credits),
        handle: row.handle === null || row.handle === undefined ? undefined : json(row.handle),
        attempts: Number(row.attempts),
        nextAt: Number(row.next_at),
        assetId: opt(row.asset_id),
        errorCode: opt(row.error_code),
        errorDetail: opt(row.error_detail),
        ...(row.failovers === null || row.failovers === undefined ? {} : { failovers: json<TaskFailover[]>(row.failovers) }),
    };
}

/** Made for a video that a key or connected app asked for, also when the user agreed to it themself and so pays for it (productions.ts). */
const FOR_AGENT = "EXISTS (SELECT 1 FROM jobs j JOIN productions p ON p.id = j.production_id WHERE j.id = assets.job_id AND p.made_by_key_id IS NOT NULL)";

function toAsset(row: Row): AssetRow {
    return {
        ...(row.for_agent === true ? { forAgent: true as const } : {}),
        id: String(row.id),
        userId: String(row.user_id),
        kind: row.kind as AssetKind,
        contentType: String(row.content_type),
        storageKey: String(row.storage_key),
        thumbnailKey: opt(row.thumbnail_key),
        bytes: Number(row.bytes),
        width: optNumber(row.width),
        height: optNumber(row.height),
        durationSec: optNumber(row.duration_sec),
        source: row.source as AssetRow["source"],
        prompt: opt(row.prompt),
        modelId: opt(row.model_id),
        jobId: opt(row.job_id),
        parentAssetIds: json(row.parent_asset_ids),
        apiKeyId: opt(row.api_key_id),
        expiresAt: row.expires_at ? time(row.expires_at) : undefined,
        createdAt: time(row.created_at),
    };
}

/** How long a runner may work on a task it claimed before another runner may take it over (it crashed). */
const TASK_LEASE_MS = 5 * 60_000;

/**
 * All reads and writes of server-owned data, on Postgres. Methods are coarse (one transaction each).
 *
 * Transactions run at READ COMMITTED. Ones that check something and then write (enough credits? too many
 * jobs? the right sync revision?) first lock the user's row, so two requests of one user take turns while
 * different users never wait for each other. Inside a transaction every query goes through `tx`.
 */
export class Store {
    constructor(
        private readonly db: Database,
        private readonly now: () => number = Date.now,
        private readonly rewards: ReferralRewards = { referrerCredits: 0, maxRewardsPerReferrer: 0 },
        /** How long a deleted row's files wait in blob_cleanup (FileCleanupConfig.deleteDelayMs). */
        private readonly blobDeleteDelayMs = 60_000,
    ) {}

    private async one(sql: Sql, text: string, ...params: unknown[]): Promise<Row | undefined> {
        return (await sql.query(text, params)).rows[0];
    }

    private async all(sql: Sql, text: string, ...params: unknown[]): Promise<Row[]> {
        return (await sql.query(text, params)).rows;
    }

    private async run(sql: Sql, text: string, ...params: unknown[]): Promise<number> {
        return (await sql.query(text, params)).rowCount;
    }

    /**
     * Makes the rest of the transaction wait for (and then block) other transactions that lock this user.
     * NO KEY UPDATE: rows that merely reference the user (credit entries, jobs) can still be written meanwhile.
     */
    private async lockUser(tx: Sql, userId: string) {
        await tx.query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE", [userId]);
    }

    // ── Users ────────────────────────────────────────────────────────────────

    /** Finds the user for an auth identity, creating it (with its signup grant) on first sight. */
    async getUser(id: string): Promise<UserRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM users WHERE id = $1", id);
        return row ? toUser(row) : undefined;
    }

    async ensureUser({ externalId, email, locale, signupCredits }: { externalId: string; email?: string; locale: Locale; signupCredits: number }): Promise<UserRow> {
        const existing = await this.one(this.db, "SELECT * FROM users WHERE external_id = $1", externalId);
        if (existing) {
            // Keep the email in step with the identity provider (users can change it there). A deleted account keeps none.
            if (email && existing.email !== email && !existing.deleted_at) {
                await this.run(this.db, "UPDATE users SET email = $1 WHERE id = $2", email, String(existing.id));
                return { ...toUser(existing), email };
            }
            return toUser(existing);
        }
        return this.db.transaction(async (tx) => {
            // Two first requests at once: the second insert waits for the first and then does nothing.
            const created = await this.one(tx, `INSERT INTO users (id, external_id, email, locale, created_at) VALUES ($1, $2, $3, $4, $5)
                ON CONFLICT (external_id) DO NOTHING RETURNING *`, `u_${randomUUID()}`, externalId, email ?? null, locale, iso(this.now()));
            if (!created) return toUser((await this.one(tx, "SELECT * FROM users WHERE external_id = $1", externalId))!);
            // Once per address: not again under another +tag, nor after its account was deleted.
            if (signupCredits > 0 && (!email || await this.claimSignupGrant(tx, email))) await this.addEntry(tx, String(created.id), signupCredits, "signup_grant");
            return toUser(created);
        });
    }

    /** Notes that an address had its signup credits; false if it already had. */
    private async claimSignupGrant(tx: Sql, email: string): Promise<boolean> {
        return Boolean(await this.one(tx, "INSERT INTO signup_grants (email_hash, created_at) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING email_hash", emailHash(email), iso(this.now())));
    }

    /** Jobs still queued or running, to stop before an account is deleted. */
    async openJobIds(userId: string): Promise<string[]> {
        return (await this.all(this.db, "SELECT id FROM jobs WHERE user_id = $1 AND status IN ('queued', 'running')", userId)).map((row) => String(row.id));
    }

    /**
     * Deletes everything the account owns and keeps a tombstone user row (see the migration). Paid purchases
     * stay, as anonymous records for the books; referrals other people redeemed stay too. Returns the storage
     * keys of the account's files, which the caller removes once this has committed.
     */
    async deleteAccount(userId: string): Promise<{ storageKeys: string[] }> {
        return this.db.transaction(async (tx) => {
            const user = await this.one(tx, "SELECT * FROM users WHERE id = $1 FOR UPDATE", userId);
            if (!user || user.deleted_at) return { storageKeys: [] };
            const keys = await this.all(tx, `SELECT storage_key FROM assets WHERE user_id = $1
                UNION SELECT thumbnail_key AS storage_key FROM assets WHERE user_id = $1 AND thumbnail_key IS NOT NULL
                UNION SELECT storage_key FROM sync_objects WHERE user_id = $1`, userId);
            await this.run(tx, "DELETE FROM job_tasks WHERE job_id IN (SELECT id FROM jobs WHERE user_id = $1)", userId);
            for (const table of ["jobs", "assets", "sync_objects", "credit_holds", "credit_entries", "api_keys", "referral_codes", "content_reports", "push_devices", "web_push_browsers", "render_devices", "app_links", "app_commands", "story_batches", "short_batches", "productions", "stories", "text_requests", "storage_meters", "social_accounts", "video_formats", "video_recipes", "brands", "clipping_projects"]) {
                await this.run(tx, `DELETE FROM ${table} WHERE user_id = $1`, userId);
            }
            await this.run(tx, "DELETE FROM purchases WHERE user_id = $1 AND status NOT IN ('paid', 'refunded')", userId);
            await this.run(tx, "UPDATE users SET email = NULL, display_name = '', role = NULL, deleted_at = $1 WHERE id = $2", iso(this.now()), userId);
            // The address it has now may not be the one it signed up with.
            if (user.email) await this.claimSignupGrant(tx, String(user.email));
            const storageKeys = keys.map((row) => String(row.storage_key));
            await this.scheduleBlobDeletions(tx, storageKeys);
            return { storageKeys };
        });
    }

    async updateUser(id: string, patch: { displayName?: string; locale?: Locale }): Promise<UserRow> {
        const row = await this.one(this.db, "UPDATE users SET display_name = COALESCE($1, display_name), locale = COALESCE($2, locale) WHERE id = $3 RETURNING *",
            patch.displayName ?? null, patch.locale ?? null, id);
        return toUser(row!);
    }

    // ── Credits ──────────────────────────────────────────────────────────────

    private async addEntry(tx: Sql, userId: string, delta: number, reason: CreditReason, jobId?: string, purchaseId?: string, apiKeyId?: string, productionId?: string) {
        await this.run(tx, "INSERT INTO credit_entries (id, user_id, delta, reason, job_id, purchase_id, api_key_id, created_at, production_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
            `ce_${randomUUID()}`, userId, delta, reason, jobId ?? null, purchaseId ?? null, apiKeyId ?? null, iso(this.now()), productionId ?? null);
    }

    /** Credits a key has been charged, plus what it holds for jobs and requests still running. */
    private async keyUsage(sql: Sql, apiKeyId: string): Promise<number> {
        const row = (await this.one(sql, `SELECT
            (SELECT COALESCE(-SUM(delta), 0) FROM credit_entries WHERE api_key_id = $1) AS charged,
            (SELECT COALESCE(SUM(held_credits), 0) FROM jobs WHERE api_key_id = $1 AND hold_active) AS job_holds,
            (SELECT COALESCE(SUM(credits), 0) FROM credit_holds WHERE api_key_id = $1 AND expires_at > $2) AS request_holds`, apiKeyId, this.now()))!;
        return Number(row.charged) + Number(row.job_holds) + Number(row.request_holds);
    }

    /** Whether a key's cap leaves room for this many more credits. Call with the user locked. */
    private async keyAllows(tx: Sql, apiKeyId: string | undefined, credits: number): Promise<boolean> {
        if (!apiKeyId) return true;
        const key = await this.one(tx, "SELECT credit_limit FROM api_keys WHERE id = $1 AND revoked_at IS NULL", apiKeyId);
        // Disconnected: nothing more is paid for in its name, whatever was still being made.
        if (!key) return false;
        if (key.credit_limit === null || key.credit_limit === undefined) return true;
        return (await this.keyUsage(tx, apiKeyId)) + credits <= Number(key.credit_limit);
    }

    /** Credits a production has been charged, and what it holds for work still running. */
    private async productionUse(sql: Sql, productionId: string): Promise<{ spent: number; held: number }> {
        const row = (await this.one(sql, `SELECT
            (SELECT COALESCE(-SUM(delta), 0) FROM credit_entries WHERE production_id = $1) AS spent,
            (SELECT COALESCE(SUM(held_credits), 0) FROM jobs WHERE production_id = $1 AND hold_active) AS job_holds,
            (SELECT COALESCE(SUM(credits), 0) FROM credit_holds WHERE production_id = $1 AND expires_at > $2) AS request_holds`, productionId, this.now()))!;
        return { spent: Number(row.spent), held: Number(row.job_holds) + Number(row.request_holds) };
    }

    async productionUsage(productionId: string): Promise<{ spent: number; held: number }> {
        return this.productionUse(this.db, productionId);
    }

    /**
     * Whether a production may hold this many more credits: only while it runs, and never past what its user agreed to. Call with
     * the user locked, as stopping one does, so nothing starts after a stop and two servers can't pass the limit together.
     */
    private async productionAllows(tx: Sql, productionId: string | undefined, credits: number): Promise<boolean> {
        if (!productionId) return true;
        const row = await this.one(tx, "SELECT credit_limit, status FROM productions WHERE id = $1", productionId);
        if (!row || row.status !== "running" || row.credit_limit === null) return false;
        const { spent, held } = await this.productionUse(tx, productionId);
        return spent + held + credits <= Number(row.credit_limit);
    }

    /** One statement, so the balance and the holds come from the same moment. */
    private async balanceOf(sql: Sql, userId: string): Promise<CreditBalance> {
        const row = (await this.one(sql, `SELECT
            (SELECT COALESCE(SUM(delta), 0) FROM credit_entries WHERE user_id = $1) AS balance,
            (SELECT COALESCE(SUM(held_credits), 0) FROM jobs WHERE user_id = $1 AND hold_active) AS job_holds,
            (SELECT COALESCE(SUM(credits), 0) FROM credit_holds WHERE user_id = $1 AND expires_at > $2) AS request_holds`, userId, this.now()))!;
        const balance = Number(row.balance);
        const held = Number(row.job_holds) + Number(row.request_holds);
        return { balance, held, available: balance - held };
    }

    async balance(userId: string): Promise<CreditBalance> {
        return this.balanceOf(this.db, userId);
    }

    async creditEntries(userId: string, limit = 50): Promise<CreditEntry[]> {
        return (await this.creditEntriesPage(userId, { limit })).entries.map(({ seq: _seq, ...entry }) => entry);
    }

    async creditEntriesPage(userId: string, { limit = 50, cursor }: { limit?: number; cursor?: { createdAt: string; seq: number } } = {}): Promise<{ entries: (CreditEntry & { seq: number })[]; hasMore: boolean }> {
        const params: unknown[] = [userId];
        const where = ["user_id = $1"];
        if (cursor) {
            params.push(cursor.createdAt, cursor.seq);
            where.push(`(created_at, seq) < ($${params.length - 1}::timestamptz, $${params.length}::bigint)`);
        }
        params.push(limit + 1);
        const rows = await this.all(this.db, `SELECT * FROM credit_entries WHERE ${where.join(" AND ")} ORDER BY created_at DESC, seq DESC LIMIT $${params.length}`, ...params);
        const hasMore = rows.length > limit;
        const page = hasMore ? rows.slice(0, limit) : rows;
        return {
            entries: page.map((row) => ({
                id: String(row.id), seq: Number(row.seq), delta: Number(row.delta), reason: row.reason as CreditReason, jobId: opt(row.job_id), purchaseId: opt(row.purchase_id), createdAt: time(row.created_at),
            })),
            hasMore,
        };
    }

    async grantCredits(userId: string, delta: number, reason: CreditReason): Promise<void> {
        await this.addEntry(this.db, userId, delta, reason);
    }

    /**
     * Reserves credits for a request that runs while the client waits (text or a browser render), or refuses if the user
     * can't afford it or already has maxActive of them running. Settle it with settleHold or settleBrowserRenderHold.
     */
    async holdCredits({
        userId, credits, maxActive, ttlMs, apiKeyId, productionId, idempotencyKey, metadata, idPrefix,
    }: {
        userId: string; credits: number; maxActive: number; ttlMs: number; apiKeyId?: string; productionId?: string;
        idempotencyKey?: string; metadata?: Record<string, unknown>; idPrefix?: string;
    }): Promise<HoldResult> {
        return this.db.transaction(async (tx): Promise<HoldResult> => {
            await this.lockUser(tx, userId);
            const now = this.now();
            // An expired render hold can't be charged any more. A text request that is still running is charged when it ends
            // (settleHold), so its row stays for a day, holding nothing; one that never ended (a crash) goes then.
            await this.run(tx, "DELETE FROM credit_holds WHERE user_id = $1 AND expires_at <= CASE WHEN metadata IS NULL THEN $2::bigint ELSE $3::bigint END", userId, now - OPEN_REQUEST_MS, now);
            if (idempotencyKey) {
                const open = await this.one(tx, "SELECT * FROM credit_holds WHERE user_id = $1 AND idempotency_key = $2", userId, idempotencyKey);
                if (open) {
                    if (canonicalJson(open.metadata === null || open.metadata === undefined ? null : json(open.metadata)) !== canonicalJson(metadata ?? null)) {
                        return { ok: false, reason: "idempotency_conflict" };
                    }
                    return { ok: true, holdId: String(open.id), credits: Number(open.credits), expiresAt: Number(open.expires_at), existing: true };
                }
                const settled = await this.one(tx, "SELECT * FROM jobs WHERE user_id = $1 AND idempotency_key = $2", userId, idempotencyKey);
                if (settled) {
                    if (canonicalJson(json(settled.request)) !== canonicalJson(metadata ?? null)) return { ok: false, reason: "idempotency_conflict" };
                    return { ok: true, holdId: String(settled.id), credits: Number(settled.held_credits), expiresAt: Number(settled.deadline_at), existing: true };
                }
            }
            const active = Number((await this.one(tx, "SELECT COUNT(*) AS n FROM credit_holds WHERE user_id = $1 AND expires_at > $2", userId, now))!.n);
            if (active >= maxActive) return { ok: false, reason: "too_many_requests" };
            if ((await this.balanceOf(tx, userId)).available < credits) return { ok: false, reason: "insufficient_credits" };
            if (!(await this.keyAllows(tx, apiKeyId, credits))) return { ok: false, reason: "key_limit" };
            if (!(await this.productionAllows(tx, productionId, credits))) return { ok: false, reason: "video_limit" };
            const id = `${idPrefix ?? "hold"}_${randomUUID()}`;
            const expiresAt = now + ttlMs;
            await this.run(tx, `INSERT INTO credit_holds (id, user_id, credits, expires_at, created_at, api_key_id, idempotency_key, metadata, production_id)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            id, userId, credits, expiresAt, iso(now), apiKeyId ?? null, idempotencyKey ?? null, metadata ? JSON.stringify(metadata) : null, productionId ?? null);
            return { ok: true, holdId: id, credits, expiresAt, existing: false };
        });
    }

    /**
     * Ends a hold and charges what the request actually used (0 for nothing). Settling twice charges once.
     * With `record`, the request goes in the usage log (text_requests) with what it was charged.
     */
    async settleHold(holdId: string, userId: string, charge: number, record?: TextRequestRecord): Promise<void> {
        await this.db.transaction(async (tx) => {
            await this.lockUser(tx, userId);
            const removed = await this.one(tx, "DELETE FROM credit_holds WHERE id = $1 AND user_id = $2 RETURNING api_key_id, production_id", holdId, userId);
            if (removed && charge > 0) await this.addEntry(tx, userId, -charge, "generation", undefined, undefined, opt(removed.api_key_id), opt(removed.production_id));
            if (removed && record) await recordTextRequest(tx, userId, { ...record, apiKeyId: opt(removed.api_key_id) }, charge, this.now());
        });
    }

    /**
     * Ends a browser render hold: charges the held credits when `outcome` is "succeeded" (unless the hold expired)
     * and records the render job + task under provider "browser" so admin usage counts it alongside media jobs.
     * Settling or canceling an already-settled render returns its recorded outcome without double-charging.
     */
    async settleBrowserRenderHold(holdId: string, userId: string, outcome: "succeeded" | "canceled"): Promise<BrowserRenderSettleResult> {
        return this.db.transaction(async (tx): Promise<BrowserRenderSettleResult> => {
            await this.lockUser(tx, userId);
            const hold = await this.one(tx, "SELECT * FROM credit_holds WHERE id = $1 AND user_id = $2 AND metadata IS NOT NULL", holdId, userId);
            if (hold) {
                const now = this.now();
                await this.run(tx, "DELETE FROM credit_holds WHERE id = $1 AND user_id = $2", holdId, userId);
                if (Number(hold.expires_at) <= now) {
                    return outcome === "canceled"
                        ? { ok: true, id: holdId, status: "canceled", chargedCredits: 0 }
                        : { ok: false, reason: "expired" };
                }
                const heldCredits = Number(hold.credits);
                const charge = outcome === "succeeded" ? heldCredits : 0;
                const apiKeyId = opt<string>(hold.api_key_id);
                if (charge > 0) await this.addEntry(tx, userId, -charge, "generation", holdId, undefined, apiKeyId);
                const meta = json<Record<string, unknown>>(hold.metadata);
                const finishedAt = iso(now);
                await this.run(tx, `INSERT INTO jobs (id, user_id, kind, model_id, provider, status, prompt, request, parent_asset_ids,
                        held_credits, hold_active, charged_credits, provider_cost_microusd, deadline_at, created_at, updated_at, finished_at, api_key_id, idempotency_key)
                    VALUES ($1, $2, 'render', $3, $4, $5, $6, $7, $8, $9, false, $10, 0, $11, $12, $13, $13, $14, $15)`,
                holdId, userId, RENDER_MODEL_ID, BROWSER_RENDER_PROVIDER, outcome, String(meta.title ?? ""), JSON.stringify(meta),
                JSON.stringify(Array.isArray(meta.parentAssetIds) ? meta.parentAssetIds : []), heldCredits, charge, Number(hold.expires_at), time(hold.created_at), finishedAt, apiKeyId ?? null, opt(hold.idempotency_key) ?? null);
                await this.run(tx, `INSERT INTO job_tasks (id, job_id, idx, provider, status, unit_credits, next_at, updated_at, provider_cost_microusd)
                    VALUES ($1, $2, 0, $3, $4, $5, $6, $7, 0)`,
                `task_${randomUUID()}`, holdId, BROWSER_RENDER_PROVIDER, outcome, heldCredits, now, finishedAt);
                return { ok: true, id: holdId, status: outcome, chargedCredits: charge };
            }
            const job = await this.one(tx, "SELECT id, status, charged_credits FROM jobs WHERE id = $1 AND user_id = $2 AND provider = $3",
                holdId, userId, BROWSER_RENDER_PROVIDER);
            if (!job) return { ok: false, reason: "not_found" };
            return { ok: true, id: String(job.id), status: job.status === "succeeded" ? "succeeded" : "canceled", chargedCredits: Number(job.charged_credits ?? 0) };
        });
    }

    // ── Purchases ────────────────────────────────────────────────────────────

    async createPurchase(input: Pick<PurchaseRow, "userId" | "packId" | "credits" | "amount" | "currency" | "provider">): Promise<PurchaseRow> {
        const row = await this.one(this.db, `INSERT INTO purchases (id, user_id, pack_id, credits, amount, currency, provider, status, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8) RETURNING *`,
        `pur_${randomUUID()}`, input.userId, input.packId, input.credits, input.amount, input.currency, input.provider, iso(this.now()));
        return toPurchase(row!);
    }

    /** Purchases the user started since `since` (ms), to limit how many checkouts one account opens. */
    async purchasesStartedSince(userId: string, since: number): Promise<number> {
        return Number((await this.one(this.db, "SELECT COUNT(*) AS n FROM purchases WHERE user_id = $1 AND created_at > $2", userId, iso(since)))!.n);
    }

    async setPurchaseCheckout(id: string, checkoutId: string): Promise<void> {
        await this.run(this.db, "UPDATE purchases SET checkout_id = $1 WHERE id = $2", checkoutId, id);
    }

    async getPurchase(id: string, userId?: string): Promise<PurchaseRow | undefined> {
        const row = userId
            ? await this.one(this.db, "SELECT * FROM purchases WHERE id = $1 AND user_id = $2", id, userId)
            : await this.one(this.db, "SELECT * FROM purchases WHERE id = $1", id);
        return row ? toPurchase(row) : undefined;
    }

    async purchaseByCheckout(checkoutId: string): Promise<PurchaseRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM purchases WHERE checkout_id = $1", checkoutId);
        return row ? toPurchase(row) : undefined;
    }

    async purchaseByPaymentIntent(paymentIntentId: string): Promise<PurchaseRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM purchases WHERE payment_intent_id = $1", paymentIntentId);
        return row ? toPurchase(row) : undefined;
    }

    /**
     * Marks a purchase paid and adds its credits, exactly once however often the payment is reported (the
     * webhook and the user's return both report it). A payment counts even if the purchase was marked
     * expired or failed first: the provider's word that it was paid wins. Never un-refunds a refunded purchase.
     */
    async completePurchase(id: string, paymentIntentId?: string): Promise<PurchaseRow | undefined> {
        return this.db.transaction(async (tx) => {
            const row = await this.one(tx, "SELECT * FROM purchases WHERE id = $1 FOR UPDATE", id);
            if (!row) return undefined;
            if (row.status === "paid" || row.status === "refunded") {
                if (paymentIntentId && !row.payment_intent_id) {
                    const updated = await this.one(tx, "UPDATE purchases SET payment_intent_id = $1 WHERE id = $2 RETURNING *", paymentIntentId, id);
                    return toPurchase(updated!);
                }
                return toPurchase(row);
            }
            const paid = await this.one(tx, "UPDATE purchases SET status = 'paid', paid_at = $1, payment_intent_id = COALESCE($2, payment_intent_id) WHERE id = $3 RETURNING *",
                iso(this.now()), paymentIntentId ?? null, id);
            await this.addEntry(tx, String(row.user_id), Number(row.credits), "purchase", undefined, id);
            await this.rewardReferrer(tx, String(row.user_id));
            return toPurchase(paid!);
        });
    }

    /**
     * Records a store purchase (paid on arrival) and adds its credits, once per store transaction however often
     * it is reported. Returns the purchase and whether this call recorded it.
     */
    async recordStorePurchase(input: Pick<PurchaseRow, "userId" | "packId" | "credits" | "amount" | "currency" | "provider" | "sandbox"> & { transactionId: string }): Promise<{ purchase: PurchaseRow; created: boolean }> {
        return this.db.transaction(async (tx) => {
            const at = iso(this.now());
            const row = await this.one(tx, `INSERT INTO purchases (id, user_id, pack_id, credits, amount, currency, provider, transaction_id, sandbox, status, created_at, paid_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'paid', $10, $10)
                ON CONFLICT (provider, transaction_id) WHERE transaction_id IS NOT NULL DO NOTHING RETURNING *`,
            `pur_${randomUUID()}`, input.userId, input.packId, input.credits, input.amount, input.currency, input.provider, input.transactionId, input.sandbox, at);
            if (!row) {
                const existing = await this.one(tx, "SELECT * FROM purchases WHERE provider = $1 AND transaction_id = $2", input.provider, input.transactionId);
                return { purchase: toPurchase(existing!), created: false };
            }
            await this.addEntry(tx, input.userId, input.credits, "purchase", undefined, String(row.id));
            if (!input.sandbox) await this.rewardReferrer(tx, input.userId);
            return { purchase: toPurchase(row), created: true };
        });
    }

    async purchaseByTransaction(provider: string, transactionId: string): Promise<PurchaseRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM purchases WHERE provider = $1 AND transaction_id = $2", provider, transactionId);
        return row ? toPurchase(row) : undefined;
    }

    /**
     * Takes back a paid purchase's credits for refunds (the balance may go below zero). `share`: how much of the payment has
     * been refunded in all, from 0 to 1. Reports may come twice or out of order, so it never goes down. Undefined if that changes nothing.
     */
    async refundPurchase(id: string, share = 1): Promise<PurchaseRow | undefined> {
        return this.setTakenBack(id, (credits, before) => ({ ...before, refunded: Math.max(before.refunded, Math.round(credits * share)) }));
    }

    /** A dispute holds this share of the payment (0 to 1); 0 once it is won, which gives the credits back. Undefined if that changes nothing. */
    async disputePurchase(id: string, share: number): Promise<PurchaseRow | undefined> {
        return this.setTakenBack(id, (credits, before) => ({ ...before, disputed: Math.round(credits * share) }));
    }

    /** Restores credits once if a store reverses a refund (RevenueCat REFUND_REVERSED). */
    async reverseRefundPurchase(id: string): Promise<PurchaseRow | undefined> {
        return this.setTakenBack(id, (_credits, before) => ({ ...before, refunded: 0 }));
    }

    /** Sets what refunds and a dispute take of a paid purchase, and brings the ledger in line with it. */
    private async setTakenBack(id: string, change: (credits: number, before: { refunded: number; disputed: number }) => { refunded: number; disputed: number }): Promise<PurchaseRow | undefined> {
        return this.db.transaction(async (tx) => {
            const row = await this.one(tx, "SELECT * FROM purchases WHERE id = $1 FOR UPDATE", id);
            if (!row || (row.status !== "paid" && row.status !== "refunded")) return undefined;
            const credits = Number(row.credits);
            const before = { refunded: Number(row.refunded_credits), disputed: Number(row.disputed_credits) };
            const after = change(credits, before);
            if (after.refunded === before.refunded && after.disputed === before.disputed) return undefined;
            const taken = Math.min(credits, after.refunded + after.disputed);
            const updated = await this.one(tx, "UPDATE purchases SET refunded_credits = $1, disputed_credits = $2, status = $3, refunded_at = $4 WHERE id = $5 RETURNING *",
                after.refunded, after.disputed, taken === credits ? "refunded" : "paid", taken ? iso(this.now()) : null, id);
            // What the ledger still has of it decides the entry, so nothing is taken twice. A deleted account has no ledger.
            const ledger = (await this.one(tx, "SELECT COUNT(*) AS n, COALESCE(SUM(delta), 0) AS credits FROM credit_entries WHERE purchase_id = $1", id))!;
            const delta = Number(ledger.n) ? credits - taken - Number(ledger.credits) : 0;
            if (delta) await this.addEntry(tx, String(row.user_id), delta, delta < 0 ? "purchase_refund" : "adjustment", undefined, id);
            return toPurchase(updated!);
        });
    }

    async hasPaidPurchase(userId: string): Promise<boolean> {
        return Boolean(await this.one(this.db, "SELECT 1 FROM purchases WHERE user_id = $1 AND status = 'paid' AND sandbox = false LIMIT 1", userId));
    }

    async assetUsageBytes(userId: string): Promise<number> {
        const row = await this.one(this.db, "SELECT COALESCE(SUM(bytes), 0) AS total FROM assets WHERE user_id = $1", userId);
        return Number(row?.total ?? 0);
    }

    // ── Storage credits (storage-billing.ts) ─────────────────────────────────

    /** Bytes of the files the account keeps: not temporary ones, which their client deletes and nobody pays for. */
    async keptBytes(userId: string): Promise<number> {
        const row = await this.one(this.db, "SELECT COALESCE(SUM(bytes), 0) AS total FROM assets WHERE user_id = $1 AND expires_at IS NULL", userId);
        return Number(row?.total ?? 0);
    }

    async storageMeter(userId: string): Promise<{ microCredits: number; periodStart: number } | undefined> {
        const row = await this.one(this.db, "SELECT micro_credits, period_start FROM storage_meters WHERE user_id = $1", userId);
        return row ? { microCredits: Number(row.micro_credits), periodStart: Date.parse(time(row.period_start)) } : undefined;
    }

    /** Accounts to count now: past the free amount, or with something still to charge, and not counted for `everyMs`. Suspended ones can't delete files, so they aren't charged. */
    async storageMetersDue(freeBytes: number, everyMs: number): Promise<string[]> {
        const rows = await this.all(this.db, `SELECT u.id FROM users u
            LEFT JOIN storage_meters m ON m.user_id = u.id
            LEFT JOIN (SELECT user_id FROM assets WHERE expires_at IS NULL GROUP BY user_id HAVING SUM(bytes) > $1) a ON a.user_id = u.id
            WHERE u.deleted_at IS NULL AND u.suspended_at IS NULL AND (a.user_id IS NOT NULL OR m.micro_credits > 0)
                AND (m.user_id IS NULL OR m.metered_until <= $2)
            ORDER BY u.id`, freeBytes, iso(this.now() - everyMs));
        return rows.map((row) => String(row.id));
    }

    /**
     * Adds what one account's files cost since they were last counted and, once its 30 days are over, charges the whole
     * credits (returned), at most what it has available. An account not counted for over two days (new to this, back under
     * the free amount, suspended) starts from now, so a gap is never charged for.
     */
    async meterStorage(userId: string, { freeBytes, creditsPerGbMonth, startsAt, everyMs, monthMs }: { freeBytes: number; creditsPerGbMonth: number; startsAt: number; everyMs: number; monthMs: number }): Promise<number> {
        return this.db.transaction(async (tx) => {
            await this.lockUser(tx, userId);
            const now = this.now();
            const meter = await this.one(tx, "SELECT * FROM storage_meters WHERE user_id = $1", userId);
            if (!meter) {
                await this.run(tx, "INSERT INTO storage_meters (user_id, metered_until, period_start) VALUES ($1, $2, $2)", userId, iso(now));
                return 0;
            }
            const until = Date.parse(time(meter.metered_until));
            // Another server counted it since it was listed.
            if (now - until < everyMs) return 0;
            const from = now - until > 2 * everyMs ? now : Math.max(until, startsAt);
            const row = (await this.one(tx, `SELECT COALESCE(SUM(bytes), 0) AS used,
                COALESCE(SUM(bytes * EXTRACT(EPOCH FROM ($2::timestamptz - GREATEST(created_at, $3::timestamptz)))), 0) AS byte_seconds
                FROM assets WHERE user_id = $1 AND expires_at IS NULL AND created_at < $2::timestamptz`, userId, iso(now), iso(from)))!;
            // The average number of bytes kept over that time: a file saved halfway through counts half.
            const elapsed = now - from;
            const average = elapsed > 0 ? Number(row.byte_seconds) / (elapsed / 1000) : 0;
            const added = Math.round(storageCredits(average, { freeBytes, creditsPerGbMonth }) * (elapsed / monthMs) * 1e6);
            const micro = Number(meter.micro_credits) + added;
            if (now - Date.parse(time(meter.period_start)) < monthMs) {
                await this.run(tx, "UPDATE storage_meters SET metered_until = $2, micro_credits = $3 WHERE user_id = $1", userId, iso(now), micro);
                return 0;
            }
            const due = Math.floor(micro / 1e6);
            const credits = Math.min(due, Math.max(0, (await this.balanceOf(tx, userId)).available));
            if (credits > 0) await this.addEntry(tx, userId, -credits, "storage");
            // The fraction goes to the next 30 days, unless the account no longer keeps more than the free amount.
            if (Number(row.used) > freeBytes) await this.run(tx, "UPDATE storage_meters SET metered_until = $2, period_start = $2, micro_credits = $3 WHERE user_id = $1", userId, iso(now), micro - due * 1e6);
            else await this.run(tx, "DELETE FROM storage_meters WHERE user_id = $1", userId);
            return credits;
        });
    }

    /** The user's purchases created since `since` (ms), newest first. */
    async purchasesSince(userId: string, since: number, limit = 20): Promise<PurchaseRow[]> {
        const rows = await this.all(this.db, "SELECT * FROM purchases WHERE user_id = $1 AND created_at >= $2 ORDER BY created_at DESC LIMIT $3", userId, iso(since), limit);
        return rows.map(toPurchase);
    }

    /** The user's full purchase history, newest first, cursor-paginated by (createdAt, id). */
    async listPurchases(userId: string, { cursor, limit }: { cursor?: { createdAt: string; id: string }; limit: number }): Promise<PurchaseRow[]> {
        const params: unknown[] = [userId];
        const where = ["user_id = $1"];
        if (cursor) {
            params.push(cursor.createdAt, cursor.id);
            where.push(`(created_at, id) < ($${params.length - 1}::timestamptz, $${params.length})`);
        }
        params.push(limit);
        return (await this.all(this.db, `SELECT * FROM purchases WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`, ...params)).map(toPurchase);
    }

    /** A pending purchase that will never be paid: checkout expired, or the payment failed. */
    async endPurchase(id: string, status: "expired" | "failed"): Promise<PurchaseRow | undefined> {
        await this.run(this.db, "UPDATE purchases SET status = $1 WHERE id = $2 AND status = 'pending'", status, id);
        return this.getPurchase(id);
    }

    // ── Jobs ─────────────────────────────────────────────────────────────────

    /** Non-locking pre-check before calling external moderation so 0-credit or rate-limited callers cannot burn LLM spend. */
    async canQueueJob(userId: string, { credits, maxActiveJobs, apiKeyId }: { credits: number; maxActiveJobs: number; apiKeyId?: string }): Promise<{ ok: true } | { ok: false; reason: "insufficient_credits" | "too_many_jobs" | "key_limit" }> {
        const active = Number((await this.one(this.db, "SELECT COUNT(*) AS n FROM jobs WHERE user_id = $1 AND status IN ('queued', 'running')", userId))!.n);
        if (active >= maxActiveJobs) return { ok: false, reason: "too_many_jobs" };
        if ((await this.balanceOf(this.db, userId)).available < credits) return { ok: false, reason: "insufficient_credits" };
        if (!(await this.keyAllows(this.db, apiKeyId, credits))) return { ok: false, reason: "key_limit" };
        return { ok: true };
    }

    /** Creates a job, its tasks and its credit hold, or refuses if the user can't afford it or has too many running. */
    async createJob(input: NewJob): Promise<CreateJobResult> {
        return this.db.transaction(async (tx): Promise<CreateJobResult> => {
            await this.lockUser(tx, input.userId);
            // Locked, so two retries with one Idempotency-Key that arrive together make one job.
            if (input.idempotencyKey) {
                const existing = await this.one(tx, "SELECT * FROM jobs WHERE user_id = $1 AND idempotency_key = $2", input.userId, input.idempotencyKey);
                if (existing) {
                    const take = input.storyTake ? await this.one(tx, "SELECT id FROM story_takes WHERE job_id = $1 LIMIT 1", String(existing.id)) : undefined;
                    return { ok: true, job: toJob(existing), takeId: take ? String(take.id) : undefined, existing: true };
                }
            }
            const active = Number((await this.one(tx, "SELECT COUNT(*) AS n FROM jobs WHERE user_id = $1 AND status IN ('queued', 'running')", input.userId))!.n);
            if (active >= input.maxActiveJobs) return { ok: false, reason: "too_many_jobs" };
            if ((await this.balanceOf(tx, input.userId)).available < input.heldCredits) return { ok: false, reason: "insufficient_credits" };
            if (!(await this.keyAllows(tx, input.apiKeyId, input.heldCredits))) return { ok: false, reason: "key_limit" };
            if (!(await this.productionAllows(tx, input.productionId, input.heldCredits))) return { ok: false, reason: "video_limit" };
            const id = `job_${randomUUID()}`;
            const now = this.now();
            const job = await this.one(tx, `INSERT INTO jobs (id, user_id, kind, model_id, provider, status, prompt, request, parent_asset_ids, held_credits, hold_active, deadline_at, created_at, updated_at, api_key_id, idempotency_key, production_id)
                VALUES ($1, $2, $3, $4, $5, 'queued', $6, $7, $8, $9, true, $10, $11, $11, $12, $13, $14) RETURNING *`,
            id, input.userId, input.kind, input.modelId, input.provider, input.prompt, JSON.stringify(input.request), JSON.stringify(input.parentAssetIds), input.heldCredits, input.deadlineAt, iso(now),
            input.apiKeyId ?? null, input.idempotencyKey ?? null, input.productionId ?? null);
            await this.run(tx, `INSERT INTO job_tasks (id, job_id, idx, provider, status, unit_credits, next_at, updated_at)
                SELECT t.id, $1, t.idx - 1, $2, 'queued', t.credits, $3, $4 FROM unnest($5::text[], $6::int[]) WITH ORDINALITY AS t(id, credits, idx)`,
            id, input.provider, now, iso(now), input.taskCredits.map(() => `task_${randomUUID()}`), input.taskCredits);
            let takeId: string | undefined;
            if (input.storyTake) {
                takeId = `tk_${randomUUID()}`;
                await this.run(tx, "INSERT INTO story_takes (id, story_id, target_kind, target_id, job_id, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
                    takeId, input.storyTake.storyId, input.storyTake.target, input.storyTake.targetId, id, iso(now));
            }
            return { ok: true, job: toJob(job!), takeId };
        });
    }

    async jobByIdempotencyKey(userId: string, key: string): Promise<JobRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM jobs WHERE user_id = $1 AND idempotency_key = $2", userId, key);
        return row ? toJob(row) : undefined;
    }

    /** Whether this key already holds credits for a render made on a device, or did. */
    async renderHeldFor(userId: string, key: string): Promise<boolean> {
        return Boolean(await this.one(this.db, "SELECT 1 FROM credit_holds WHERE user_id = $1 AND idempotency_key = $2 UNION ALL SELECT 1 FROM jobs WHERE user_id = $1 AND idempotency_key = $2 LIMIT 1", userId, key));
    }

    async getJob(jobId: string, userId?: string): Promise<JobRow | undefined> {
        const row = userId
            ? await this.one(this.db, "SELECT * FROM jobs WHERE id = $1 AND user_id = $2", jobId, userId)
            : await this.one(this.db, "SELECT * FROM jobs WHERE id = $1", jobId);
        return row ? toJob(row) : undefined;
    }

    async listJobs(userId: string, limit: number, { activeOnly = false }: { activeOnly?: boolean } = {}): Promise<JobRow[]> {
        const filter = activeOnly ? " AND status IN ('queued', 'running')" : "";
        return (await this.all(this.db, `SELECT * FROM jobs WHERE user_id = $1${filter} ORDER BY created_at DESC, seq DESC LIMIT $2`, userId, limit)).map(toJob);
    }

    async storyForJob(jobId: string): Promise<string | undefined> {
        const row = await this.one(this.db, "SELECT story_id FROM story_takes WHERE job_id = $1 ORDER BY copied LIMIT 1", jobId);
        return row ? String(row.story_id) : undefined;
    }

    /** What a story's job was made for: a sheet of a character, say, or a shot's clip. */
    async storyTargetOfJob(jobId: string): Promise<{ storyId: string; target: string; targetId: string } | undefined> {
        const row = await this.one(this.db, "SELECT story_id, target_kind, target_id FROM story_takes WHERE job_id = $1 ORDER BY copied LIMIT 1", jobId);
        return row ? { storyId: String(row.story_id), target: String(row.target_kind), targetId: String(row.target_id) } : undefined;
    }

    async storyTakeForJob(jobId: string): Promise<string | undefined> {
        const row = await this.one(this.db, "SELECT id FROM story_takes WHERE job_id = $1 ORDER BY copied LIMIT 1", jobId);
        return row ? String(row.id) : undefined;
    }

    async tasksForJobs(jobIds: string[]): Promise<TaskRow[]> {
        if (!jobIds.length) return [];
        return (await this.all(this.db, "SELECT * FROM job_tasks WHERE job_id = ANY($1::text[]) ORDER BY idx", jobIds)).map(toTask);
    }

    /**
     * Claims tasks of unfinished jobs that are due to be submitted or polled, oldest first. A claimed task
     * isn't due again until TASK_LEASE_MS from now, so another API server won't take it; the runner sets its
     * next time when it's done with it. If this server stops mid-way, another one picks the task up then.
     */
    async dueTasks(now: number, limit: number): Promise<TaskRow[]> {
        const rows = await this.all(this.db, `WITH due AS (
                SELECT t.id, t.next_at AS due_at FROM job_tasks t JOIN jobs j ON j.id = t.job_id
                WHERE t.status IN ('queued', 'submitted') AND t.next_at <= $1 AND j.status IN ('queued', 'running')
                ORDER BY t.next_at LIMIT $2 FOR UPDATE OF t SKIP LOCKED
            )
            UPDATE job_tasks t SET next_at = $3 FROM due WHERE t.id = due.id RETURNING t.*, due.due_at`, now, limit, now + TASK_LEASE_MS);
        return rows.map((row) => ({ ...toTask(row), nextAt: Number(row.due_at) })).sort((a, b) => a.nextAt - b.nextAt);
    }

    async submittedCount(provider: string): Promise<number> {
        return Number((await this.one(this.db, `SELECT COUNT(*) AS n FROM job_tasks t JOIN jobs j ON j.id = t.job_id
            WHERE t.provider = $1 AND (t.status = 'submitted' OR (t.status = 'queued' AND t.next_at > $2)) AND j.status IN ('queued', 'running')`, provider, this.now()))!.n);
    }

    async markSubmitted(task: TaskRow, handle: Record<string, string>, nextAt: number): Promise<void> {
        const now = iso(this.now());
        await this.db.transaction(async (tx) => {
            // A task canceled while it was being submitted stays canceled.
            const submitted = await this.run(tx, "UPDATE job_tasks SET status = 'submitted', handle = $1, next_at = $2, updated_at = $3 WHERE id = $4 AND status = 'queued'",
                JSON.stringify(handle), nextAt, now, task.id);
            if (submitted) await this.run(tx, "UPDATE jobs SET status = 'running', updated_at = $1 WHERE id = $2 AND status = 'queued'", now, task.jobId);
        });
    }

    async reschedule(task: Pick<TaskRow, "id">, nextAt: number, { countAttempt = false }: { countAttempt?: boolean } = {}): Promise<void> {
        await this.run(this.db, "UPDATE job_tasks SET next_at = $1, attempts = attempts + $2, updated_at = $3 WHERE id = $4", nextAt, countAttempt ? 1 : 0, iso(this.now()), task.id);
    }

    /** Records a task's output. Returns false (and stores nothing) if the task already ended, e.g. its job expired or was canceled. */
    // Count each provider result once, including an output later withheld by moderation.
    async recordOutputCost(task: TaskRow, cost: number) {
        if (!Number.isSafeInteger(cost) || cost < 0) return;
        await this.db.transaction(async (tx) => {
            await tx.query("SELECT id FROM jobs WHERE id = $1 FOR UPDATE", [task.jobId]);
            await tx.query("UPDATE job_tasks SET provider_cost_microusd = $2 WHERE id = $1", [task.id, cost]);
            await tx.query(`UPDATE jobs SET provider_cost_microusd = (SELECT CASE WHEN COUNT(*) = COUNT(provider_cost_microusd)
                THEN SUM(provider_cost_microusd) END FROM job_tasks WHERE job_id = $1) WHERE id = $1`, [task.jobId]);
        });
    }

    async completeTask(task: TaskRow, asset: Omit<AssetRow, "createdAt">): Promise<boolean> {
        return this.db.transaction(async (tx) => {
            const current = await this.one(tx, "SELECT status FROM job_tasks WHERE id = $1 FOR UPDATE", task.id);
            if (current?.status !== "submitted" && current?.status !== "queued") return false;
            await this.insertAsset(tx, asset);
            await this.run(tx, "UPDATE job_tasks SET status = 'succeeded', asset_id = $1, updated_at = $2 WHERE id = $3", asset.id, iso(this.now()), task.id);
            return true;
        });
    }

    /**
     * Moves a task from `from` to provider `to` (the model's next route): queued again with no provider handle and a fresh
     * count of attempts, noting the provider it left. The job follows it, so it is listed and costed under the provider that
     * serves it. Returns false, changing nothing, when the task has ended or moved meanwhile.
     */
    async failOverTask(task: Pick<TaskRow, "id" | "jobId">, from: string, to: string, reason: { code: string; detail?: string }): Promise<boolean> {
        const now = this.now();
        const entry: TaskFailover = { provider: from, code: reason.code, ...(reason.detail ? { detail: reason.detail.slice(0, 300) } : {}), at: iso(now) };
        return this.db.transaction(async (tx) => {
            const moved = await this.run(tx, `UPDATE job_tasks SET provider = $1, status = 'queued', handle = NULL, attempts = 0, next_at = $2, updated_at = $3,
                failovers = COALESCE(failovers, '[]'::jsonb) || $4::jsonb WHERE id = $5 AND provider = $6 AND status IN ('queued', 'submitted')`,
                to, now, iso(now), JSON.stringify([entry]), task.id, from);
            if (!moved) return false;
            await this.run(tx, "UPDATE jobs SET provider = $1, updated_at = $2 WHERE id = $3", to, iso(now), task.jobId);
            return true;
        });
    }

    async failTask(task: TaskRow, code: ApiErrorCode, detail: string): Promise<void> {
        await this.run(this.db, "UPDATE job_tasks SET status = 'failed', error_code = $1, error_detail = $2, updated_at = $3 WHERE id = $4 AND status IN ('queued', 'submitted')",
            code, detail.slice(0, 500), iso(this.now()), task.id);
    }

    /**
     * Ends a job once every task has finished: charges for the outputs that succeeded, releases the rest
     * of the hold and sets the final status. Returns the job if this call finished it.
     */
    async finishIfDone(jobId: string): Promise<JobRow | undefined> {
        return this.db.transaction(async (tx) => {
            // Locked, so of two runners finishing the job's last tasks at once, one settles it.
            const job = await this.one(tx, "SELECT * FROM jobs WHERE id = $1 AND status IN ('queued', 'running') FOR UPDATE", jobId);
            if (!job) return undefined;
            return this.settle(tx, job);
        });
    }

    /**
     * Stops a job for its owner: outputs that already succeeded are kept and charged, the rest are
     * dropped (a late provider result is discarded) and their part of the hold is returned (unless the
     * user exceeded their daily video cancel cap on already-submitted video tasks). Returns the finished
     * job and any previously submitted tasks so the caller can issue best-effort remote cancellation.
     */
    async cancelJobWithTasks(jobId: string, userId: string, { maxVideoCancelsPerDay }: { maxVideoCancelsPerDay?: number } = {}): Promise<{ job: JobRow; canceledTasks: TaskRow[] } | undefined> {
        return this.db.transaction(async (tx) => {
            const job = await this.one(tx, "SELECT * FROM jobs WHERE id = $1 AND user_id = $2 FOR UPDATE", jobId, userId);
            if (!job) return undefined;
            if (job.status !== "queued" && job.status !== "running") return { job: toJob(job), canceledTasks: [] };
            const submittedTasks = (await this.all(tx, "SELECT * FROM job_tasks WHERE job_id = $1 AND status = 'submitted' ORDER BY idx", jobId)).map(toTask);
            let forfeitCredits = 0;
            if (job.kind === "video" && submittedTasks.length > 0 && maxVideoCancelsPerDay !== undefined) {
                const since = iso(this.now() - 24 * 60 * 60 * 1000);
                const canceledToday = Number((await this.one(tx, "SELECT COUNT(*) AS n FROM jobs WHERE user_id = $1 AND kind = 'video' AND status = 'canceled' AND finished_at >= $2", userId, since))!.n);
                if (canceledToday >= maxVideoCancelsPerDay) {
                    forfeitCredits = submittedTasks.reduce((sum, task) => sum + task.unitCredits, 0);
                }
            }
            await this.run(tx, "UPDATE job_tasks SET status = 'canceled', updated_at = $1 WHERE job_id = $2 AND status IN ('queued', 'submitted')", iso(this.now()), jobId);
            const settled = await this.settle(tx, job, "canceled", forfeitCredits);
            return settled ? { job: settled, canceledTasks: submittedTasks } : undefined;
        });
    }

    /** Charges for the outputs that succeeded (plus any forfeited cancel credits), releases the hold and records the final status. The job row must be locked. */
    private async settle(tx: Sql, job: Row, outcome?: "canceled", forfeitCredits = 0): Promise<JobRow | undefined> {
        const jobId = String(job.id), userId = String(job.user_id);
        const tasks = (await this.all(tx, "SELECT * FROM job_tasks WHERE job_id = $1 ORDER BY idx", jobId)).map(toTask);
        if (tasks.some((task) => task.status === "queued" || task.status === "submitted")) return undefined;
        const succeeded = tasks.filter((task) => task.status === "succeeded");
        const charged = succeeded.reduce((sum, task) => sum + task.unitCredits, 0) + forfeitCredits;
        const status: GenerationStatus = outcome ?? (succeeded.length ? "succeeded" : "failed");
        const errorCode = outcome || succeeded.length ? null : tasks.find((task) => task.errorCode)?.errorCode ?? "PROVIDER_FAILED";
        const now = iso(this.now());
        if (charged > 0) {
            await this.addEntry(tx, userId, -charged, "generation", jobId, undefined, opt(job.api_key_id), opt(job.production_id));
        }
        const finished = await this.one(tx, "UPDATE jobs SET status = $1, hold_active = false, charged_credits = $2, error_code = $3, updated_at = $4, finished_at = $4 WHERE id = $5 RETURNING *",
            status, charged, errorCode, now, jobId);
        return toJob(finished!);
    }

    // ── Renders made by the user's web app (device-jobs.ts) ──────────────────

    /** Notes that a tab which renders for the user's agents is connected, and forgets tabs long gone. */
    async touchRenderDevice(userId: string, id: string, maxResolution: RenderResolution, keepMs: number): Promise<void> {
        const now = this.now();
        await this.run(this.db, `INSERT INTO render_devices (user_id, id, max_resolution, seen_at) VALUES ($1, $2, $3, $4)
            ON CONFLICT (user_id, id) DO UPDATE SET max_resolution = excluded.max_resolution, seen_at = excluded.seen_at`, userId, id, maxResolution, iso(now));
        await this.run(this.db, "DELETE FROM render_devices WHERE user_id = $1 AND seen_at < $2", userId, iso(now - keepMs));
    }

    /** Whether a tab that can render at one of `resolutions` was connected at or after `since` (ms). */
    async hasRenderDevice(userId: string, resolutions: RenderResolution[], since: number): Promise<boolean> {
        return Boolean(await this.one(this.db, "SELECT 1 FROM render_devices WHERE user_id = $1 AND max_resolution = ANY($2::text[]) AND seen_at >= $3 LIMIT 1",
            userId, resolutions, iso(since)));
    }

    /** Renders waiting for one of the user's tabs, oldest first. */
    async waitingDeviceJobs(userId: string): Promise<JobRow[]> {
        return (await this.all(this.db, "SELECT * FROM jobs WHERE user_id = $1 AND provider = $2 AND status = 'queued' ORDER BY created_at, seq", userId, BROWSER_RENDER_PROVIDER)).map(toJob);
    }

    /** Whether one of the user's tabs is making another agent's render right now. */
    async deviceJobRunning(userId: string): Promise<boolean> {
        return Boolean(await this.one(this.db, "SELECT 1 FROM jobs WHERE user_id = $1 AND provider = $2 AND status = 'running' LIMIT 1", userId, BROWSER_RENDER_PROVIDER));
    }

    /** The unfinished device render and its task, both locked (the job first, as everywhere). */
    private async lockDeviceJob(tx: Sql, jobId: string, userId?: string): Promise<{ job: Row; task: TaskRow } | undefined> {
        const job = await this.one(tx, "SELECT * FROM jobs WHERE id = $1 AND provider = $2 AND ($3::text IS NULL OR user_id = $3) FOR UPDATE", jobId, BROWSER_RENDER_PROVIDER, userId ?? null);
        const task = job && await this.one(tx, "SELECT * FROM job_tasks WHERE job_id = $1 ORDER BY idx LIMIT 1 FOR UPDATE", jobId);
        return job && task ? { job, task: toTask(task) } : undefined;
    }

    /**
     * Gives a waiting render to a tab until `leaseUntil`. One tab wins; the winner may ask again (its answer was lost).
     * The job's deadline moves to at least `deadlineAt`, so a render claimed late still has time.
     */
    async claimDeviceTask(jobId: string, userId: string, deviceId: string, { leaseUntil, deadlineAt }: { leaseUntil: number; deadlineAt: number }): Promise<JobRow | undefined> {
        return this.db.transaction(async (tx) => {
            const found = await this.lockDeviceJob(tx, jobId, userId);
            if (!found) return undefined;
            const mine = found.task.status === "submitted" && found.task.handle?.device === deviceId;
            if (found.task.status !== "queued" && !mine) return undefined;
            const now = iso(this.now());
            await this.run(tx, "UPDATE job_tasks SET status = 'submitted', handle = $1, next_at = $2, updated_at = $3 WHERE id = $4",
                JSON.stringify({ device: deviceId, leaseUntil: String(leaseUntil) }), leaseUntil, now, found.task.id);
            const job = await this.one(tx, "UPDATE jobs SET status = 'running', deadline_at = GREATEST(deadline_at, $1), updated_at = $2 WHERE id = $3 RETURNING *", deadlineAt, now, jobId);
            return toJob(job!);
        });
    }

    /** Extends the tab's claim. False once the render is no longer its own: canceled, finished, expired or given to another. */
    async renewDeviceTask(jobId: string, userId: string, deviceId: string, leaseUntil: number): Promise<boolean> {
        return (await this.run(this.db, `UPDATE job_tasks t SET handle = $1, next_at = $2, updated_at = $3 FROM jobs j
            WHERE t.job_id = $4 AND j.id = t.job_id AND j.user_id = $5 AND j.provider = $6 AND t.status = 'submitted' AND t.handle->>'device' = $7`,
        JSON.stringify({ device: deviceId, leaseUntil: String(leaseUntil) }), leaseUntil, iso(this.now()), jobId, userId, BROWSER_RENDER_PROVIDER, deviceId)) > 0;
    }

    /** Ends the tab's render as done and charges it; the video stays with the tab, so there is no asset. Reporting it twice charges once. */
    async completeDeviceTask(jobId: string, userId: string, deviceId: string): Promise<JobRow | undefined> {
        return this.db.transaction(async (tx) => {
            const found = await this.lockDeviceJob(tx, jobId, userId);
            if (!found || found.task.handle?.device !== deviceId) return undefined;
            if (found.task.status === "succeeded") return toJob(found.job);
            if (found.task.status !== "submitted") return undefined;
            await this.run(tx, "UPDATE job_tasks SET status = 'succeeded', updated_at = $1 WHERE id = $2", iso(this.now()), found.task.id);
            return this.settle(tx, found.job);
        });
    }

    /**
     * Takes a render back from the tabs, if it still is as the caller saw it: `unclaimed`, with a claim that ran out by
     * `expiredBy`, or claimed by `device`. `to: "server"` hands it to FFmpeg with a new deadline; `to: "device"` lets it wait
     * again and counts the attempt.
     */
    async requeueDeviceTask(jobId: string, when: { unclaimed: true } | { expiredBy: number } | { device: string; userId: string }, to: { place: "device" } | { place: "server"; deadlineAt: number }): Promise<JobRow | undefined> {
        return this.db.transaction(async (tx) => {
            const found = await this.lockDeviceJob(tx, jobId, "userId" in when ? when.userId : undefined);
            if (!found) return undefined;
            const { task } = found;
            const matches = "unclaimed" in when ? task.status === "queued"
                : task.status === "submitted" && ("device" in when ? task.handle?.device === when.device : Number(task.handle?.leaseUntil ?? 0) <= when.expiredBy);
            if (!matches) return undefined;
            const now = this.now();
            const server = to.place === "server";
            // On the server it costs what the job held: the server's price (JobService.createRender).
            await this.run(tx, "UPDATE job_tasks SET status = 'queued', provider = $1, handle = NULL, attempts = $2, next_at = $3, updated_at = $4, unit_credits = $5 WHERE id = $6",
                server ? RENDER_MODEL_ID : BROWSER_RENDER_PROVIDER, server ? 0 : task.attempts + 1, now, iso(now),
                server ? Number(found.job.held_credits) : task.unitCredits, task.id);
            const job = await this.one(tx, "UPDATE jobs SET status = 'queued', provider = $1, deadline_at = $2, updated_at = $3 WHERE id = $4 RETURNING *",
                server ? RENDER_MODEL_ID : BROWSER_RENDER_PROVIDER, server ? to.deadlineAt : Number(found.job.deadline_at), iso(now), jobId);
            return toJob(job!);
        });
    }

    /** Looks at a waiting render again at `nextAt`, unless a tab claimed it meanwhile (its claim sets the time then). */
    async waitForDevice(taskId: string, nextAt: number): Promise<void> {
        await this.run(this.db, "UPDATE job_tasks SET next_at = $1 WHERE id = $2 AND status = 'queued'", nextAt, taskId);
    }

    /** Unfinished jobs whose deadline has passed. */
    async overdueJobs(now: number): Promise<JobRow[]> {
        return (await this.all(this.db, "SELECT * FROM jobs WHERE status IN ('queued', 'running') AND deadline_at <= $1", now)).map(toJob);
    }

    /** Fails every unfinished task of a job (deadline passed), then finishes it. A render no web app made has no provider to blame. */
    async expireJob(jobId: string): Promise<JobRow | undefined> {
        await this.run(this.db, `UPDATE job_tasks SET status = 'failed', error_code = CASE WHEN provider = $3 THEN 'RENDER_FAILED' ELSE 'PROVIDER_FAILED' END,
            error_detail = 'deadline passed', updated_at = $1 WHERE job_id = $2 AND status IN ('queued', 'submitted')`,
        iso(this.now()), jobId, BROWSER_RENDER_PROVIDER);
        return this.finishIfDone(jobId);
    }

    // ── API keys ─────────────────────────────────────────────────────────────

    /** Saves a new key, or refuses when the user already has `max` keys. The secret's hash is made by the caller. */
    async createApiKey({ userId, name, creditLimit, expiresAt, secretHash, hint, max }: { userId: string; name: string; creditLimit: number | null; expiresAt?: number; secretHash: string; hint: string; max: number }): Promise<ApiKeyRow | undefined> {
        return this.db.transaction(async (tx) => {
            await this.lockUser(tx, userId);
            const count = Number((await this.one(tx, "SELECT COUNT(*) AS n FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL AND oauth_client_id IS NULL", userId))!.n);
            if (count >= max) return undefined;
            const row = await this.one(tx, `INSERT INTO api_keys (id, user_id, name, secret_hash, hint, credit_limit, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
                `key_${randomUUID()}`, userId, name, secretHash, hint, creditLimit, iso(this.now()), expiresAt === undefined ? null : iso(expiresAt));
            return toApiKey(row!);
        });
    }

    /** A user's keys that aren't revoked, oldest first, with what each has spent. */
    async listApiKeys(userId: string): Promise<ApiKeyUsageRow[]> {
        const rows = await this.all(this.db, "SELECT * FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at, id", userId);
        return Promise.all(rows.map(async (row) => ({ ...toApiKey(row), creditsUsed: await this.keyUsage(this.db, String(row.id)) })));
    }

    async apiKeyUsage(id: string, userId: string): Promise<ApiKeyUsageRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM api_keys WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL", id, userId);
        return row ? { ...toApiKey(row), creditsUsed: await this.keyUsage(this.db, id) } : undefined;
    }

    /** `expiresAt`: ms, null for never, undefined to keep it. Only personal keys expire: an app's row keeps none. */
    async updateApiKey(id: string, userId: string, patch: { name?: string; creditLimit?: number | null; expiresAt?: number | null }): Promise<ApiKeyUsageRow | undefined> {
        const row = await this.one(this.db, `UPDATE api_keys SET name = COALESCE($1, name), credit_limit = CASE WHEN $2::boolean THEN $3::integer ELSE credit_limit END,
                expires_at = CASE WHEN $6::boolean AND oauth_client_id IS NULL THEN $7::timestamptz ELSE expires_at END
            WHERE id = $4 AND user_id = $5 AND revoked_at IS NULL RETURNING *`,
        patch.name ?? null, patch.creditLimit !== undefined, patch.creditLimit ?? null, id, userId,
        patch.expiresAt !== undefined, patch.expiresAt === undefined || patch.expiresAt === null ? null : iso(patch.expiresAt));
        return row ? { ...toApiKey(row), creditsUsed: await this.keyUsage(this.db, id) } : undefined;
    }

    /** Revokes a key at once. Its row stays, so its past charges keep their attribution. */
    async revokeApiKey(id: string, userId: string): Promise<boolean> {
        return (await this.run(this.db, "UPDATE api_keys SET revoked_at = $1 WHERE id = $2 AND user_id = $3 AND revoked_at IS NULL", iso(this.now()), id, userId)) > 0;
    }

    /**
     * The key with this secret hash that isn't revoked, and its owner. Notes the use, at most once a minute per key, unless
     * the key has expired (the caller refuses it).
     */
    async authenticateApiKey(secretHash: string): Promise<{ user: UserRow; key: ApiKeyRow } | undefined> {
        const row = await this.one(this.db, `SELECT k.*, u.id AS u_id, u.external_id AS u_external_id, u.email AS u_email, u.display_name AS u_display_name,
                u.locale AS u_locale, u.created_at AS u_created_at, u.role AS u_role, u.suspended_at AS u_suspended_at
            FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.secret_hash = $1 AND k.revoked_at IS NULL`, secretHash);
        if (!row) return undefined;
        const key = toApiKey(row);
        const now = this.now();
        const expired = key.expiresAt !== undefined && Date.parse(key.expiresAt) <= now;
        if (!expired && (!key.lastUsedAt || Date.parse(key.lastUsedAt) < now - KEY_TOUCH_MS)) {
            await this.run(this.db, "UPDATE api_keys SET last_used_at = $1 WHERE id = $2", iso(now), key.id);
            key.lastUsedAt = iso(now);
        }
        const user = toUser({ id: row.u_id, external_id: row.u_external_id, email: row.u_email, display_name: row.u_display_name, locale: row.u_locale, created_at: row.u_created_at, role: row.u_role, suspended_at: row.u_suspended_at });
        return { user, key };
    }

    // ── Apps connected through OAuth ─────────────────────────────────────────

    /**
     * The row a request from an OAuth client is charged to, made on its first use. Undefined when the user
     * disconnected that client after this grant was made (authorizedAt, ms): its tokens stop working even
     * if the client still holds a refresh token. A later grant (the user connects it again) gets a new row.
     */
    async oauthApp({ userId, clientId, authorizedAt }: { userId: string; clientId: string; authorizedAt: number }): Promise<ApiKeyRow | undefined> {
        for (let attempt = 0; attempt < 2; attempt++) {
            const rows = await this.all(this.db, `SELECT * FROM api_keys WHERE user_id = $1 AND oauth_client_id = $2 AND (revoked_at IS NULL OR revoked_at > $3)`,
                userId, clientId, iso(authorizedAt));
            if (rows.some((row) => row.revoked_at !== null && row.revoked_at !== undefined)) return undefined;
            const live = rows[0];
            if (live) {
                const app = toApiKey(live);
                const now = this.now();
                if (!app.lastUsedAt || Date.parse(app.lastUsedAt) < now - KEY_TOUCH_MS) {
                    await this.run(this.db, "UPDATE api_keys SET last_used_at = $1 WHERE id = $2", iso(now), app.id);
                    app.lastUsedAt = iso(now);
                }
                return app;
            }
            // Two first requests at once: one insert wins, the other reads the winner's row on the next pass.
            const created = await this.one(this.db, `INSERT INTO api_keys (id, user_id, name, hint, oauth_client_id, created_at, last_used_at) VALUES ($1, $2, '', '', $3, $4, $4)
                ON CONFLICT (user_id, oauth_client_id) WHERE oauth_client_id IS NOT NULL AND revoked_at IS NULL DO NOTHING RETURNING *`,
            `key_${randomUUID()}`, userId, clientId, iso(this.now()));
            if (created) return toApiKey(created);
        }
        throw new Error("could not record the OAuth app");
    }

    /**
     * Names an app and sets its cap, from the consent screen just before the user approves it (so the cap
     * applies from the first request). Makes the app's row if it has none yet. creditLimit undefined: keep.
     */
    async connectOAuthApp({ userId, clientId, name, creditLimit }: { userId: string; clientId: string; name: string; creditLimit?: number | null }): Promise<ApiKeyUsageRow> {
        const row = await this.one(this.db, `INSERT INTO api_keys (id, user_id, name, hint, oauth_client_id, credit_limit, created_at) VALUES ($1, $2, $3, '', $4, $5, $6)
            ON CONFLICT (user_id, oauth_client_id) WHERE oauth_client_id IS NOT NULL AND revoked_at IS NULL
            DO UPDATE SET name = CASE WHEN EXCLUDED.name = '' THEN api_keys.name ELSE EXCLUDED.name END,
                credit_limit = CASE WHEN $7::boolean THEN EXCLUDED.credit_limit ELSE api_keys.credit_limit END
            RETURNING *`,
        `key_${randomUUID()}`, userId, name, clientId, creditLimit ?? null, iso(this.now()), creditLimit !== undefined);
        return { ...toApiKey(row!), creditsUsed: await this.keyUsage(this.db, String(row!.id)) };
    }

    // ── Referrals ────────────────────────────────────────────────────────────

    /** The user's own invite code, made on first use. */
    async referralCode(userId: string): Promise<string> {
        for (;;) {
            const existing = await this.one(this.db, "SELECT code FROM referral_codes WHERE user_id = $1", userId);
            if (existing) return String(existing.code);
            // 31^8 codes: a clash with another user's code is rare, but try again rather than fail. If this
            // user got a code meanwhile (two first requests at once), the loop returns that one.
            const code = Array.from({ length: REFERRAL_CODE_LENGTH }, () => REFERRAL_CODE_ALPHABET[randomInt(REFERRAL_CODE_ALPHABET.length)]).join("");
            const inserted = await this.one(this.db, "INSERT INTO referral_codes (user_id, code, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING code", userId, code, iso(this.now()));
            if (inserted) return code;
        }
    }

    async referralStats(userId: string): Promise<ReferralStats> {
        const code = await this.referralCode(userId);
        const counts = (await this.one(this.db, `SELECT COUNT(*) AS invited, COUNT(*) FILTER (WHERE status = 'rewarded') AS rewarded, COALESCE(SUM(reward_credits), 0) AS earned
            FROM referrals WHERE referrer_id = $1`, userId))!;
        const redeemed = await this.one(this.db, "SELECT code FROM referrals WHERE invitee_id = $1", userId);
        return { code, invited: Number(counts.invited), rewarded: Number(counts.rewarded), creditsEarned: Number(counts.earned), redeemedCode: opt(redeemed?.code) };
    }

    /**
     * Links a new account to the inviter whose code it entered and grants it the invite bonus. An account
     * can redeem once, only an older account's code (so two new accounts can't invite each other), and
     * only if it was created after `createdAfter`.
     */
    async redeemReferral({ inviteeId, code, bonusCredits, createdAfter }: { inviteeId: string; code: string; bonusCredits: number; createdAfter: number }): Promise<RedeemResult> {
        return this.db.transaction(async (tx): Promise<RedeemResult> => {
            await this.lockUser(tx, inviteeId);
            if (await this.one(tx, "SELECT 1 FROM referrals WHERE invitee_id = $1", inviteeId)) return { ok: false, reason: "already_redeemed" };
            const invitee = (await this.one(tx, "SELECT created_at FROM users WHERE id = $1", inviteeId))!;
            const inviteeCreated = Date.parse(time(invitee.created_at));
            if (inviteeCreated <= createdAfter) return { ok: false, reason: "too_late" };
            const owner = await this.one(tx, "SELECT c.user_id, u.created_at FROM referral_codes c JOIN users u ON u.id = c.user_id WHERE c.code = $1", code);
            if (!owner) return { ok: false, reason: "unknown_code" };
            if (owner.user_id === inviteeId) return { ok: false, reason: "own_code" };
            if (Date.parse(time(owner.created_at)) > inviteeCreated) return { ok: false, reason: "newer_account" };
            await this.run(tx, "INSERT INTO referrals (invitee_id, referrer_id, code, status, created_at) VALUES ($1, $2, $3, 'pending', $4)",
                inviteeId, String(owner.user_id), code, iso(this.now()));
            if (bonusCredits > 0) await this.addEntry(tx, inviteeId, bonusCredits, "referral_bonus");
            return { ok: true };
        });
    }

    /**
     * After an account's generation is charged: if it was invited and its inviter hasn't been rewarded for
     * it yet, reward them (or mark it capped once they've had their share). Call inside a transaction.
     * Locks the referral, then the inviter (always an older account than the invitee, so locks taken this
     * way never wait on each other in a circle).
     */
    private async rewardReferrer(tx: Sql, inviteeId: string) {
        const referral = await this.one(tx, "SELECT referrer_id FROM referrals WHERE invitee_id = $1 AND status = 'pending' FOR UPDATE", inviteeId);
        if (!referral) return;
        const referrerId = String(referral.referrer_id);
        await this.lockUser(tx, referrerId);
        const { referrerCredits, maxRewardsPerReferrer } = this.rewards;
        const rewarded = Number((await this.one(tx, "SELECT COUNT(*) AS n FROM referrals WHERE referrer_id = $1 AND status = 'rewarded'", referrerId))!.n);
        const now = iso(this.now());
        if (rewarded >= maxRewardsPerReferrer) {
            await this.run(tx, "UPDATE referrals SET status = 'capped', rewarded_at = $1 WHERE invitee_id = $2", now, inviteeId);
            return;
        }
        await this.run(tx, "UPDATE referrals SET status = 'rewarded', reward_credits = $1, rewarded_at = $2 WHERE invitee_id = $3", referrerCredits, now, inviteeId);
        if (referrerCredits > 0) await this.addEntry(tx, referrerId, referrerCredits, "referral_reward");
    }

    // ── Assets ───────────────────────────────────────────────────────────────

    private async insertAsset(sql: Sql, asset: Omit<AssetRow, "createdAt">): Promise<Row> {
        // The file has its row now: it is no longer a write that might have failed halfway.
        await this.run(sql, "DELETE FROM blob_cleanup WHERE reason = 'write' AND storage_key = ANY($1::text[])", [asset.storageKey, ...(asset.thumbnailKey ? [asset.thumbnailKey] : [])]);
        return (await this.one(sql, `INSERT INTO assets (id, user_id, kind, content_type, storage_key, thumbnail_key, bytes, width, height, duration_sec, source, prompt, model_id, job_id, parent_asset_ids, api_key_id, expires_at, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING *`,
        asset.id, asset.userId, asset.kind, asset.contentType, asset.storageKey, asset.thumbnailKey ?? null, asset.bytes, asset.width ?? null, asset.height ?? null, asset.durationSec ?? null,
        asset.source, asset.prompt ?? null, asset.modelId ?? null, asset.jobId ?? null, JSON.stringify(asset.parentAssetIds), asset.apiKeyId ?? null, asset.expiresAt ?? null, iso(this.now())))!;
    }

    /** Files (or replaces) the user's report of one of their assets; undefined if they have no such asset. */
    async reportContent({ userId, assetId, reason, details }: { userId: string; assetId: string; reason: ReportReason; details: string }): Promise<ContentReportRow | undefined> {
        const asset = await this.one(this.db, "SELECT * FROM assets WHERE id = $1 AND user_id = $2", assetId, userId);
        if (!asset) return undefined;
        const row = await this.one(this.db,
            `INSERT INTO content_reports (id, user_id, asset_id, job_id, model_id, prompt, reason, details, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (user_id, asset_id) DO UPDATE SET reason = excluded.reason, details = excluded.details, status = 'open', resolved_by = NULL, resolved_at = NULL, resolution_note = NULL, created_at = excluded.created_at
             RETURNING *`,
            `rep_${randomUUID()}`, userId, assetId, asset.job_id ?? null, asset.model_id ?? null, asset.prompt ?? null, reason, details, iso(this.now()));
        return { id: String(row!.id), userId, assetId, reason: row!.reason as ReportReason, details: String(row!.details), createdAt: time(row!.created_at) };
    }

    async createAsset(asset: Omit<AssetRow, "createdAt">): Promise<AssetRow> {
        return toAsset(await this.insertAsset(this.db, asset));
    }

    /** The first file a job made (a render has one), if the user still has it. */
    async assetByJob(userId: string, jobId: string): Promise<AssetRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM assets WHERE user_id = $1 AND job_id = $2 ORDER BY created_at, id LIMIT 1", userId, jobId);
        return row ? toAsset(row) : undefined;
    }

    /**
     * Saves the video a phone uploaded from a render it made (`asset.jobId` is that render), once: with the user
     * locked, an upload that lost a race gets the file saved first ("existing"), and one past the quota gets "quota".
     * `storyTake`: the story it renders, which gets the file as a take while it is still the user's.
     */
    async saveRenderUpload(asset: Omit<AssetRow, "createdAt">, { quotaBytes, storyTake }: { quotaBytes: number; storyTake?: { storyId: string; target: "animatic" | "render" } }):
        Promise<{ ok: true; asset: AssetRow; existing: boolean } | { ok: false; reason: "quota" }> {
        return this.db.transaction(async (tx) => {
            await this.lockUser(tx, asset.userId);
            const existing = await this.one(tx, "SELECT * FROM assets WHERE user_id = $1 AND job_id = $2 ORDER BY created_at, id LIMIT 1", asset.userId, asset.jobId ?? null);
            if (existing) return { ok: true as const, asset: toAsset(existing), existing: true };
            const used = Number((await this.one(tx, "SELECT COALESCE(SUM(bytes), 0) AS total FROM assets WHERE user_id = $1", asset.userId))?.total ?? 0);
            if (used + asset.bytes > quotaBytes) return { ok: false as const, reason: "quota" as const };
            const row = await this.insertAsset(tx, asset);
            if (storyTake && asset.jobId && await this.one(tx, "SELECT 1 FROM stories WHERE id = $1 AND user_id = $2", storyTake.storyId, asset.userId)) {
                await this.run(tx, "INSERT INTO story_takes (id, story_id, target_kind, target_id, job_id, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
                    `tk_${randomUUID()}`, storyTake.storyId, storyTake.target, storyTake.storyId, asset.jobId, iso(this.now()));
            }
            return { ok: true as const, asset: toAsset(row), existing: false };
        });
    }

    /**
     * Deletes one of the user's files: its row, so it stops being listed or served. Returns its storage key for the
     * caller to remove the bytes. With `apiKeyId`, only a file that key made counts. "in_use" while a job that
     * hasn't finished uses it (a reference, a frame, a render's clip or music). Files made from it keep their
     * `parentAssetIds`: lineage that now names a deleted file, as it would after any other deletion.
     */
    async deleteAsset(userId: string, assetId: string, apiKeyId?: string): Promise<{ storageKey: string; thumbnailKey?: string } | "in_use" | undefined> {
        return this.db.transaction((tx) => this.deleteAssetIn(tx, userId, assetId, apiKeyId));
    }

    async deleteAssetIn(tx: Sql, userId: string, assetId: string, apiKeyId?: string) {
        await this.lockUser(tx, userId);
        const asset = await this.one(tx, `SELECT storage_key, thumbnail_key FROM assets WHERE id = $1 AND user_id = $2${apiKeyId ? " AND api_key_id = $3" : ""}`,
            ...(apiKeyId ? [assetId, userId, apiKeyId] : [assetId, userId]));
        if (!asset) return undefined;
        const busy = await this.one(tx, "SELECT 1 FROM jobs WHERE user_id = $1 AND status IN ('queued', 'running') AND parent_asset_ids @> $2::jsonb LIMIT 1",
            userId, JSON.stringify([assetId]));
        if (busy) return "in_use";
        await this.run(tx, "DELETE FROM assets WHERE id = $1", assetId);
        const files = { storageKey: String(asset.storage_key), thumbnailKey: opt<string>(asset.thumbnail_key) };
        await this.scheduleBlobDeletions(tx, [files.storageKey, files.thumbnailKey]);
        return files;
    }

    /**
     * Deletes up to `limit` temporary files (`keep: false`) whose time is up, skipping any a job that hasn't finished still
     * uses, and records their bytes for removal in the same transaction. Returns how many it deleted.
     */
    async deleteExpiredAssets(limit: number): Promise<number> {
        return this.db.transaction(async (tx) => {
            const rows = await this.all(tx, `SELECT id, storage_key, thumbnail_key FROM assets a WHERE expires_at <= $1
                AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.user_id = a.user_id AND j.status IN ('queued', 'running') AND j.parent_asset_ids @> jsonb_build_array(a.id))
                ORDER BY expires_at LIMIT $2 FOR UPDATE SKIP LOCKED`, iso(this.now()), limit);
            if (!rows.length) return 0;
            await this.run(tx, "DELETE FROM assets WHERE id = ANY($1::text[])", rows.map((row) => String(row.id)));
            await this.scheduleBlobDeletions(tx, rows.flatMap((row) => [String(row.storage_key), opt<string>(row.thumbnail_key)]));
            return rows.length;
        });
    }

    /** The user's assets among `ids` (others' assets are simply not returned). */
    /** The user's file made from `parentId` by `modelId` (a step the server runs itself, such as a video's last frame), if any. */
    /** The user's copy of one of Fantasmai's own sounds (add_music), so each is saved once per account. */
    async builtinAsset(userId: string, modelId: string): Promise<AssetRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM assets WHERE user_id = $1 AND model_id = $2 AND expires_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1", userId, modelId);
        return row ? toAsset(row) : undefined;
    }

    async derivedAsset(userId: string, parentId: string, modelId: string): Promise<AssetRow | undefined> {
        const row = await this.one(this.db, `SELECT * FROM assets WHERE user_id = $1 AND model_id = $2 AND job_id IS NULL AND parent_asset_ids = $3::jsonb
            ORDER BY created_at DESC, id DESC LIMIT 1`, userId, modelId, JSON.stringify([parentId]));
        return row ? toAsset(row) : undefined;
    }

    async assetsByIds(userId: string, ids: string[]): Promise<AssetRow[]> {
        if (!ids.length) return [];
        return (await this.all(this.db, "SELECT * FROM assets WHERE user_id = $1 AND id = ANY($2::text[])", userId, ids)).map(toAsset);
    }

    // ── Stories ──────────────────────────────────────────────────────────────

    async createStory(userId: string, fields: StoryFields): Promise<StoryRecord> {
        const at = iso(this.now());
        const row = await this.one(this.db, `INSERT INTO stories (id, user_id, project_id, title, idea, format, aspect, target_sec, content_locale, logline, step, style, cast_members, locations, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::jsonb, $14::jsonb, $15, $15) RETURNING *`,
        `st_${randomUUID()}`, userId, fields.projectId, fields.title, fields.idea, fields.format, fields.aspect, fields.targetSec, fields.contentLocale,
        fields.logline, fields.step, JSON.stringify(fields.style), JSON.stringify(withoutTakes(fields.cast)), JSON.stringify(withoutTakes(fields.locations)), at);
        return toStory(row!, [], []);
    }

    async getStory(userId: string, storyId: string): Promise<StoryRecord | undefined> {
        return this.readStory(this.db, storyId, userId);
    }

    private async readStory(sql: Sql, storyId: string, userId: string): Promise<StoryRecord | undefined> {
        const row = await this.one(sql, "SELECT * FROM stories WHERE id = $1 AND user_id = $2", storyId, userId);
        if (!row) return undefined;
        const scenes = await this.all(sql, "SELECT * FROM story_scenes WHERE story_id = $1 ORDER BY position, id", storyId);
        const shots = await this.all(sql, "SELECT * FROM story_shots WHERE story_id = $1 ORDER BY position, id", storyId);
        const refs = [...storyRefIds(row), ...shots.flatMap((shot) => [shot.keyframe_asset_id, shot.clip_asset_id].filter((id): id is string => typeof id === "string"))];
        const live = refs.length ? new Map((await this.all(sql, "SELECT id, duration_sec FROM assets WHERE user_id = $1 AND id = ANY($2::text[])", userId, refs)).map((asset) => [String(asset.id), opt<number>(asset.duration_sec)] as const)) : undefined;
        // on_device: a web app claimed it (device-jobs.ts). A phone's render has the same provider, but a take only once its file is uploaded.
        const takes = await this.all(sql, `SELECT t.id, t.target_kind, t.target_id, t.created_at, t.copied, j.kind, j.status, j.model_id, j.prompt, j.held_credits, j.charged_credits,
                j.request->>'voice' AS voice, j.request->>'firstFrameAssetId' AS first_frame, a.id AS asset_id, a.duration_sec AS asset_duration_sec,
                j.provider = $3 AND EXISTS (SELECT 1 FROM job_tasks k WHERE k.job_id = j.id AND k.handle->>'device' IS NOT NULL) AS on_device
            FROM story_takes t JOIN jobs j ON j.id = t.job_id AND j.user_id = $2
            LEFT JOIN LATERAL (SELECT a.id, a.duration_sec FROM assets a WHERE a.job_id = j.id AND a.user_id = $2 ORDER BY a.created_at, a.id LIMIT 1) a ON true
            WHERE t.story_id = $1 ORDER BY t.created_at DESC, t.id DESC`, storyId, userId, BROWSER_RENDER_PROVIDER);
        // Every take counts, not only the newest few each target lists; a running one counts once it is charged.
        const spent = takes.reduce((sum, take) => sum + (take.copied ? 0 : Number(take.charged_credits ?? 0)), 0);
        const batchRows = await this.all(sql, "SELECT * FROM story_batches WHERE story_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 6", storyId, userId);
        return toStory(row, scenes, shots, live, takesByTarget(takes), spent, batchRows.map((batch) => storyBatchToContract(toStoryBatchRow(batch))));
    }

    async createStoryBatch(input: { storyId: string; userId: string; kind: StoryBatchKind; modelId?: string; shotIds: string[]; notify: boolean; apiKeyId?: string }): Promise<StoryBatchRow> {
        const id = `sb_${randomUUID()}`;
        const at = iso(this.now());
        const row = await this.one(this.db, `INSERT INTO story_batches (id, story_id, user_id, kind, model_id, shot_ids, completed_shot_ids, failed_shot_ids, status, notify, created_at, updated_at, api_key_id)
            VALUES ($1, $2, $3, $4, $5, $6::jsonb, '[]'::jsonb, '[]'::jsonb, 'running', $7, $8, $8, $9) RETURNING *`,
        id, input.storyId, input.userId, input.kind, input.modelId ?? null, JSON.stringify(input.shotIds), input.notify, at, input.apiKeyId ?? null);
        return toStoryBatchRow(row!);
    }

    async getStoryBatch(userId: string, batchId: string): Promise<StoryBatchRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM story_batches WHERE id = $1 AND user_id = $2", batchId, userId);
        return row ? toStoryBatchRow(row) : undefined;
    }

    /** Every running batch, oldest first, read RUNNING_PAGE at a time. */
    async *runningStoryBatches(): AsyncGenerator<StoryBatchRow> {
        for await (const row of this.runningBatches("story_batches")) yield toStoryBatchRow(row);
    }

    private async *runningBatches(table: "story_batches" | "short_batches"): AsyncGenerator<Row> {
        let last: Row | undefined;
        do {
            const rows: Row[] = await this.all(this.db, `SELECT * FROM ${table} WHERE status = 'running' ${last ? "AND (created_at, id) > ($2, $3)" : ""} ORDER BY created_at, id LIMIT $1`,
                RUNNING_PAGE, ...(last ? [last.created_at, last.id] : []));
            yield* rows;
            last = rows.length === RUNNING_PAGE ? rows.at(-1) : undefined;
        } while (last);
    }

    async updateStoryBatch(id: string, patch: { completedShotIds: string[]; failedShotIds: string[]; status: StoryBatchStatus; errorCode?: ApiErrorCode }): Promise<StoryBatchRow | undefined> {
        const at = iso(this.now());
        const finishedAt = patch.status === "running" ? null : at;
        const row = await this.one(this.db, `UPDATE story_batches SET completed_shot_ids = $2::jsonb, failed_shot_ids = $3::jsonb, status = $4, error_code = $5, updated_at = $6, finished_at = COALESCE(finished_at, $7)
            WHERE id = $1 AND status = 'running' RETURNING *`,
        id, JSON.stringify(patch.completedShotIds), JSON.stringify(patch.failedShotIds), patch.status, patch.errorCode ?? null, at, finishedAt);
        return row ? toStoryBatchRow(row) : undefined;
    }

    async cancelStoryBatch(userId: string, storyId: string, batchId: string): Promise<StoryBatchRow | undefined> {
        const at = iso(this.now());
        const row = await this.one(this.db, `UPDATE story_batches SET status = 'canceled', updated_at = $4, finished_at = COALESCE(finished_at, $4)
            WHERE id = $1 AND story_id = $2 AND user_id = $3 AND status = 'running' RETURNING *`,
        batchId, storyId, userId, at);
        if (row) return toStoryBatchRow(row);
        const existing = await this.one(this.db, "SELECT * FROM story_batches WHERE id = $1 AND story_id = $2 AND user_id = $3", batchId, storyId, userId);
        return existing ? toStoryBatchRow(existing) : undefined;
    }

    /**
     * Saves a Short Story batch. With an idempotency key already used by this user, nothing is saved and the earlier
     * batch comes back (`existing`), so a submission retried after a lost answer starts nothing twice.
     */
    async createShortBatch(input: { userId: string; idempotencyKey?: string; title: string; clips: ShortBatchClipRow[]; credits: number; notify: boolean }): Promise<{ batch: ShortBatchRow; existing: boolean }> {
        const at = iso(this.now());
        const row = await this.one(this.db, `INSERT INTO short_batches (id, user_id, idempotency_key, title, clips, credits, status, notify, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'running', $7, $8, $8) ON CONFLICT DO NOTHING RETURNING *`,
        `shb_${randomUUID()}`, input.userId, input.idempotencyKey ?? null, input.title, JSON.stringify(input.clips), input.credits, input.notify, at);
        if (row) return { batch: toShortBatchRow(row), existing: false };
        const earlier = await this.one(this.db, "SELECT * FROM short_batches WHERE user_id = $1 AND idempotency_key = $2", input.userId, input.idempotencyKey ?? null);
        if (!earlier) throw new Error("short batch insert conflicted without an earlier batch");
        return { batch: toShortBatchRow(earlier), existing: true };
    }

    async shortBatch(userId: string, batchId: string): Promise<ShortBatchRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM short_batches WHERE id = $1 AND user_id = $2", batchId, userId);
        return row ? toShortBatchRow(row) : undefined;
    }

    async shortBatchByIdempotencyKey(userId: string, key: string): Promise<ShortBatchRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM short_batches WHERE user_id = $1 AND idempotency_key = $2", userId, key);
        return row ? toShortBatchRow(row) : undefined;
    }

    async *runningShortBatches(): AsyncGenerator<ShortBatchRow> {
        for await (const row of this.runningBatches("short_batches")) yield toShortBatchRow(row);
    }

    /** Saves a running batch's progress; a batch that was canceled or finished meanwhile is left as it is (undefined). */
    async updateShortBatch(id: string, patch: { clips: ShortBatchClipRow[]; status: ShortBatchStatus; errorCode?: ApiErrorCode }): Promise<ShortBatchRow | undefined> {
        const at = iso(this.now());
        const row = await this.one(this.db, `UPDATE short_batches SET clips = $2::jsonb, status = $3, error_code = $4, updated_at = $5,
                finished_at = CASE WHEN $3 = 'running' THEN NULL ELSE COALESCE(finished_at, $5) END
            WHERE id = $1 AND status = 'running' RETURNING *`,
        id, JSON.stringify(patch.clips), patch.status, patch.errorCode ?? null, at);
        return row ? toShortBatchRow(row) : undefined;
    }

    /** Stops a running batch: clips not started yet are canceled. Returns the batch as it is now (undefined: not this user's). */
    async cancelShortBatch(userId: string, batchId: string): Promise<{ batch: ShortBatchRow; canceled: boolean } | undefined> {
        return this.db.transaction(async (tx) => {
            const row = await this.one(tx, "SELECT * FROM short_batches WHERE id = $1 AND user_id = $2 FOR UPDATE", batchId, userId);
            if (!row) return undefined;
            const batch = toShortBatchRow(row);
            if (batch.status !== "running") return { batch, canceled: false };
            const at = iso(this.now());
            const clips = batch.clips.map((clip) => (clip.status === "waiting" ? { ...clip, status: "canceled" as const } : clip));
            const updated = await this.one(tx, `UPDATE short_batches SET clips = $2::jsonb, status = 'canceled', updated_at = $3, finished_at = COALESCE(finished_at, $3)
                WHERE id = $1 RETURNING *`, batchId, JSON.stringify(clips), at);
            return { batch: toShortBatchRow(updated!), canceled: true };
        });
    }

    /** The user's jobs among `ids` (others' and unknown ids are left out). */
    async jobsByIds(userId: string, ids: string[]): Promise<JobRow[]> {
        if (!ids.length) return [];
        return (await this.all(this.db, "SELECT * FROM jobs WHERE user_id = $1 AND id = ANY($2::text[])", userId, ids)).map(toJob);
    }

    /** Records a job as a take of part of the story (it doesn't change the story's version). */
    async addStoryTake({ storyId, target, targetId, jobId }: { storyId: string; target: TakeTarget; targetId: string; jobId: string }): Promise<string> {
        const id = `tk_${randomUUID()}`;
        await this.run(this.db, "INSERT INTO story_takes (id, story_id, target_kind, target_id, job_id, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
            id, storyId, target, targetId, jobId, iso(this.now()));
        return id;
    }

    /** Notes finished takes of one story for parts of another one too, which then shows the same files. Nothing is charged for them. */
    async copyStoryTakes(from: string, to: string, takes: { id: string; targetId: string }[]): Promise<void> {
        if (!takes.length) return;
        await this.run(this.db, `INSERT INTO story_takes (id, story_id, target_kind, target_id, job_id, created_at, copied)
            SELECT 'tk_' || gen_random_uuid(), $2, t.target_kind, given.target_id, t.job_id, t.created_at, true
            FROM unnest($3::text[], $4::text[]) AS given(id, target_id) JOIN story_takes t ON t.id = given.id AND t.story_id = $1`,
        from, to, takes.map(({ id }) => id), takes.map(({ targetId }) => targetId));
    }

    /** The user's stories, the most recently changed first, with their size. */
    async listStories(userId: string, limit: number, cursor?: { createdAt: string; id: string }, search = "", ids?: string[]): Promise<StorySummary[]> {
        const rows = await this.all(this.db, `SELECT s.id, s.title, s.idea, s.format, s.aspect, s.target_sec, s.step, s.updated_at,
                (SELECT count(*) FROM story_scenes c WHERE c.story_id = s.id) AS scene_count,
                (SELECT count(*) FROM story_shots h WHERE h.story_id = s.id) AS shot_count,
                (SELECT coalesce(sum(h.duration_sec), 0) FROM story_shots h WHERE h.story_id = s.id) AS duration_sec,
                COALESCE(
                    (SELECT h.keyframe_asset_id FROM story_shots h JOIN story_scenes c ON c.id = h.scene_id
                        JOIN assets a ON a.id = h.keyframe_asset_id AND a.user_id = s.user_id
                        WHERE h.story_id = s.id ORDER BY c.position, h.position LIMIT 1),
                    (SELECT a.id FROM story_takes st JOIN assets a ON a.job_id = st.job_id AND a.user_id = s.user_id
                        WHERE st.story_id = s.id AND (a.kind = 'image' OR a.thumbnail_key IS NOT NULL)
                        ORDER BY st.created_at DESC, a.id LIMIT 1)
                ) AS cover_asset_id
            FROM stories s WHERE s.user_id = $1
                AND ($3::timestamptz IS NULL OR (s.updated_at, s.id) < ($3::timestamptz, $4))
                AND ($5 = '' OR strpos(lower(s.title), lower($5)) > 0 OR strpos(lower(s.idea), lower($5)) > 0)
                AND ($6::text[] IS NULL OR s.id = ANY($6::text[]))
            ORDER BY s.updated_at DESC, s.id DESC LIMIT $2`, userId, limit, cursor?.createdAt ?? null, cursor?.id ?? null, search, ids ?? null);
        return rows.map((row) => ({
            id: String(row.id), title: String(row.title), idea: String(row.idea), format: row.format as StorySummary["format"],
            aspect: row.aspect as StorySummary["aspect"], targetSec: Number(row.target_sec), step: row.step as StorySummary["step"],
            sceneCount: Number(row.scene_count), shotCount: Number(row.shot_count), durationSec: Math.round(Number(row.duration_sec) * 100) / 100,
            ...(typeof row.cover_asset_id === "string" && row.cover_asset_id ? { coverAssetId: row.cover_asset_id } : {}),
            updatedAt: time(row.updated_at),
        }));
    }

    /**
     * Changes a story if it is still at `version`, bumping the version: its fields, its whole script, or one
     * scene's shots. Scene and shot ids must already be the story's own or new ones (the caller picks them).
     */
    async writeStory({ userId, storyId, version, fields = {}, scenes, sceneShots, shotPick }: StoryWrite): Promise<StoryWriteResult> {
        return this.db.transaction(async (tx): Promise<StoryWriteResult> => {
            const params: unknown[] = [storyId, userId, version, iso(this.now())];
            const sets = ["version = version + 1", "updated_at = $4"];
            for (const [field, column, jsonb] of STORY_COLUMNS) {
                if (fields[field] === undefined) continue;
                const value = field === "cast" || field === "locations" ? withoutTakes(fields[field]!) : fields[field];
                params.push(jsonb ? JSON.stringify(value) : value);
                sets.push(`${column} = $${params.length}${jsonb ? "::jsonb" : ""}`);
            }
            const updated = await this.one(tx, `UPDATE stories SET ${sets.join(", ")} WHERE id = $1 AND user_id = $2 AND version = $3 RETURNING id`, ...params);
            if (!updated) {
                const exists = await this.one(tx, "SELECT 1 FROM stories WHERE id = $1 AND user_id = $2", storyId, userId);
                return { ok: false, reason: exists ? "conflict" : "not_found" };
            }
            if (scenes) {
                for (const [position, scene] of scenes.entries()) {
                    const saved = await this.one(tx, `INSERT INTO story_scenes (id, story_id, position, title, summary, target_sec, location_id) VALUES ($1, $2, $3, $4, $5, $6, $7)
                        ON CONFLICT (id) DO UPDATE SET position = EXCLUDED.position, title = EXCLUDED.title, summary = EXCLUDED.summary, target_sec = EXCLUDED.target_sec,
                            location_id = EXCLUDED.location_id
                        WHERE story_scenes.story_id = EXCLUDED.story_id RETURNING id`,
                    scene.id, storyId, position, scene.title, scene.summary, scene.targetSec ?? null, scene.locationId ?? null);
                    // Callers only name this story's own ids (resolveScript); another story's scene is never taken over.
                    if (!saved) throw new Error(`story ${storyId}: scene ${scene.id} belongs to another story`);
                    await this.upsertShots(tx, storyId, scene.id, scene.shots);
                }
                // Shots have moved to their new scenes by now, so deleting the old scenes takes only the shots left out.
                await this.run(tx, "DELETE FROM story_shots WHERE story_id = $1 AND NOT (id = ANY($2::text[]))", storyId, scenes.flatMap((scene) => scene.shots.map((shot) => shot.id)));
                await this.run(tx, "DELETE FROM story_scenes WHERE story_id = $1 AND NOT (id = ANY($2::text[]))", storyId, scenes.map((scene) => scene.id));
            }
            if (sceneShots) {
                await this.upsertShots(tx, storyId, sceneShots.sceneId, sceneShots.shots);
                await this.run(tx, "DELETE FROM story_shots WHERE story_id = $1 AND scene_id = $2 AND NOT (id = ANY($3::text[]))", storyId, sceneShots.sceneId, sceneShots.shots.map((shot) => shot.id));
            }
            if (shotPick?.keyframeAssetId) {
                // A clip starts from its keyframe: another keyframe lets go of a picked clip (unless one is picked with it).
                await this.run(tx, "UPDATE story_shots SET keyframe_asset_id = $3, clip_asset_id = NULL WHERE story_id = $1 AND id = $2 AND keyframe_asset_id IS DISTINCT FROM $3",
                    storyId, shotPick.shotId, shotPick.keyframeAssetId);
            }
            if (shotPick?.clipAssetId) {
                await this.run(tx, "UPDATE story_shots SET clip_asset_id = $3 WHERE story_id = $1 AND id = $2", storyId, shotPick.shotId, shotPick.clipAssetId);
            }
            if (shotPick?.transition) {
                await this.run(tx, "UPDATE story_shots SET transition = $3 WHERE story_id = $1 AND id = $2", storyId, shotPick.shotId, shotPick.transition);
            }
            if (shotPick?.clipTrim !== undefined) {
                await this.run(tx, "UPDATE story_shots SET clip_trim = $3::jsonb WHERE story_id = $1 AND id = $2", storyId, shotPick.shotId,
                    shotPick.clipTrim ? JSON.stringify(shotPick.clipTrim) : null);
            }
            if (shotPick?.hidden !== undefined) {
                await this.run(tx, "UPDATE story_shots SET hidden = $3 WHERE story_id = $1 AND id = $2", storyId, shotPick.shotId, shotPick.hidden);
            }
            return { ok: true, story: (await this.readStory(tx, storyId, userId))! };
        });
    }

    private async upsertShots(tx: Sql, storyId: string, sceneId: string, shots: ShotWrite[]) {
        if (!(await this.one(tx, "SELECT 1 FROM story_scenes WHERE id = $1 AND story_id = $2", sceneId, storyId))) {
            throw new Error(`story ${storyId}: scene ${sceneId} belongs to another story`);
        }
        for (const [position, shot] of shots.entries()) {
            const saved = await this.one(tx, `INSERT INTO story_shots (id, story_id, scene_id, position, description, camera, duration_sec, character_ids, dialogue, voiceover, transition)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)
                ON CONFLICT (id) DO UPDATE SET scene_id = EXCLUDED.scene_id, position = EXCLUDED.position, description = EXCLUDED.description, camera = EXCLUDED.camera,
                    duration_sec = EXCLUDED.duration_sec, character_ids = EXCLUDED.character_ids, dialogue = EXCLUDED.dialogue, voiceover = EXCLUDED.voiceover,
                    transition = EXCLUDED.transition
                WHERE story_shots.story_id = EXCLUDED.story_id RETURNING id`,
            shot.id, storyId, sceneId, position, shot.description, shot.camera, shot.durationSec, JSON.stringify(shot.characterIds),
            shot.dialogue ?? null, shot.voiceover ?? null, shot.transition);
            if (!saved) throw new Error(`story ${storyId}: shot ${shot.id} belongs to another story`);
        }
    }

    /** Deletes a story with its scenes and shots; false if the user has no such story. */
    async deleteStory(userId: string, storyId: string): Promise<boolean> {
        return (await this.run(this.db, "DELETE FROM stories WHERE id = $1 AND user_id = $2", storyId, userId)) > 0;
    }

    // ── Push devices ─────────────────────────────────────────────────────────

    /** Saves a phone for the user (moving it from another account if it was signed in there); keeps their `max` newest. */
    async savePushDevice({ userId, token, platform, locale, max }: { userId: string; token: string; platform: string; locale: Locale; max: number }): Promise<void> {
        await this.db.transaction(async (tx) => {
            const now = iso(this.now());
            await this.run(tx, `INSERT INTO push_devices (token, user_id, platform, locale, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5)
                ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, locale = EXCLUDED.locale, updated_at = EXCLUDED.updated_at`,
            token, userId, platform, locale, now);
            await this.run(tx, `DELETE FROM push_devices WHERE user_id = $1 AND token NOT IN
                (SELECT token FROM push_devices WHERE user_id = $1 ORDER BY updated_at DESC, token LIMIT $2)`, userId, max);
        });
    }

    /** Removes one of the user's phones; false if they have no such token. */
    async removePushDevice(userId: string, token: string): Promise<boolean> {
        return (await this.run(this.db, "DELETE FROM push_devices WHERE token = $1 AND user_id = $2", token, userId)) > 0;
    }

    /** Forgets tokens Expo says no longer reach a phone (the app was removed, or notifications were turned off). */
    async forgetPushTokens(tokens: string[]): Promise<void> {
        if (tokens.length) await this.run(this.db, "DELETE FROM push_devices WHERE token = ANY($1::text[])", tokens);
    }

    async pushDevices(userId: string): Promise<{ token: string; locale: Locale }[]> {
        return (await this.all(this.db, "SELECT token, locale FROM push_devices WHERE user_id = $1 ORDER BY updated_at DESC", userId))
            .map((row) => ({ token: String(row.token), locale: row.locale as Locale }));
    }

    /** Notifications to a browser go to whoever signed in there last. The oldest browsers make room. */
    async saveWebPush({ userId, endpoint, p256dh, auth, locale, max }: { userId: string; endpoint: string; p256dh: string; auth: string; locale: Locale; max: number }): Promise<void> {
        await this.db.transaction(async (tx) => {
            await this.run(tx, `INSERT INTO web_push_browsers (endpoint, user_id, p256dh, auth, locale, updated_at) VALUES ($1, $2, $3, $4, $5, $6)
                ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, locale = EXCLUDED.locale, updated_at = EXCLUDED.updated_at`,
            endpoint, userId, p256dh, auth, locale, iso(this.now()));
            await this.run(tx, `DELETE FROM web_push_browsers WHERE user_id = $1 AND endpoint NOT IN
                (SELECT endpoint FROM web_push_browsers WHERE user_id = $1 ORDER BY updated_at DESC, endpoint LIMIT $2)`, userId, max);
        });
    }

    async removeWebPush(userId: string, endpoint: string): Promise<void> {
        await this.run(this.db, "DELETE FROM web_push_browsers WHERE endpoint = $1 AND user_id = $2", endpoint, userId);
    }

    async forgetWebPush(endpoints: string[]): Promise<void> {
        if (endpoints.length) await this.run(this.db, "DELETE FROM web_push_browsers WHERE endpoint = ANY($1::text[])", endpoints);
    }

    async webPushBrowsers(userId: string): Promise<{ endpoint: string; p256dh: string; auth: string; locale: Locale }[]> {
        return (await this.all(this.db, "SELECT endpoint, p256dh, auth, locale FROM web_push_browsers WHERE user_id = $1 ORDER BY updated_at DESC", userId))
            .map((row) => ({ endpoint: String(row.endpoint), p256dh: String(row.p256dh), auth: String(row.auth), locale: row.locale as Locale }));
    }

    async assetsForJobs(jobIds: string[]): Promise<AssetRow[]> {
        if (!jobIds.length) return [];
        return (await this.all(this.db, `SELECT *, ${FOR_AGENT} AS for_agent FROM assets WHERE job_id = ANY($1::text[]) ORDER BY created_at, id`, jobIds)).map(toAsset);
    }

    /** Newest first. The cursor is the last row's (createdAt, id). */
    async listAssets(userId: string, { kind, cursor, limit, search, hideIntermediates, agentMade }: { kind?: AssetKind; search?: string; hideIntermediates?: boolean; agentMade?: boolean; cursor?: { createdAt: string; id: string }; limit: number }): Promise<AssetRow[]> {
        const params: unknown[] = [userId];
        // Temporary files belong to a client that keeps them itself (the web app), not to the Library.
        const where = ["user_id = $1", "expires_at IS NULL"];
        // Every word has to be in it, in any order: people and agents remember a file's words, not its whole prompt.
        for (const word of search?.split(/\s+/).filter(Boolean).slice(0, 12) ?? []) {
            params.push(word);
            where.push(`strpos(lower(prompt), lower($${params.length})) > 0`);
        }
        if (hideIntermediates) {
            where.push("model_id IS DISTINCT FROM 'last-frame'");
            where.push("NOT EXISTS (SELECT 1 FROM story_takes t WHERE t.job_id = assets.job_id AND t.target_kind IN ('voice', 'character', 'location'))");
        }
        if (agentMade) where.push(`(api_key_id IS NOT NULL OR ${FOR_AGENT}) AND (source = 'generated' OR kind = 'video')`);
        if (kind) {
            params.push(kind);
            where.push(`kind = $${params.length}`);
        }
        if (cursor) {
            params.push(cursor.createdAt, cursor.id);
            where.push(`(created_at, id) < ($${params.length - 1}::timestamptz, $${params.length})`);
        }
        params.push(limit);
        return (await this.all(this.db, `SELECT *, ${FOR_AGENT} AS for_agent FROM assets WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`, ...params)).map(toAsset);
    }

    // ── Web sync ─────────────────────────────────────────────────────────────

    async syncObject(userId: string, path: string): Promise<SyncObjectRow | undefined> {
        const row = await this.one(this.db, "SELECT * FROM sync_objects WHERE user_id = $1 AND path = $2", userId, path);
        return row ? toSyncObject(row) : undefined;
    }

    async syncUsage(userId: string): Promise<number> {
        return Number((await this.one(this.db, "SELECT COALESCE(SUM(bytes), 0) AS used FROM sync_objects WHERE user_id = $1", userId))?.used ?? 0);
    }

    /**
     * Points a path at newly stored bytes, if its condition still holds and the user has room. Checked and
     * written in one transaction with the user locked, so of two writers expecting the same revision exactly
     * one wins, and two uploads at once can't both squeeze under the quota.
     */
    async writeSyncObject({ userId, path, storageKey, contentType, bytes, condition, quotaBytes }: SyncWrite): Promise<SyncWriteResult> {
        return this.db.transaction(async (tx): Promise<SyncWriteResult> => {
            await this.lockUser(tx, userId);
            const row = await this.one(tx, "SELECT * FROM sync_objects WHERE user_id = $1 AND path = $2", userId, path);
            const existing = row ? toSyncObject(row) : undefined;
            if (condition.ifNoneMatch && existing) return { ok: false, reason: "conflict" };
            if (condition.ifMatch !== undefined && existing?.revision !== condition.ifMatch) return { ok: false, reason: "conflict" };
            const used = Number((await this.one(tx, "SELECT COALESCE(SUM(bytes), 0) AS used FROM sync_objects WHERE user_id = $1", userId))?.used ?? 0);
            if (used - (existing?.bytes ?? 0) + bytes > quotaBytes) return { ok: false, reason: "quota" };
            const revision = randomUUID().replaceAll("-", "");
            await this.run(tx,
                `INSERT INTO sync_objects (user_id, path, revision, storage_key, content_type, bytes, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7)
                 ON CONFLICT (user_id, path) DO UPDATE SET revision = excluded.revision, storage_key = excluded.storage_key,
                 content_type = excluded.content_type, bytes = excluded.bytes, updated_at = excluded.updated_at`,
                userId, path, revision, storageKey, contentType, bytes, iso(this.now()),
            );
            await this.run(tx, "DELETE FROM blob_cleanup WHERE reason = 'write' AND storage_key = $1", storageKey);
            if (existing) await this.scheduleBlobDeletions(tx, [existing.storageKey]);
            return { ok: true, revision, created: !existing, replacedKey: existing?.storageKey };
        });
    }

    /**
     * Deletes the user's whole synced copy (the web app keeps its work in the browser now), recording the bytes for removal
     * in the same transaction. Returns their storage keys for the caller to remove right away.
     */
    async deleteSyncObjects(userId: string): Promise<string[]> {
        return this.db.transaction(async (tx) => {
            await this.lockUser(tx, userId);
            const keys = (await this.all(tx, "DELETE FROM sync_objects WHERE user_id = $1 RETURNING storage_key", userId)).map((row) => String(row.storage_key));
            await this.scheduleBlobDeletions(tx, keys);
            return keys;
        });
    }

    // ── Stored file cleanup (cleanup.ts) ─────────────────────────────────────

    /** Notes a file about to be written; unless a row names it by `dueAt`, the sweeper removes it. */
    async noteBlobWrite(storageKey: string, dueAt: number): Promise<void> {
        await this.run(this.db, `INSERT INTO blob_cleanup (storage_key, reason, due_at, created_at) VALUES ($1, 'write', $2, $3)
            ON CONFLICT (storage_key) DO NOTHING`, storageKey, iso(dueAt), iso(this.now()));
    }

    /** Records the files of rows this transaction deletes, so their removal survives a crash or a storage error. */
    async scheduleBlobDeletions(sql: Sql, keys: (string | undefined)[]): Promise<void> {
        const list = [...new Set(keys.filter((key): key is string => Boolean(key)))];
        if (!list.length) return;
        const at = this.now();
        await this.run(sql, `INSERT INTO blob_cleanup (storage_key, reason, due_at, created_at)
            SELECT key, 'delete', $2, $3 FROM unnest($1::text[]) AS key
            ON CONFLICT (storage_key) DO UPDATE SET reason = 'delete', due_at = LEAST(blob_cleanup.due_at, excluded.due_at)`,
        list, iso(at + this.blobDeleteDelayMs), iso(at));
    }

    async blobCleanupRows(keys: string[]): Promise<Map<string, { attempts: number }>> {
        if (!keys.length) return new Map();
        const rows = await this.all(this.db, "SELECT storage_key, attempts FROM blob_cleanup WHERE storage_key = ANY($1::text[])", keys);
        return new Map(rows.map((row) => [String(row.storage_key), { attempts: Number(row.attempts) }]));
    }

    /** Takes up to `limit` due keys, pushing them `leaseMs` ahead so other servers leave them alone meanwhile. */
    async claimBlobCleanups(now: number, limit: number, leaseMs: number): Promise<{ storageKey: string; reason: string; attempts: number }[]> {
        return this.db.transaction(async (tx) => {
            const rows = await this.all(tx, `SELECT storage_key, reason, attempts FROM blob_cleanup WHERE due_at <= $1 ORDER BY due_at
                LIMIT $2 FOR UPDATE SKIP LOCKED`, iso(now), limit);
            if (!rows.length) return [];
            const keys = rows.map((row) => String(row.storage_key));
            await this.run(tx, "UPDATE blob_cleanup SET due_at = $2 WHERE storage_key = ANY($1::text[])", keys, iso(now + leaseMs));
            return rows.map((row) => ({ storageKey: String(row.storage_key), reason: String(row.reason), attempts: Number(row.attempts) }));
        });
    }

    /** The keys among `keys` that an asset (file or preview) or a synced file names. */
    async referencedBlobKeys(keys: string[]): Promise<Set<string>> {
        if (!keys.length) return new Set();
        const rows = await this.all(this.db, `SELECT storage_key AS key FROM assets WHERE storage_key = ANY($1::text[])
            UNION SELECT thumbnail_key FROM assets WHERE thumbnail_key = ANY($1::text[])
            UNION SELECT storage_key FROM sync_objects WHERE storage_key = ANY($1::text[])`, keys);
        return new Set(rows.map((row) => String(row.key)));
    }

    async finishBlobCleanups(keys: string[]): Promise<void> {
        if (keys.length) await this.run(this.db, "DELETE FROM blob_cleanup WHERE storage_key = ANY($1::text[])", keys);
    }

    async retryBlobCleanup(storageKey: string, attempts: number, dueAt: number, error: string): Promise<void> {
        await this.run(this.db, "UPDATE blob_cleanup SET attempts = $2, due_at = $3, last_error = $4 WHERE storage_key = $1", storageKey, attempts, iso(dueAt), error);
    }

    /** What the System page shows: files waiting to be removed, those failing repeatedly, and the oldest. */
    async blobCleanupBacklog(now: number): Promise<{ pending: number; failing: number; oldestAt?: string }> {
        const row = (await this.one(this.db, `SELECT COUNT(*) FILTER (WHERE reason = 'delete' OR due_at <= $1) AS pending,
            COUNT(*) FILTER (WHERE attempts >= 3) AS failing,
            MIN(created_at) FILTER (WHERE reason = 'delete' OR due_at <= $1) AS oldest FROM blob_cleanup`, iso(now)))!;
        return { pending: Number(row.pending), failing: Number(row.failing), ...(row.oldest ? { oldestAt: time(row.oldest) } : {}) };
    }
}
