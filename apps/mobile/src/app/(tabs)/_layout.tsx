import Ionicons from "@expo/vector-icons/Ionicons";
import { Tabs } from "expo-router/js-tabs";
import { useTranslation } from "react-i18next";
import type { IconName } from "../../components/ui";
import { useTheme } from "../../theme";

const TABS: { name: string; key: "create" | "projects" | "library" | "profile"; icon: IconName }[] = [
    { name: "index", key: "create", icon: "sparkles-outline" },
    { name: "projects", key: "projects", icon: "albums-outline" },
    { name: "library", key: "library", icon: "images-outline" },
    { name: "profile", key: "profile", icon: "person-circle-outline" },
];

export default function TabsLayout() {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    return <Tabs screenOptions={{
        tabBarActiveTintColor: theme.text,
        tabBarInactiveTintColor: theme.textMuted,
        tabBarStyle: { backgroundColor: theme.surface, borderTopColor: theme.border },
        headerStyle: { backgroundColor: theme.background },
        headerTintColor: theme.text,
        headerShadowVisible: false,
    }}>
        {TABS.map(({ name, key, icon }) => <Tabs.Screen key={name} name={name} options={{
            title: t(`tabs.${key}`),
            tabBarIcon: ({ color, size }) => <Ionicons name={icon} color={String(color)} size={size} />,
        }} />)}
    </Tabs>;
}
