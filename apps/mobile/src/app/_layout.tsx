import { QueryClientProvider } from "@tanstack/react-query";
import { useLocales } from "expo-localization";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { i18n, restoreLocalePreference, syncDeviceLocale } from "../i18n";
import { usePushNotifications } from "../push";
import { queryClient } from "../queries";
import { useTheme } from "../theme";

function RootStack() {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const deviceLocales = useLocales();
    useEffect(syncDeviceLocale, [deviceLocales]);
    usePushNotifications();
    return <>
        <StatusBar style="auto" />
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
            <Stack.Screen name="asset/[id]" options={{ title: t("library.title") }} />
            <Stack.Screen name="delete-account" options={{ title: t("deleteAccount.title") }} />
            <Stack.Screen name="buy-credits" options={{ title: t("buyCredits.title") }} />
            <Stack.Screen name="sign-in" options={{ title: t("auth.title"), presentation: "modal" }} />
            {/* A modal too, so it opens on top of the sign-in sheet. */}
            <Stack.Screen name="legal/[document]" options={{ title: "", presentation: "modal" }} />
        </Stack>
    </>;
}

export default function RootLayout() {
    // Apply the saved language before the first screen renders, so it never flashes in another one.
    const [ready, setReady] = useState(false);
    useEffect(() => { void restoreLocalePreference().finally(() => setReady(true)); }, []);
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
