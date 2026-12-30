import Ionicons from "@expo/vector-icons/Ionicons";
import { ASSISTANT_PAGES, MCP_PATH } from "@fantasmai/contracts";
import { setStringAsync } from "expo-clipboard";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Linking, Modal, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { apiBaseUrl } from "../api";
import { radius, space, useTheme } from "../theme";
import { Card, Chip, PrimaryButton, Row } from "./ui";

const AGENT_PRESET_IDS = ["drama", "season", "storytime", "promo", "recipe"] as const;
type AgentPresetId = (typeof AGENT_PRESET_IDS)[number];

/** Assistants with an app on the phone that can use Fantasmai online. Their names are the same in every language. */
const ASSISTANT_NAMES = { claude: "Claude", chatgpt: "ChatGPT", gemini: "Gemini", grok: "Grok", muse: "Muse" } as const satisfies Record<keyof typeof ASSISTANT_PAGES, string>;
type PhoneAssistant = keyof typeof ASSISTANT_NAMES;

let modalOpen = false;
const modalListeners = new Set<() => void>();

export function openAgentsModal() {
    modalOpen = true;
    modalListeners.forEach((listener) => listener());
}

export function closeAgentsModal() {
    modalOpen = false;
    modalListeners.forEach((listener) => listener());
}

/** Full hosted `/mcp` URL if configured, otherwise empty string. */
export function useMcpUrl(): string {
    try {
        return `${apiBaseUrl()}${MCP_PATH}`;
    } catch {
        return "";
    }
}

/** Connecting, which each assistant wants once and on its website: copies what to paste there and opens the page. */
function ConnectAssistant({ mcpUrl }: { mcpUrl: string }) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const [assistant, setAssistant] = useState<PhoneAssistant>("claude");
    const [opening, setOpening] = useState(false);
    const name = ASSISTANT_NAMES[assistant];

    useEffect(() => {
        if (!opening) return;
        const timer = setTimeout(() => setOpening(false), 2000);
        return () => clearTimeout(timer);
    }, [opening]);

    const copyAndOpen = async () => {
        // Muse takes no address anywhere: it is asked in a chat.
        const copied = await setStringAsync(assistant === "muse" ? t("profile.agents.connect.museMessage", { mcpUrl }) : mcpUrl);
        if (!copied) return;
        setOpening(true);
        await Linking.openURL(ASSISTANT_PAGES[assistant]).catch(() => undefined);
    };

    return (
        <Card>
            <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>
                {t("profile.agents.connect.title")}
            </Text>
            <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("profile.agents.connect.hint")}</Text>
            <Row>
                {(Object.keys(ASSISTANT_NAMES) as PhoneAssistant[]).map((id) => (
                    <Chip key={id} label={ASSISTANT_NAMES[id]} selected={assistant === id} onPress={() => { setAssistant(id); setOpening(false); }} />
                ))}
            </Row>
            <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{t(`profile.agents.connect.steps.${assistant}`)}</Text>
            <Text selectable style={{ color: theme.textMuted, fontSize: 11 }}>{ASSISTANT_PAGES[assistant]}</Text>
            <PrimaryButton
                variant="secondary"
                label={t(opening ? "profile.agents.connect.copied" : "profile.agents.connect.copyAndOpen", { name })}
                onPress={() => void copyAndOpen()}
            />
        </Card>
    );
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
        <View style={{ gap: space.md }}>
            <ConnectAssistant mcpUrl={mcpUrl} />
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
        </View>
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

/** Global AI Agent modal host mounted once in TabsLayout so header pills open it from any tab. */
export function GlobalAgentPromptsModal() {
    const visible = useSyncExternalStore(
        (listener) => {
            modalListeners.add(listener);
            return () => modalListeners.delete(listener);
        },
        () => modalOpen,
    );
    return <AgentPromptsModal visible={visible} onClose={closeAgentsModal} />;
}

/** High-contrast dark obsidian + coral-ember MCP & AI Agent spotlight card for the top of Mobile Home. */
export function AgentSpotlightCard() {
    const { t } = useTranslation("mobile");
    const mcpUrl = useMcpUrl();
    const [preset, setPreset] = useState<AgentPresetId>("drama");
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        if (!copied) return;
        const timer = setTimeout(() => setCopied(false), 2000);
        return () => clearTimeout(timer);
    }, [copied]);

    if (!mcpUrl) return null;

    const promptText = t(`profile.agents.presets.${preset}.prompt`, { mcpUrl });

    return (
        <View style={{
            backgroundColor: "#0e111a",
            borderRadius: radius.lg,
            borderWidth: 1.5,
            borderColor: "#f97316",
            padding: space.lg,
            gap: space.sm,
        }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.xs }}>
                <View style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    backgroundColor: "rgba(249,115,22,0.2)",
                    borderRadius: radius.pill,
                    paddingHorizontal: space.sm,
                    paddingVertical: 4,
                    borderWidth: 1,
                    borderColor: "rgba(251,146,60,0.45)",
                }}>
                    <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: "#10b981" }} />
                    <Text style={{ color: "#fdba74", fontSize: 11, fontWeight: "700", letterSpacing: 0.4 }}>
                        {t("profile.agents.spotlightBadge")}
                    </Text>
                </View>
                <Text numberOfLines={1} style={{ color: "rgba(255,255,255,0.7)", fontSize: 11, fontWeight: "600", flexShrink: 1 }}>
                    Claude · ChatGPT · Gemini
                </Text>
            </View>

            <View style={{ gap: 4 }}>
                <Text style={{ color: "#ffffff", fontSize: 18, fontWeight: "800", letterSpacing: -0.3 }}>
                    {t("profile.agents.spotlightTitle")}
                </Text>
                <Text style={{ color: "rgba(255,255,255,0.76)", fontSize: 13, lineHeight: 18 }}>
                    {t("profile.agents.spotlightSubtitle")}
                </Text>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
                {AGENT_PRESET_IDS.map((id) => {
                    const active = preset === id;
                    return (
                        <Pressable
                            key={id}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            onPress={() => setPreset(id)}
                            style={({ pressed }) => ({
                                borderRadius: radius.pill,
                                paddingHorizontal: space.md,
                                paddingVertical: 7,
                                backgroundColor: active ? "#f97316" : "rgba(255,255,255,0.08)",
                                borderWidth: 1,
                                borderColor: active ? "#f97316" : "rgba(255,255,255,0.16)",
                                opacity: pressed ? 0.78 : 1,
                            })}
                        >
                            <Text style={{ color: "#ffffff", fontSize: 12, fontWeight: active ? "700" : "500" }}>
                                {t(`profile.agents.presets.${id}.label`)}
                            </Text>
                        </Pressable>
                    );
                })}
            </ScrollView>

            <View style={{ flexDirection: "row", gap: space.sm, paddingTop: 2 }}>
                <Pressable
                    accessibilityRole="button"
                    onPress={() => void setStringAsync(promptText).then((ok) => { if (ok) setCopied(true); })}
                    style={({ pressed }) => ({
                        flex: 1,
                        minHeight: 44,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 6,
                        borderRadius: radius.md,
                        backgroundColor: "#f97316",
                        paddingHorizontal: space.md,
                        opacity: pressed ? 0.8 : 1,
                    })}
                >
                    <Ionicons name={copied ? "checkmark" : "copy-outline"} size={16} color="#ffffff" />
                    <Text numberOfLines={1} style={{ color: "#ffffff", fontSize: 14, fontWeight: "700", flexShrink: 1 }}>
                        {t(copied ? "profile.agents.copied" : "profile.agents.copyPrompt")}
                    </Text>
                </Pressable>
                <Pressable
                    accessibilityRole="button"
                    onPress={openAgentsModal}
                    style={({ pressed }) => ({
                        minHeight: 44,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 4,
                        borderRadius: radius.md,
                        backgroundColor: "rgba(255,255,255,0.1)",
                        borderWidth: 1,
                        borderColor: "rgba(255,255,255,0.22)",
                        paddingHorizontal: space.md,
                        opacity: pressed ? 0.78 : 1,
                    })}
                >
                    <Ionicons name="sparkles-outline" size={15} color="#fdba74" />
                    <Text style={{ color: "#ffffff", fontSize: 13, fontWeight: "600" }}>
                        {t("profile.agents.setupMcp")}
                    </Text>
                </Pressable>
            </View>
        </View>
    );
}
