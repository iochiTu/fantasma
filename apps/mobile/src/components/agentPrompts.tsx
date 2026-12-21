import Ionicons from "@expo/vector-icons/Ionicons";
import { MCP_PATH } from "@fantasmai/contracts";
import { setStringAsync } from "expo-clipboard";
import { useEffect, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { apiBaseUrl } from "../api";
import { radius, space, useTheme } from "../theme";
import { Card, Chip, PrimaryButton, Row } from "./ui";

const AGENT_PRESET_IDS = ["drama", "season", "storytime", "promo"] as const;
type AgentPresetId = (typeof AGENT_PRESET_IDS)[number];

/** Full hosted `/mcp` URL if configured, otherwise empty string. */
export function useMcpUrl(): string {
    try {
        return `${apiBaseUrl()}${MCP_PATH}`;
    } catch {
        return "";
    }
}

/** Reusable AI Agents prompt preset picker with 1-tap prompt and MCP URL copy. */
export function AgentPromptsCard() {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const mcpUrl = useMcpUrl();
    const [preset, setPreset] = useState<AgentPresetId>("drama");
    const [copied, setCopied] = useState<"prompt" | "url">();

    useEffect(() => {
        if (!copied) return;
        const timer = setTimeout(() => setCopied(undefined), 2000);
        return () => clearTimeout(timer);
    }, [copied]);

    if (!mcpUrl) return null;

    const promptText = t(`profile.agents.presets.${preset}.prompt`, { mcpUrl });

    return (
        <Card>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                <Ionicons name="sparkles-outline" size={20} color={theme.primary} />
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600", flex: 1 }}>
                    {t("profile.agents.title")}
                </Text>
            </View>
            <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>
                {t("profile.agents.description")}
            </Text>
            <Row>
                {AGENT_PRESET_IDS.map((id) => (
                    <Chip
                        key={id}
                        label={t(`profile.agents.presets.${id}.label`)}
                        selected={preset === id}
                        onPress={() => setPreset(id)}
                    />
                ))}
            </Row>
            <View style={{ gap: space.xs, backgroundColor: theme.surfaceMuted, borderRadius: radius.sm, padding: space.sm }}>
                <Text selectable style={{ color: theme.text, fontSize: 13, lineHeight: 19 }}>
                    {promptText}
                </Text>
                <Text selectable style={{ color: theme.textMuted, fontSize: 11 }}>
                    {mcpUrl}
                </Text>
            </View>
            <PrimaryButton
                label={t(copied === "prompt" ? "profile.agents.copied" : "profile.agents.copyPrompt")}
                onPress={() => void setStringAsync(promptText).then((ok) => { if (ok) setCopied("prompt"); })}
            />
            <PrimaryButton
                variant="secondary"
                label={t(copied === "url" ? "profile.agents.copied" : "profile.agents.copyMcpUrl")}
                onPress={() => void setStringAsync(mcpUrl).then((ok) => { if (ok) setCopied("url"); })}
            />
        </Card>
    );
}

/** Modal sheet presenting AI agent presets from Create or any top-level entry point. */
export function AgentPromptsModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const insets = useSafeAreaInsets();
    const headerTop = Platform.OS === "ios" ? space.md : Math.max(space.md, insets.top);

    return (
        <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
            <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: headerTop }}>
                <View style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: space.lg,
                    paddingBottom: space.md,
                    borderBottomWidth: 1,
                    borderBottomColor: theme.border,
                }}>
                    <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 18, fontWeight: "700" }}>
                        {t("profile.agents.sectionTitle")}
                    </Text>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("common:actions.close")}
                        onPress={onClose}
                        style={({ pressed }) => ({
                            width: 40,
                            height: 40,
                            alignItems: "center",
                            justifyContent: "center",
                            opacity: pressed ? 0.6 : 1,
                        })}
                    >
                        <Ionicons name="close" size={24} color={theme.text} />
                    </Pressable>
                </View>
                <ScrollView
                    contentContainerStyle={{
                        padding: space.lg,
                        paddingBottom: space.xxl + insets.bottom,
                        maxWidth: 640,
                        width: "100%",
                        alignSelf: "center",
                    }}
                >
                    <AgentPromptsCard />
                </ScrollView>
            </View>
        </Modal>
    );
}
