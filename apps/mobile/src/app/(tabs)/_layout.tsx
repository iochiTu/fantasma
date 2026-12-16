import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { View } from "react-native";
import { useTranslation } from "react-i18next";
import { ActiveJobsBar } from "../../components/activeJobs";
import { useAuth } from "../../auth";
import { CreditsPill } from "../../components/credits";
import { TextButton, type IconName } from "../../components/ui";
import { useTheme } from "../../theme";

const TABS: { name: string; key: "create" | "projects" | "library" | "profile"; icon: IconName; activeIcon: IconName }[] = [
    { name: "index", key: "create", icon: "sparkles-outline", activeIcon: "sparkles" },
    { name: "projects", key: "projects", icon: "albums-outline", activeIcon: "albums" },
    { name: "library", key: "library", icon: "images-outline", activeIcon: "images" },
    { name: "profile", key: "profile", icon: "person-circle-outline", activeIcon: "person-circle" },
];

export default function TabsLayout() {
    const { t } = useTranslation(["mobile", "common"]);
    const signedOut = useAuth().status === "signedOut";
    const theme = useTheme();
    const insets = useSafeAreaInsets();
    return <View style={{ flex: 1, backgroundColor: theme.background }}>
        <View style={{ flex: 1 }}>
            <Tabs screenOptions={{
                tabBarHideOnKeyboard: true,
                tabBarLabelStyle: { fontWeight: "600", fontSize: 12 },
                headerTitleAlign: "left",
                tabBarActiveTintColor: theme.primary,
                tabBarInactiveTintColor: theme.textMuted,
                tabBarStyle: { height: 60 + insets.bottom, paddingTop: 3, backgroundColor: theme.surface, borderTopColor: theme.border },
                headerStyle: { backgroundColor: theme.background },
                headerTintColor: theme.text,
                headerShadowVisible: false,
            }}>
                {TABS.map(({ name, key, icon, activeIcon }) => <Tabs.Screen key={name} name={name} options={{
                    title: t(`tabs.${key}`),
                    headerTitle: name === "index" ? t("common:app.name") : t(`tabs.${key}`),
                    headerRight: name === "index" ? () => <View style={{ marginRight: 16 }}>
                        {signedOut ? <TextButton label={t("auth.title")} onPress={() => router.push("/sign-in")} /> : <CreditsPill />}
                    </View> : undefined,
                    tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? activeIcon : icon} color={String(color)} size={Math.min(size, 24)} />,
                }} />)}
            </Tabs>
        </View>
        <ActiveJobsBar />
    </View>;
}
