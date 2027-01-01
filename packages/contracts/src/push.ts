import { z } from "zod";
import { localeSchema } from "./user";

/** Expo push tokens look like ExponentPushToken[xxxxxxxx] (or ExpoPushToken[…]). */
export const expoPushTokenSchema = z.string().trim().max(200).regex(/^Expo(nent)?PushToken\[[^\]]+\]$/, "EXPO_PUSH_TOKEN");

/**
 * A phone that wants notifications (PUT /v1/push/devices). Sent again whenever the token or the app's
 * language changes; notifications are written in this device's language.
 */
export const pushDeviceSchema = z.object({
    token: expoPushTokenSchema,
    platform: z.enum(["ios", "android"]),
    locale: localeSchema,
});
export type PushDevice = z.infer<typeof pushDeviceSchema>;

/** Stops notifications to a phone (DELETE /v1/push/devices), e.g. on sign-out. */
export const pushDeviceRemovalSchema = z.object({ token: expoPushTokenSchema });

/** The push services of the browsers there are. Nothing is ever sent anywhere else, whatever a client names. */
const PUSH_SERVICES = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+(\.[a-z0-9-]+)*\.notify\.windows\.com|([a-z0-9-]+\.)?push\.apple\.com)\//;
const base64url = (bytes: number) => z.string().max(200).regex(/^[A-Za-z0-9_-]+={0,2}$/).refine((value) => Math.floor(value.replace(/=+$/, "").length * 3 / 4) === bytes);
/** PUT /v1/push/web: this browser wants to be told when a video is finished or needs its user. What PushSubscription.toJSON() gives. */
export const webPushSchema = z.object({
    endpoint: z.string().url().max(1000).regex(PUSH_SERVICES), keys: z.object({ p256dh: base64url(65), auth: base64url(16) }), locale: localeSchema,
});
export type WebPushBrowser = z.infer<typeof webPushSchema>;
export const webPushRemovalSchema = z.object({ endpoint: z.string().url().max(1000) });
/** GET /v1/push/web. Without a key this server sends none, and the app doesn't offer it. */
export const webPushKeyResponseSchema = z.object({ publicKey: z.string().optional() });
/** What the browser's service worker gets (packages/workbench/public/push-sw.js). `path`: a page of the web app. */
export type WebPushMessage = { title: string; body: string; path: string; tag: string };

/** What a notification carries for the app: the job, and the screen to open when it's tapped. */
export const pushDataSchema = z.object({
    jobId: z.string(),
    status: z.enum(["succeeded", "failed"]),
    /**
     * An app path such as /asset/a_123; unset to just open the app. Only plain in-app paths: anyone holding a
     * phone's push token can send it a notification, so a tap must never open another site or app.
     */
    path: z.string().max(200).regex(/^(\/[A-Za-z0-9_-]+)+$/).optional(),
});
export type PushData = z.infer<typeof pushDataSchema>;
