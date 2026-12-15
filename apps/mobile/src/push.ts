import { pushDataSchema } from "@fantasmai/contracts";
import { isRunningInExpoGo } from "expo";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState, Linking, Platform } from "react-native";
import { api } from "./api";
import { onAccountChange, useAuth } from "./auth";
import { i18n } from "./i18n";

/**
 * Push notifications for jobs worth waiting for (a video, a short story's render): the phone asks the API
 * to notify (`notify: true`), registers its Expo push token, and opens the result when one is tapped.
 * Tokens need the app's EAS project id (`eas init` writes extra.eas.projectId to app.json). Expo Go on
 * Android has no push since SDK 53, and the web has none here.
 */
const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
export const pushSupported = Platform.OS !== "web" && Boolean(projectId) && !(Platform.OS === "android" && isRunningInExpoGo());

const ANDROID_CHANNEL = "jobs";

// ── Not showing what the user is already looking at ────────────────────────────

/** Jobs a focused screen is showing; their notifications don't pop up while the app is open. */
const watched = new Map<string, number>();

/** Marks jobs as on screen while the calling screen is focused. */
export function useWatchedJobs(ids: (string | undefined)[]) {
    const key = ids.filter(Boolean).sort().join(",");
    useFocusEffect(useCallback(() => {
        const list = key ? key.split(",") : [];
        list.forEach((id) => watched.set(id, (watched.get(id) ?? 0) + 1));
        return () => list.forEach((id) => {
            const count = (watched.get(id) ?? 1) - 1;
            if (count) watched.set(id, count);
            else watched.delete(id);
        });
    }, [key]));
}

if (Platform.OS !== "web") {
    Notifications.setNotificationHandler({
        handleNotification: async (notification) => {
            const data = pushDataSchema.safeParse(notification.request.content.data);
            const show = !(data.success && watched.has(data.data.jobId));
            return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
        },
    });
}

// ── Permission and registration ─────────────────────────────────────────────

export type PushPermission = "granted" | "undetermined" | "denied" | "unsupported";

let permission: PushPermission = pushSupported ? "undetermined" : "unsupported";
const permissionListeners = new Set<() => void>();
const setPermission = (next: PushPermission) => {
    if (next === permission) return;
    permission = next;
    permissionListeners.forEach((listener) => listener());
};

async function readPermission(): Promise<Notifications.NotificationPermissionsStatus | undefined> {
    if (!pushSupported) return undefined;
    const status = await Notifications.getPermissionsAsync();
    setPermission(status.granted ? "granted" : status.canAskAgain ? "undetermined" : "denied");
    return status;
}

export function usePushPermission(): PushPermission {
    return useSyncExternalStore((listener) => {
        permissionListeners.add(listener);
        return () => permissionListeners.delete(listener);
    }, () => permission);
}

/** What the API last heard from this phone, so the same registration isn't sent twice. */
let sent: { token: string; account: string; locale: string } | null = null;
onAccountChange(() => { sent = null; });

/**
 * Registers this phone for the signed-in account. With `ask`, shows the system prompt if the user hasn't
 * answered it yet (call it when they start something they'd wait for). Never throws: notifications are a
 * nicety, and every failure just means none arrive.
 */
export async function registerForPush({ account, ask = false }: { account: string; ask?: boolean }): Promise<boolean> {
    try {
        let status = await readPermission();
        if (!status) return false;
        if (!status.granted && ask && status.canAskAgain) {
            status = await Notifications.requestPermissionsAsync();
            setPermission(status.granted ? "granted" : status.canAskAgain ? "undetermined" : "denied");
        }
        if (!status.granted) return false;
        if (Platform.OS === "android") {
            await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL, { name: i18n.t("mobile:push.finishedVideos"), importance: Notifications.AndroidImportance.DEFAULT });
        }
        const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
        const locale = i18n.language;
        if (sent && sent.token === token && sent.account === account && sent.locale === locale) return true;
        await api.savePushDevice({ token, platform: Platform.OS === "ios" ? "ios" : "android", locale: locale as never });
        sent = { token, account, locale };
        return true;
    } catch (error) {
        if (__DEV__) console.warn("[push] registration failed", error);
        return false;
    }
}

/** Before signing out: this phone stops getting the account's notifications. */
export async function unregisterPush() {
    if (!sent) return;
    const { token } = sent;
    sent = null;
    await api.removePushDevice(token).catch(() => undefined);
}

/** Opens the system settings page where notifications were turned off. */
export const openNotificationSettings = () => void Linking.openSettings();

// ── Wiring, once, in the root layout ────────────────────────────────────────

/** The tapped notification; there's none on the web (the library has no web version of this). The platform never changes, so the hook order is stable. */
const useTappedNotification: () => Notifications.NotificationResponse | null | undefined = Platform.OS === "web" ? () => undefined : Notifications.useLastNotificationResponse;

/**
 * Keeps the registration current (sign-in, account switch, a new token, the app's language, permission
 * changed in Settings) and opens the screen a tapped notification points to, including the one that
 * launched the app.
 */
export function usePushNotifications() {
    const auth = useAuth();
    const account = auth.status === "signedIn" ? auth.userId : null;

    useEffect(() => {
        if (!account || !pushSupported) return;
        const register = () => void registerForPush({ account });
        register();
        const token = Notifications.addPushTokenListener(register);
        const appState = AppState.addEventListener("change", (state) => { if (state === "active") register(); });
        i18n.on("languageChanged", register);
        return () => {
            token.remove();
            appState.remove();
            i18n.off("languageChanged", register);
        };
    }, [account]);

    const response = useTappedNotification();
    useEffect(() => {
        if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
        const data = pushDataSchema.safeParse(response.notification.request.content.data);
        Notifications.clearLastNotificationResponse();
        if (data.success && data.data.path) router.push(data.data.path as never);
    }, [response]);
}
