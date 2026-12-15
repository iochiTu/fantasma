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
