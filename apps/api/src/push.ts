import type { PushData, PushDevice } from "@fantasmai/contracts";
import type { FetchLike } from "@fantasmai/model-gateway";
import { i18nFor } from "./i18n";
import type { JobRow, Store } from "./store";

/** One notification for one phone, in Expo's push format. */
export type PushMessage = { to: string; title: string; body: string; data: PushData; sound: "default" };

/** Expo's answer for one message: accepted, or why not (DeviceNotRegistered means the token is dead). */
export type PushTicket = { ok: true } | { ok: false; error?: string; message?: string };

export interface PushSender {
    /** Sends the messages; one ticket per message, in order. Throws when the whole request failed. */
    send(messages: PushMessage[]): Promise<PushTicket[]>;
}

export const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
/** Expo takes at most 100 messages per request. */
const EXPO_BATCH = 100;
/** A user's phones that get notifications; the oldest is dropped past this. */
export const MAX_PUSH_DEVICES = 10;
/** How much of the prompt a notification shows. */
const BODY_CHARS = 120;

/**
 * Expo's push service (https://docs.expo.dev/push-notifications/sending-notifications/). It forwards to APNs
 * and FCM with the credentials stored in the app's EAS project. accessToken is needed only when the project
 * turns on Expo's "enhanced security for push notifications".
 */
export function expoPushSender({ fetch, accessToken, url = EXPO_PUSH_URL }: { fetch: FetchLike; accessToken?: string; url?: string }): PushSender {
    return {
        async send(messages) {
            const tickets: PushTicket[] = [];
            for (let start = 0; start < messages.length; start += EXPO_BATCH) {
                const batch = messages.slice(start, start + EXPO_BATCH);
                const response = await fetch(url, {
                    method: "POST",
                    headers: { Accept: "application/json", "Content-Type": "application/json", ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
                    body: JSON.stringify(batch),
                    signal: AbortSignal.timeout(10_000),
                });
                if (!response.ok) throw new Error(`Expo push HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
                const { data } = await response.json() as { data?: { status: string; message?: string; details?: { error?: string } }[] };
                batch.forEach((_, index) => {
                    const ticket = data?.[index];
                    tickets.push(ticket?.status === "ok" ? { ok: true } : { ok: false, error: ticket?.details?.error, message: ticket?.message });
                });
            }
            return tickets;
        },
    };
}

/** Phones' push tokens, and the notification a job sends when it finishes, if it asked for one (`notify`). */
export class PushService {
    private readonly sending = new Set<Promise<void>>();

    constructor(private readonly deps: { store: Store; sender: PushSender | null; log: Pick<Console, "info" | "error"> }) {}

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

    /** Resolves once the notifications being sent have gone (tests, and a server shutting down). */
    async idle(): Promise<void> {
        while (this.sending.size) await Promise.all(this.sending);
    }

    private async send(job: JobRow, sender: PushSender): Promise<void> {
        const { store, log } = this.deps;
        try {
            const devices = await store.pushDevices(job.userId);
            if (!devices.length) return;
            const assetId = job.status === "succeeded" ? (await store.assetsForJobs([job.id]))[0]?.id : undefined;
            const messages = devices.map((device) => ({ to: device.token, ...jobMessage(job, device.locale, assetId), sound: "default" as const }));
            const tickets = await sender.send(messages);
            const dead = messages.filter((_, index) => { const ticket = tickets[index]; return ticket && !ticket.ok && ticket.error === "DeviceNotRegistered"; }).map((message) => message.to);
            await store.forgetPushTokens(dead);
            const failed = tickets.filter((ticket) => !ticket.ok && ticket.error !== "DeviceNotRegistered");
            if (failed.length) log.error("[push] some notifications weren't accepted", { jobId: job.id, failed });
        } catch (error) {
            log.error("[push] notification failed", { jobId: job.id, error });
        }
    }
}

/** Title, body and tap target for a finished job, in the phone's language. */
export function jobMessage(job: JobRow, locale: Parameters<typeof i18nFor>[0], assetId?: string): Pick<PushMessage, "title" | "body" | "data"> {
    const { t } = i18nFor(locale);
    const what = job.kind;
    if (job.status === "succeeded") {
        const prompt = job.prompt.trim().replace(/\s+/g, " ");
        return {
            title: t(`common:push.ready.${what}`),
            body: prompt ? (prompt.length > BODY_CHARS ? `${prompt.slice(0, BODY_CHARS - 1)}…` : prompt) : t("common:push.tapToOpen"),
            data: { jobId: job.id, status: "succeeded", ...(assetId ? { path: `/asset/${assetId}` } : {}) },
        };
    }
    return {
        title: t(`common:push.failed.${what}`),
        body: t(`errors:${job.errorCode ?? "PROVIDER_FAILED"}`),
        // A failed render reopens the shot board, which keeps the story; other jobs just open the app.
        data: { jobId: job.id, status: "failed", ...(job.kind === "render" ? { path: "/short-story" } : {}) },
    };
}
