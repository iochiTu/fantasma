import {
    IDEMPOTENCY_HEADER,
    apiErrorSchema,
    assetListSchema,
    assetResponseSchema,
    browserRenderSettleResponseSchema,
    clippingListSchema,
    clippingProjectResponseSchema,
    browserRenderStartResponseSchema,
    contentReportResponseSchema,
    creditsResponseSchema,
    deleteAccountResponseSchema,
    feedResponseSchema,
    generationJobListSchema,
    generationJobResponseSchema,
    meResponseSchema,
    storageStatusSchema,
    modelListSchema,
    purchaseResponseSchema,
    purchasesResponseSchema,
    redeemReferralResponseSchema,
    referralResponseSchema,
    shortDraftResponseSchema,
    storeBillingResponseSchema,
    shortBatchResponseSchema,
    storyBatchResponseSchema,
    storyDraftResponseSchema,
    storyListResponseSchema,
    storyResponseSchema,
    storySheetResponseSchema,
    storyTakeResponseSchema,
    type ApiErrorCode,
    type AssetKind,
    type BrowserRenderStartRequestInput,
    type ClippingEdits,
    type ContentReportRequestInput,
    type GenerationRequest,
    type PushDevice,
    type RenderRequestInput,
    type ShortDraftRequest,
    type ShortBatchCancelInput,
    type ShortBatchRequestInput,
    type StoryBatchRequestInput,
    type StoryCreateRequestInput,
    type StoryScriptRequestInput,
    type StorySheetRequestInput,
    type ShotUpdateRequestInput,
    type StoryAnimaticRequestInput, type StoryClipRequestInput, type StoryRenderRequestInput,
    type StoryKeyframeRequestInput,
    type StoryUpdateRequestInput,
} from "@fantasmai/contracts";
import { accessToken } from "./auth";
import { devMachineHost } from "./devMachine";
import { i18n } from "./i18n";

const API_PORT = 8787;

/** For routes that answer 204 No Content. */
const noContent = { parse: (): void => undefined };

/**
 * Where the API runs. EXPO_PUBLIC_API_URL wins; otherwise port 8787 on the machine serving the app. Release
 * builds send the session token with every call, so they talk to an https address only.
 */
export function apiBaseUrl(): string {
    const configured = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, "");
    if (!__DEV__ && !configured?.startsWith("https://")) throw new ApiClientError("NETWORK", 0);
    if (configured) return configured;
    return `http://${devMachineHost()}:${API_PORT}`;
}

/** An API failure. `code` has a translation under errors:<code>. */
export class ApiClientError extends Error {
    constructor(readonly code: ApiErrorCode | "NETWORK", readonly status: number, readonly fields?: Record<string, string[]>) {
        super(code);
        this.name = "ApiClientError";
    }
}

/** A JSON body, or (raw) a file sent as it is. */
type RequestInit = { method?: string; body?: unknown; raw?: Blob | ArrayBuffer; public?: boolean; idempotencyKey?: string; timeoutMs?: number };

const DEFAULT_TIMEOUT_MS = 30_000;

async function request<T>(path: string, schema: { parse(input: unknown): T }, init: RequestInit = {}): Promise<T> {
    const token = await accessToken();
    if (!token && !init.public) throw new ApiClientError("UNAUTHENTICATED", 401);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    let response: Response;
    try {
        response = await fetch(`${apiBaseUrl()}${path}`, {
            method: init.method ?? "GET",
            headers: {
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                "Accept-Language": i18n.language,
                ...(init.idempotencyKey ? { [IDEMPOTENCY_HEADER]: init.idempotencyKey } : {}),
                ...(init.raw ? { "Content-Type": "application/octet-stream" } : init.body === undefined ? {} : { "Content-Type": "application/json" }),
            },
            body: init.raw ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
            signal: controller.signal,
        });
    } catch {
        throw new ApiClientError("NETWORK", 0);
    } finally {
        clearTimeout(timer);
    }
    const json: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
        const parsed = apiErrorSchema.safeParse(json);
        throw new ApiClientError(parsed.success ? parsed.data.error.code : "INTERNAL", response.status, parsed.success ? parsed.data.error.fields : undefined);
    }
    return schema.parse(json);
}

const chatReplySchema = {
    parse(input: unknown): string {
        const choices = (input as { choices?: Array<{ message?: { content?: unknown } }> })?.choices;
        const content = choices?.[0]?.message?.content;
        return typeof content === "string" ? content.trim() : "";
    },
};

/** The error code to translate for anything thrown by the API client. */
export function errorCode(error: unknown): ApiErrorCode | "NETWORK" {
    return error instanceof ApiClientError ? error.code : "INTERNAL";
}

export const api = {
    models: () => request("/v1/models", modelListSchema, { public: true }),
    me: () => request("/v1/me", meResponseSchema),
    storage: () => request("/v1/storage", storageStatusSchema),
    feed: () => request("/v1/feed", feedResponseSchema),
    createGeneration: (body: GenerationRequest, idempotencyKey?: string) => request("/v1/generations", generationJobResponseSchema, { method: "POST", body, idempotencyKey }),
    generation: (id: string) => request(`/v1/generations/${encodeURIComponent(id)}`, generationJobResponseSchema),
    /** Currently queued or running jobs across all screens and devices. */
    activeGenerations: () => request("/v1/generations?status=active&limit=20", generationJobListSchema),
    /** Stop a job: finished outputs are kept and charged, the rest of the hold is returned. */
    cancelGeneration: (id: string) => request(`/v1/generations/${encodeURIComponent(id)}/cancel`, generationJobResponseSchema, { method: "POST" }),
    referral: () => request("/v1/referrals", referralResponseSchema),
    redeemReferral: (code: string) => request("/v1/referrals/redeem", redeemReferralResponseSchema, { method: "POST", body: { code } }),
    asset: (id: string) => request(`/v1/assets/${encodeURIComponent(id)}`, assetResponseSchema),
    /** Delete a file for good. ASSET_IN_USE while an unfinished job uses it. */
    deleteAsset: (id: string) => request(`/v1/assets/${encodeURIComponent(id)}`, noContent, { method: "DELETE" }),
    /** Upload a file (an image, or audio for a render's music); the server reads its type from the bytes. */
    uploadAsset: (file: Blob | ArrayBuffer) => request("/v1/assets", assetResponseSchema, { method: "POST", raw: file, timeoutMs: 120_000 }),
    /** Single-turn OpenAI-compatible text completion (prompt enhancement, image-to-prompt). */
    chatCompletion: (body: { model: string; messages: unknown[]; max_tokens?: number }) =>
        request("/v1/chat/completions", chatReplySchema, { method: "POST", body, timeoutMs: 60_000 }),
    /** A short's shots, drafted from an idea by a text model. */
    draftShort: (body: Partial<ShortDraftRequest> & Pick<ShortDraftRequest, "idea">) => request("/v1/shorts/draft", shortDraftResponseSchema, { method: "POST", body }),
    /** Holds the credits for a render this phone makes itself; charged on finish, released on cancel (or after 2 hours). */
    startDeviceRender: (body: BrowserRenderStartRequestInput, idempotencyKey: string) =>
        request("/v1/renders/browser", browserRenderStartResponseSchema, { method: "POST", body, idempotencyKey }),
    finishDeviceRender: (id: string, durationSec: number) =>
        request(`/v1/renders/browser/${encodeURIComponent(id)}/finish`, browserRenderSettleResponseSchema, { method: "POST", body: { durationSec } }),
    cancelDeviceRender: (id: string) =>
        request(`/v1/renders/browser/${encodeURIComponent(id)}/cancel`, browserRenderSettleResponseSchema, { method: "POST" }),
    /** Join clips into one video. Followed like a generation (kind "render"). */
    createRender: (body: RenderRequestInput) => request("/v1/renders", generationJobResponseSchema, { method: "POST", body }),
    /** Report a generated file that shouldn't have been made. */
    reportContent: (body: ContentReportRequestInput) => request("/v1/reports", contentReportResponseSchema, { method: "POST", body }),
    /** Delete the account for good. Sign out afterwards (forgetDeletedAccount). */
    deleteAccount: () => request("/v1/me", deleteAccountResponseSchema, { method: "DELETE", body: { confirm: true } }),
    /** This phone gets notifications for jobs that ask (`notify`), in `locale`. */
    savePushDevice: (body: PushDevice) => request("/v1/push/devices", noContent, { method: "PUT", body }),
    removePushDevice: (token: string) => request("/v1/push/devices", noContent, { method: "DELETE", body: { token } }),
    /** The credit packs sold in the app (App Store, Google Play, or the development mock). */
    storeBilling: () => request("/v1/billing/store", storeBillingResponseSchema),
    /** Development: adds a pack's credits without the store. */
    mockStorePurchase: (productId: string) => request("/v1/billing/store/mock", purchaseResponseSchema, { method: "POST", body: { productId } }),
    /** Purchases since a moment: a store purchase's credits arrive once the store reports it to the API. */
    purchasesSince: (since: string) => request(`/v1/billing/purchases?since=${encodeURIComponent(since)}`, purchasesResponseSchema),
    /** Paginated credit ledger entries, newest first. */
    credits: (cursor?: string) => request(`/v1/credits?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, creditsResponseSchema),
    /** Paginated purchase history, newest first. */
    purchases: (cursor?: string) => request(`/v1/billing/purchases?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, purchasesResponseSchema),
    /** Long videos whose words and clips the user keeps in the account (made in the web app). Changes name the version they were made on. */
    clippingProjects: () => request("/v1/clipping", clippingListSchema),
    clippingProject: (id: string) => request(`/v1/clipping/${encodeURIComponent(id)}?words=false`, clippingProjectResponseSchema),
    editClipping: (id: string, body: ClippingEdits) => request(`/v1/clipping/${encodeURIComponent(id)}/edits?words=false`, clippingProjectResponseSchema, { method: "POST", body }),
    undoClipping: (id: string) => request(`/v1/clipping/${encodeURIComponent(id)}/undo?words=false`, clippingProjectResponseSchema, { method: "POST" }),
    deleteClipping: (id: string) => request(`/v1/clipping/${encodeURIComponent(id)}`, noContent, { method: "DELETE" }),
    /** The user's long-form stories, the most recently changed first. */
    stories: (cursor?: string, search?: string) => request(
        `/v1/stories?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}${search ? `&q=${encodeURIComponent(search)}` : ""}`,
        storyListResponseSchema,
    ),
    story: (id: string) => request(`/v1/stories/${encodeURIComponent(id)}`, storyResponseSchema),
    createStory: (body: StoryCreateRequestInput) => request("/v1/stories", storyResponseSchema, { method: "POST", body }),
    /** Changes name the version they were made on; STORY_CHANGED when another device changed the story first. */
    updateStory: (id: string, body: StoryUpdateRequestInput) => request(`/v1/stories/${encodeURIComponent(id)}`, storyResponseSchema, { method: "PATCH", body }),
    saveStoryScript: (id: string, body: StoryScriptRequestInput) => request(`/v1/stories/${encodeURIComponent(id)}/script`, storyResponseSchema, { method: "PUT", body }),
    /** The text model writes the logline, cast and scenes, replacing the scenes. */
    draftStoryScript: (id: string, version: number) => request(`/v1/stories/${encodeURIComponent(id)}/script/draft`, storyDraftResponseSchema, { method: "POST", body: { version } }),
    /** The text model writes one scene's shots, replacing them. */
    draftSceneShots: (id: string, sceneId: string, body: { version: number; note?: string; videoModelId?: string }) =>
        request(`/v1/stories/${encodeURIComponent(id)}/scenes/${encodeURIComponent(sceneId)}/shots/draft`, storyDraftResponseSchema, { method: "POST", body }),
    /** Starts a reference sheet for a character or a background (charged); the story comes back with it as a running take. */
    generateSheet: (id: string, body: StorySheetRequestInput) => request(`/v1/stories/${encodeURIComponent(id)}/sheets`, storySheetResponseSchema, { method: "POST", body }),
    /** Starts a shot's keyframe (charged); the story comes back with it as a running take. RATE_LIMITED while too many jobs run. */
    generateKeyframe: (id: string, shotId: string, body: StoryKeyframeRequestInput) =>
        request(`/v1/stories/${encodeURIComponent(id)}/shots/${encodeURIComponent(shotId)}/keyframes`, storyTakeResponseSchema, { method: "POST", body }),
    /** Starts a shot's voice line (its voiceover and dialogue read aloud in the story's voice). */
    generateVoiceLine: (id: string, shotId: string) =>
        request(`/v1/stories/${encodeURIComponent(id)}/shots/${encodeURIComponent(shotId)}/voice`, storyTakeResponseSchema, { method: "POST", body: {} }),
    /** Starts the story's animatic: its keyframes held for their shots, with voice lines and captions. */
    renderAnimatic: (id: string, body: StoryAnimaticRequestInput = {}) =>
        request(`/v1/stories/${encodeURIComponent(id)}/animatic`, storyTakeResponseSchema, { method: "POST", body }),
    /** Starts a shot's clip from its keyframe (charged by the second). RATE_LIMITED while too many jobs run. */
    generateClip: (id: string, shotId: string, body: StoryClipRequestInput = {}) =>
        request(`/v1/stories/${encodeURIComponent(id)}/shots/${encodeURIComponent(shotId)}/clip`, storyTakeResponseSchema, { method: "POST", body }),
    /**
     * Hands a short's waiting clips to the server, which starts them as room allows even after the app closes. The key
     * makes a retried submission return the same batch; each clip's own key keeps it from ever starting twice.
     */
    startShortBatch: (body: ShortBatchRequestInput, idempotencyKey: string) =>
        request("/v1/shorts/batches", shortBatchResponseSchema, { method: "POST", body, idempotencyKey }),
    shortBatch: (id: string) => request(`/v1/shorts/batches/${encodeURIComponent(id)}`, shortBatchResponseSchema),
    /** The batch a submission made, found by its Idempotency-Key (when the answer to it was lost). NOT_FOUND: none. */
    shortBatchByKey: (key: string) => request(`/v1/shorts/batches?key=${encodeURIComponent(key)}`, shortBatchResponseSchema),
    /** Drops a short's waiting clips; with stopStarted, also stops the ones being made. */
    cancelShortBatch: (id: string, body: ShortBatchCancelInput = {}) =>
        request(`/v1/shorts/batches/${encodeURIComponent(id)}/cancel`, shortBatchResponseSchema, { method: "POST", body }),
    /** Starts a server-side background batch (keyframes, voice lines, or clips) that survives closing the app. */
    startStoryBatch: (id: string, body: StoryBatchRequestInput) =>
        request(`/v1/stories/${encodeURIComponent(id)}/batches`, storyBatchResponseSchema, { method: "POST", body }),
    /** Cancels a running server-side story batch so no further shots are queued. */
    cancelStoryBatch: (id: string, batchId: string) =>
        request(`/v1/stories/${encodeURIComponent(id)}/batches/${encodeURIComponent(batchId)}/cancel`, storyBatchResponseSchema, { method: "POST" }),
    /** Starts the story's render: its clips (or held keyframes), voice lines and captions. */
    renderStory: (id: string, body: StoryRenderRequestInput = {}) =>
        request(`/v1/stories/${encodeURIComponent(id)}/render`, storyTakeResponseSchema, { method: "POST", body }),
    /** Picks a shot's keyframe or clip. */
    updateShot: (id: string, shotId: string, body: ShotUpdateRequestInput) =>
        request(`/v1/stories/${encodeURIComponent(id)}/shots/${encodeURIComponent(shotId)}`, storyResponseSchema, { method: "PATCH", body }),
    deleteStory: (id: string) => request(`/v1/stories/${encodeURIComponent(id)}`, noContent, { method: "DELETE" }),
    assets: (cursor?: string, kind?: AssetKind, search?: string, hideIntermediates?: boolean) => request(
        `/v1/assets?limit=30${search ? `&q=${encodeURIComponent(search)}` : ""}${hideIntermediates ? "&hideIntermediates=true" : ""}${kind ? `&kind=${encodeURIComponent(kind)}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        assetListSchema,
    ),
};
