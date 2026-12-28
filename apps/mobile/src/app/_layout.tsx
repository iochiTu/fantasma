import { diagnosticEvent } from "@fantasmai/contracts";
import * as Sentry from "@sentry/react-native";
import NetInfo from "@react-native-community/netinfo";
import { QueryClientProvider, focusManager, onlineManager } from "@tanstack/react-query";
import { useLocales } from "expo-localization";
import { Stack, useRouter, type ErrorBoundaryProps } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AppState, Platform, Pressable, Text, View } from "react-native";
import { I18nextProvider, useTranslation } from "react-i18next";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { useAuth } from "../auth";
import { i18n, restoreLocalePreference, syncDeviceLocale } from "../i18n";
import { syncPurchaseIdentity } from "../purchases";
import { usePushNotifications } from "../push";
import { queryClient } from "../queries";
import { PrimaryButton } from "../components/ui";
import { RenderHost } from "../deviceRender/host";
import { restoreTheme, space, useTheme } from "../theme";

if (process.env.EXPO_PUBLIC_SENTRY_DSN) Sentry.init({
    dsn: process.env.EXPO_PUBLIC_SENTRY_DSN, enableNative: false, sendDefaultPii: false, beforeSend: diagnosticEvent,
});

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
    useEffect(() => { if (process.env.EXPO_PUBLIC_SENTRY_DSN) Sentry.captureException(error); }, [error]);
    const theme = useTheme();
    return <View style={{ flex: 1, justifyContent: "center", backgroundColor: theme.background, padding: space.xl, gap: space.lg }}>
        <Text accessibilityRole="alert" style={{ color: theme.text, fontSize: 16 }}>{i18n.t("errors:INTERNAL")}</Text>
        <PrimaryButton label={i18n.t("common:actions.retry")} onPress={() => void retry()} />
    </View>;
}

function RootStack() {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const router = useRouter();
    const auth = useAuth();
    const deviceLocales = useLocales();
    useEffect(syncDeviceLocale, [deviceLocales]);
    useEffect(() => {
        if (auth.status === "loading") return;
        void syncPurchaseIdentity(auth.status === "signedIn" && !auth.dev ? auth.userId : null);
    }, [auth]);
    usePushNotifications();
    return <>
        <StatusBar style={theme.isDark ? "light" : "dark"} />
        <Stack screenOptions={{
            headerStyle: { backgroundColor: theme.background },
            headerTintColor: theme.text,
            headerBackTitle: t("common:actions.back"),
            contentStyle: { backgroundColor: theme.background },
        }}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false, title: t("common:app.name") }} />
            <Stack.Screen name="image" options={{ title: t("image.title") }} />
            <Stack.Screen name="short" options={{ title: t("short.title") }} />
            <Stack.Screen name="short-story" options={{ title: t("short.shortStory") }} />
            <Stack.Screen name="story/index" options={{ title: t("story.newTitle") }} />
            <Stack.Screen name="story/[id]" options={{ title: t("story.title") }} />
            <Stack.Screen name="clips/[id]" options={{ title: t("clips.title") }} />
            <Stack.Screen name="asset/[id]" options={{ title: t("library.title") }} />
            <Stack.Screen name="delete-account" options={{ title: t("deleteAccount.title") }} />
            <Stack.Screen name="buy-credits" options={{ title: t("buyCredits.title") }} />
            <Stack.Screen name="sign-in" options={{
                title: t("auth.title"),
                presentation: "modal",
                headerRight: () => (
                    <Pressable style={{ marginRight: space.sm, minHeight: 44, justifyContent: "center" }} accessibilityRole="button" accessibilityLabel={t("common:actions.close")} onPress={() => router.canGoBack() ? router.back() : router.replace("/")} hitSlop={8}>
                        <Text style={{ color: theme.primary, fontSize: 16, fontWeight: "600" }}>{t("common:actions.close")}</Text>
                    </Pressable>
                ),
            }} />
            {/* A modal too, so it opens on top of the sign-in sheet. */}
            <Stack.Screen name="legal/[document]" options={{ title: "", presentation: "modal" }} />
        </Stack>
        {/* The on-device render engine: a hidden WebView, loaded only once a render asks for it. */}
        <RenderHost />
    </>;
}

export default function RootLayout() {
    // Apply the saved language before the first screen renders, so it never flashes in another one.
    const [ready, setReady] = useState(false);
    useEffect(() => {
        void Promise.all([restoreLocalePreference(), restoreTheme()]).finally(() => {
            setReady(true);
            void SplashScreen.hideAsync().catch(() => undefined);
        });
    }, []);
    useEffect(() => {
        if (Platform.OS === "web") return;
        const subscription = AppState.addEventListener("change", (state) => focusManager.setFocused(state === "active"));
        const unsubscribe = NetInfo.addEventListener((state) => onlineManager.setOnline(state.isConnected !== false && state.isInternetReachable !== false));
        return () => { subscription.remove(); unsubscribe(); };
    }, []);
    if (!ready) return null;
    return <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
            {/* The app draws edge to edge on Android (Expo SDK 54+): keep it that way. */}
            <KeyboardProvider statusBarTranslucent navigationBarTranslucent preserveEdgeToEdge>
                <RootStack />
            </KeyboardProvider>
        </I18nextProvider>
    </QueryClientProvider>;
}
