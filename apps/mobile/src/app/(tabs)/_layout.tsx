import Ionicons from "@expo/vector-icons/Ionicons";
import { Tabs } from "expo-router/js-tabs";
import { View } from "react-native";
import { useTranslation } from "react-i18next";
import { ActiveJobsBar } from "../../components/activeJobs";
import type { IconName } from "../../components/ui";
import { useTheme } from "../../theme";

const TABS: { name: string; key: "create" | "projects" | "library" | "profile"; icon: IconName; activeIcon: IconName }[] = [
    { name: "index", key: "create", icon: "sparkles-outline", activeIcon: "sparkles" },
    { name: "projects", key: "projects", icon: "albums-outline", activeIcon: "albums" },
    { name: "library", key: "library", icon: "images-outline", activeIcon: "images" },
    { name: "profile", key: "profile", icon: "person-circle-outline", activeIcon: "person-circle" },
];

export default function TabsLayout() {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    return <View style={{ flex: 1, backgroundColor: theme.background }}>
        <View style={{ flex: 1 }}>
            <Tabs screenOptions={{
                tabBarActiveTintColor: theme.primary,
                tabBarInactiveTintColor: theme.textMuted,
                tabBarStyle: { backgroundColor: theme.surface, borderTopColor: theme.border },
                headerStyle: { backgroundColor: theme.background },
                headerTintColor: theme.text,
                headerShadowVisible: false,
            }}>
                {TABS.map(({ name, key, icon, activeIcon }) => <Tabs.Screen key={name} name={name} options={{
                    title: t(`tabs.${key}`),
                    tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? activeIcon : icon} color={String(color)} size={size} />,
                }} />)}
            </Tabs>
        </View>
        <ActiveJobsBar />
    </View>;
}
