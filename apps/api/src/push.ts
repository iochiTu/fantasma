import { MADE_PATH, type ApiErrorCode, type ProductionWait, type PushData, type PushDevice, type WebPushBrowser } from "@fantasmai/contracts";
import type { FetchLike } from "@fantasmai/model-gateway";
import { i18nFor } from "./i18n";
import type { JobRow, Store } from "./store";
import type { WebPushSender } from "./web-push";

/** One notification for one phone, in Expo's push format. */
export type PushMessage = { to: string; title: string; body: string; data: PushData; sound: "default" };

/** Expo's answer for one message: accepted (with optional receipt id), or why not (DeviceNotRegistered means the token is dead). */
export type PushTicket = { ok: true; id?: string } | { ok: false; error?: string; message?: string };

export type PushReceipt = { status: "ok" } | { status: "error"; error?: string; message?: string };

export interface PushSender {
    /** Sends the messages; one ticket per message, in order. Throws when the whole request failed. */
    send(messages: PushMessage[]): Promise<PushTicket[]>;
    /** Checks delivery receipts for previously accepted Expo ticket ids. */
    receipts?(ids: string[]): Promise<Record<string, PushReceipt>>;
}

export const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
export const EXPO_RECEIPT_URL = "https://exp.host/--/api/v2/push/getReceipts";
/** Expo takes at most 100 messages per request. */
const EXPO_BATCH = 100;
/** Wait before polling Expo receipts (Expo recommends >= 15 minutes; we check after 60s and drop after 1h). */
const RECEIPT_DELAY_MS = 60_000;
/** A user's phones that get notifications; the oldest is dropped past this. */
export const MAX_PUSH_DEVICES = 10;
/** How much of the prompt a notification shows. */
const BODY_CHARS = 120;

const shown = (text: string) => text.length > BODY_CHARS ? `${text.slice(0, BODY_CHARS - 1)}…` : text;

/** A finished batch's push: who gets it, what it says (done of total), and where a tap goes. */
type BatchPush = {
    userId: string;
    batchId: string;
    storyId?: string;
    title: string;
    done: number;
    total: number;
    failed: number;
    path: string;
    ready: "common:push.batchReady" | "common:push.shortClipsReady";
    stopped: "common:push.batchFailed" | "common:push.shortClipsFailed";
};

/**
 * Expo's push service (https://docs.expo.dev/push-notifications/sending-notifications/). It forwards to APNs
 * and FCM with the credentials stored in the app's EAS project. accessToken is needed only when the project
 * turns on Expo's "enhanced security for push notifications".
 */
export function expoPushSender({ fetch, accessToken, url = EXPO_PUSH_URL, receiptUrl = EXPO_RECEIPT_URL }: { fetch: FetchLike; accessToken?: string; url?: string; receiptUrl?: string }): PushSender {
    const baseHeaders: Record<string, string> = { Accept: "application/json", "Content-Type": "application/json", ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) };
    return {
        async send(messages) {
            const tickets: PushTicket[] = [];
            for (let start = 0; start < messages.length; start += EXPO_BATCH) {
                const batch = messages.slice(start, start + EXPO_BATCH);
                const response = await fetch(url, {
                    method: "POST",
                    headers: baseHeaders,
                    body: JSON.stringify(batch),
                    signal: AbortSignal.timeout(10_000),
                });
                if (!response.ok) throw new Error(`Expo push HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
                const { data } = await response.json() as { data?: { status: string; id?: string; message?: string; details?: { error?: string } }[] };
                batch.forEach((_, index) => {
                    const ticket = data?.[index];
                    tickets.push(ticket?.status === "ok" ? { ok: true, id: ticket.id } : { ok: false, error: ticket?.details?.error, message: ticket?.message });
                });
            }
            return tickets;
        },
        async receipts(ids) {
            const out: Record<string, PushReceipt> = {};
            for (let start = 0; start < ids.length; start += EXPO_BATCH) {
                const batch = ids.slice(start, start + EXPO_BATCH);
                const response = await fetch(receiptUrl, {
                    method: "POST",
                    headers: baseHeaders,
                    body: JSON.stringify({ ids: batch }),
                    signal: AbortSignal.timeout(10_000),
                });
                if (!response.ok) throw new Error(`Expo push receipts HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
                const { data } = await response.json() as { data?: Record<string, { status: string; message?: string; details?: { error?: string } }> };
                for (const [id, entry] of Object.entries(data ?? {})) {
                    out[id] = entry.status === "ok" ? { status: "ok" } : { status: "error", error: entry.details?.error, message: entry.message };
                }
            }
            return out;
        },
    };
}

/** Phones' push tokens, and the notification a job or story batch sends when it finishes, if it asked for one (`notify`). */
export class PushService {
    private readonly sending = new Set<Promise<void>>();
    /** Ticket id -> { token, readyAt } for async Expo delivery receipt verification. */
    private readonly pendingReceipts = new Map<string, { token: string; readyAt: number }>();

    constructor(private readonly deps: { store: Store; sender: PushSender | null; web?: WebPushSender | null; log: Pick<Console, "info" | "error"> }) {}

    /** What a browser has to know to ask its push service for an address. Undefined: this server sends browsers nothing. */
    get webPublicKey(): string | undefined {
        return this.deps.web?.publicKey;
    }

    async saveBrowser(userId: string, { endpoint, keys, locale }: WebPushBrowser): Promise<void> {
        await this.deps.store.saveWebPush({ userId, endpoint, ...keys, locale, max: MAX_PUSH_DEVICES });
    }

    /** Tells the user's browsers about a whole video, in each one's language. The same video's news takes the place of the last. */
    private async tellBrowsers({ userId, storyId, productionId }: { userId: string; storyId: string; productionId: string }, say: (t: ReturnType<typeof i18nFor>["t"]) => { title: string; body: string }): Promise<void> {
        const { store, web, log } = this.deps;
        const browsers = web ? await store.webPushBrowsers(userId) : [], gone: string[] = [];
        await Promise.all(browsers.map(async ({ locale, ...target }) => {
            try {
                if (await web!.send(target, { ...say(i18nFor(locale).t), path: `${MADE_PATH}/${storyId}`, tag: productionId }) === "gone") gone.push(target.endpoint);
            } catch (error) {
                log.error("[push] a browser wasn't told", { productionId, error });
            }
        }));
        await store.forgetWebPush(gone);
    }

    /** A whole video is finished (productions.ts). Phones hear it from the job that joined it. */
    productionFinished(input: { userId: string; storyId: string; productionId: string; title: string }): Promise<void> {
        return this.keep(this.tellBrowsers(input, (t) => ({ title: t("common:push.videoFinished"), body: shown(input.title) || t("common:push.tapToOpen") })), input.productionId);
    }

    private keep(work: Promise<void>, productionId: string): Promise<void> {
        const sending: Promise<void> = work.catch((error) => this.deps.log.error("[push] video notification failed", { productionId, error })).finally(() => this.sending.delete(sending));
        this.sending.add(sending);
        return sending;
    }

    async saveDevice(userId: string, device: PushDevice): Promise<void> {
        await this.deps.store.savePushDevice({ userId, ...device, max: MAX_PUSH_DEVICES });
    }

    async removeDevice(userId: string, token: string): Promise<boolean> {
        return this.deps.store.removePushDevice(userId, token);
    }

    /**
     * Called once when the runner finishes a job. Canceled jobs send nothing (the user stopped them), nor do
     * jobs that didn't ask. Errors are logged: a notification never fails a job.
     */
    jobFinished(job: JobRow): Promise<void> {
        const { sender } = this.deps;
        if (!sender || !job.request.notify || (job.status !== "succeeded" && job.status !== "failed")) return Promise.resolve();
        const sending = this.send(job, sender).finally(() => this.sending.delete(sending));
        this.sending.add(sending);
        return sending;
    }

    /** Sends a completion push for a server-side Story batch, deep-linking straight to `/story/<storyId>`. */
    storyBatchFinished(input: { userId: string; storyId: string; batchId: string; title: string; done: number; total: number; failed: number }): Promise<void> {
        return this.batchFinished({ ...input, path: `/story/${input.storyId}`, ready: "common:push.batchReady", stopped: "common:push.batchFailed" });
    }

    /** Sends a push when a Short Story's clips have all finished, opening the short so the user can make the video. */
    shortBatchFinished(input: { userId: string; batchId: string; title: string; done: number; total: number; failed: number }): Promise<void> {
        return this.batchFinished({ ...input, path: "/short-story", ready: "common:push.shortClipsReady", stopped: "common:push.shortClipsFailed" });
    }

    /** A video the server was making for an assistant needs the user, or couldn't be finished (productions.ts). */
    productionStopped(input: { userId: string; storyId: string; productionId: string; title: string; why: ProductionWait | "failed"; errorCode?: ApiErrorCode }): Promise<void> {
        const { store, sender } = this.deps, failed = input.why === "failed";
        const say = (t: ReturnType<typeof i18nFor>["t"]) => {
            const why = input.why === "failed" ? t(`errors:${input.errorCode ?? "INTERNAL"}`) : t(`common:push.videoWaits.${input.why}`);
            return { title: t(failed ? "common:push.videoFailed" : "common:push.videoWaiting"), body: shown(input.title ? `${input.title} · ${why}` : why) };
        };
        const toPhones = async () => {
            const devices = sender ? await store.pushDevices(input.userId) : [];
            if (devices.length) await this.dispatch(devices.map((device): PushMessage => ({
                to: device.token, ...say(i18nFor(device.locale).t), data: { jobId: input.productionId, status: failed ? "failed" : "succeeded", path: `/story/${input.storyId}` }, sound: "default",
            })), sender!, { productionId: input.productionId });
        };
        return this.keep(Promise.all([toPhones(), this.tellBrowsers(input, say)]).then(() => undefined), input.productionId);
    }

    private batchFinished(input: BatchPush): Promise<void> {
        const { sender } = this.deps;
        if (!sender) return Promise.resolve();
        const sending = this.sendBatch(input, sender).finally(() => this.sending.delete(sending));
        this.sending.add(sending);
        return sending;
    }

    /** Polls Expo delivery receipts for tickets older than RECEIPT_DELAY_MS and purges dead tokens. */
    async checkReceipts(now = Date.now()): Promise<void> {
        const { sender, store, log } = this.deps;
        if (!sender?.receipts || !this.pendingReceipts.size) return;
        const dueIds: string[] = [];
        for (const [id, entry] of this.pendingReceipts) {
            if (entry.readyAt <= now) dueIds.push(id);
            if (dueIds.length >= EXPO_BATCH) break;
        }
        if (!dueIds.length) return;
        try {
            const results = await sender.receipts(dueIds);
            const dead: string[] = [];
            for (const id of dueIds) {
                const entry = this.pendingReceipts.get(id);
                const receipt = results[id];
                if (!receipt) {
                    // Drop tickets still missing after 1 hour.
                    if (entry && now - entry.readyAt > 60 * 60_000) this.pendingReceipts.delete(id);
                    continue;
                }
                this.pendingReceipts.delete(id);
                if (receipt.status === "error" && receipt.error === "DeviceNotRegistered" && entry) dead.push(entry.token);
            }
            if (dead.length) await store.forgetPushTokens(dead);
        } catch (error) {
            log.error("[push] receipt check failed", error);
        }
    }

    /** Resolves once the notifications being sent have gone (tests, and a server shutting down). */
    async idle(): Promise<void> {
        while (this.sending.size) await Promise.all(this.sending);
    }

    private async dispatch(messages: PushMessage[], sender: PushSender, context: Record<string, unknown>): Promise<void> {
        const { store, log } = this.deps;
        const tickets = await sender.send(messages);
        const dead: string[] = [];
        const failed: PushTicket[] = [];
        const readyAt = Date.now() + RECEIPT_DELAY_MS;
        messages.forEach((message, index) => {
            const ticket = tickets[index];
            if (!ticket) return;
            if (ticket.ok) {
                if (ticket.id && this.pendingReceipts.size < 2000) this.pendingReceipts.set(ticket.id, { token: message.to, readyAt });
            } else if (ticket.error === "DeviceNotRegistered") {
                dead.push(message.to);
            } else {
                failed.push(ticket);
            }
        });
        await store.forgetPushTokens(dead);
        if (failed.length) log.error("[push] some notifications weren't accepted", { ...context, failed });
    }

    private async send(job: JobRow, sender: PushSender): Promise<void> {
        const { store, log } = this.deps;
        try {
            const devices = await store.pushDevices(job.userId);
            if (!devices.length) return;
            const [asset, storyId] = await Promise.all([
                job.status === "succeeded" ? store.assetsForJobs([job.id]).then((list) => list[0]) : Promise.resolve(undefined),
                job.kind === "render" ? store.storyForJob(job.id) : Promise.resolve(undefined),
            ]);
            const messages = devices.map((device) => ({ to: device.token, ...jobMessage(job, device.locale, asset?.id, storyId), sound: "default" as const }));
            await this.dispatch(messages, sender, { jobId: job.id });
        } catch (error) {
            log.error("[push] notification failed", { jobId: job.id, error });
        }
    }

    private async sendBatch(input: BatchPush, sender: PushSender): Promise<void> {
        const { store, log } = this.deps;
        try {
            const devices = await store.pushDevices(input.userId);
            if (!devices.length) return;
            const messages: PushMessage[] = devices.map((device) => {
                const { t } = i18nFor(device.locale);
                const failedAll = input.done === 0 && input.failed > 0;
                const summary = t("common:push.batchSummary", { done: input.done, total: input.total });
                const body = input.title ? `${input.title} · ${summary}` : summary;
                return {
                    to: device.token,
                    title: t(failedAll ? input.stopped : input.ready),
                    body: body.length > BODY_CHARS ? `${body.slice(0, BODY_CHARS - 1)}…` : body,
                    data: { jobId: input.batchId, status: failedAll ? "failed" : "succeeded", path: input.path },
                    sound: "default",
                };
            });
            await this.dispatch(messages, sender, { batchId: input.batchId, ...(input.storyId ? { storyId: input.storyId } : {}) });
        } catch (error) {
            log.error("[push] batch notification failed", { batchId: input.batchId, error });
        }
    }
}

/** Title, body and tap target for a finished job, in the phone's language. */
export function jobMessage(job: JobRow, locale: Parameters<typeof i18nFor>[0], assetId?: string, storyId?: string): Pick<PushMessage, "title" | "body" | "data"> {
    const { t } = i18nFor(locale);
    const what = job.kind;
    if (job.status === "succeeded") {
        const prompt = job.prompt.trim().replace(/\s+/g, " ");
        return {
            title: t(`common:push.ready.${what}`),
            body: prompt ? (prompt.length > BODY_CHARS ? `${prompt.slice(0, BODY_CHARS - 1)}…` : prompt) : t("common:push.tapToOpen"),
            data: { jobId: job.id, status: "succeeded", ...(assetId ? { path: `/asset/${assetId}` } : storyId ? { path: `/story/${storyId}` } : {}) },
        };
    }
    return {
        title: t(`common:push.failed.${what}`),
        body: t(`errors:${job.errorCode ?? "PROVIDER_FAILED"}`),
        // A failed Story render reopens that Story; a Short Story render reopens the shot board.
        data: { jobId: job.id, status: "failed", ...(job.kind === "render" ? { path: storyId ? `/story/${storyId}` : "/short-story" } : {}) },
    };
}
