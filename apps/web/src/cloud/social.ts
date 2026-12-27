import {
    SOCIAL_TICKET_HEADER, socialAccountResponseSchema, socialConnectResponseSchema, socialOptionsSchema, socialPostSentSchema, socialPostStartSchema, socialPostStatusSchema, socialStatusSchema,
    type SocialAccount, type SocialPlatform, type SocialPostRequest, type SocialPostStatus, type SocialProblem, type SocialStatus, SOCIAL_PROBLEMS,
} from "@fantasmai/contracts";
import { useEffect, useSyncExternalStore } from "react";
import { CloudApiError, cloudFetch, cloudJson } from "./api";
import { isSafeRedirect } from "./redirect";

/**
 * Posting to the user's own TikTok or YouTube account (Cloud mode; apps/api/src/social.ts). Off until the operator adds the
 * platforms' app keys: the server then names no platforms and nothing of this shows. Nothing is posted unless the user presses Post.
 */
export const PLATFORM_NAMES: Record<SocialPlatform, string> = { tiktok: "TikTok", youtube: "YouTube" };

/** Where to go back to, when the platform was opened in the app's own tab. */
export const RETURN_KEY = "fantasmai:social-return";

const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

let status: SocialStatus | undefined;
const listeners = new Set<() => void>();
const show = (next: SocialStatus) => { status = next; for (const listener of listeners) listener(); };
/** The tab where an account was connected tells the one that asked for it. */
const channel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("fantasmai-social");
channel?.addEventListener("message", () => { if (listeners.size) void refreshSocial().catch(() => undefined); });

export async function refreshSocial(): Promise<void> {
    show(await cloudJson("/v1/social", socialStatusSchema));
}

/** What can be posted to, and as whom. Asked when something that can be posted is shown. */
export function useSocial(enabled: boolean): SocialStatus | undefined {
    const now = useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => status);
    useEffect(() => { if (enabled) void refreshSocial().catch((error: unknown) => console.warn("[cloud] accounts to post to are unknown", error)); }, [enabled]);
    return enabled ? now : undefined;
}

/** Opens the platform in a new tab, where the user allows posting. It comes back to this app, in that tab (social-connect.tsx). */
export async function connectAccount(platform: SocialPlatform): Promise<void> {
    // Opened at once: after waiting for an answer the browser would block it.
    const tab = window.open("", "_blank");
    try {
        const { url } = await cloudJson(`/v1/social/${platform}/connect`, socialConnectResponseSchema, json({}));
        if (!isSafeRedirect(url)) throw new CloudApiError("INTERNAL", "unsafe address");
        if (!tab) {
            // Tabs are blocked: this one goes there, and is brought back afterwards.
            sessionStorage.setItem(RETURN_KEY, location.pathname + location.search);
            location.assign(url);
            return;
        }
        tab.opener = null;
        tab.location.replace(url);
    } catch (error) {
        tab?.close();
        throw error;
    }
}

export async function finishConnecting(platform: SocialPlatform, answer: { code: string; state: string }): Promise<SocialAccount> {
    const { account } = await cloudJson(`/v1/social/${platform}/finish`, socialAccountResponseSchema, json(answer));
    channel?.postMessage("connected");
    return account;
}

export async function disconnectAccount(platform: SocialPlatform): Promise<void> {
    await cloudFetch(`/v1/social/${platform}`, { method: "DELETE" });
    await refreshSocial();
}

export const accountOptions = (platform: SocialPlatform, signal: AbortSignal) => cloudJson(`/v1/social/${platform}/options`, socialOptionsSchema, { signal });

/** The video didn't get through, or maybe it did and only the answer was lost. */
export class UnsureError extends Error {}

/** Posts the video. Answers the post's id on the platform, which goes on preparing it. */
export async function postVideo(request: SocialPostRequest, video: Blob, signal: AbortSignal): Promise<string> {
    const { ticket } = await cloudJson("/v1/social/posts", socialPostStartSchema, { ...json(request), signal });
    try {
        return (await cloudJson("/v1/social/video", socialPostSentSchema, { method: "PUT", headers: { "Content-Type": "video/mp4", [SOCIAL_TICKET_HEADER]: ticket }, body: video, signal })).id;
    } catch (error) {
        if (error instanceof CloudApiError && ["NETWORK", "SOCIAL_UNAVAILABLE", "INTERNAL"].includes(error.code)) throw new UnsureError(error.message);
        throw error;
    }
}

export const postStatus = (platform: SocialPlatform, id: string, signal: AbortSignal): Promise<SocialPostStatus> => cloudJson(`/v1/social/${platform}/posts/${encodeURIComponent(id)}`, socialPostStatusSchema, { signal });

/** The platform's reason, when it refused. */
export function refusalOf(error: unknown): SocialProblem | undefined {
    if (!(error instanceof CloudApiError) || error.code !== "SOCIAL_REFUSED") return undefined;
    const reason = error.fields?.platform?.[0];
    return SOCIAL_PROBLEMS.find((problem) => problem === reason) ?? "other";
}
