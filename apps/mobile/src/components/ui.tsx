import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import { useEffect, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import Animated, { cancelAnimation, useReducedMotion, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from "react-native";
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { i18n } from "../i18n";
import { radius, space, useTheme } from "../theme";

export type IconName = ComponentProps<typeof Ionicons>["name"];

const CARET_ROOM = 64;

/** What a screen's scroll view lets its page do. */
export type ScreenScroll = { scrollTo: (to: { x?: number; y?: number; animated?: boolean }) => void };

export function Screen({ children, contentStyle, scrollRef, footer, banner }: { children: ReactNode; footer?: ReactNode; banner?: ReactNode; contentStyle?: StyleProp<ViewStyle>; scrollRef?: RefObject<ScreenScroll | null> }) {
    const theme = useTheme();
    const insets = useSafeAreaInsets();
    const [footerHeight, setFooterHeight] = useState(0);
    // Keeps the focused field above the keyboard. Android draws edge to edge, so the window no longer shrinks for
    // the keyboard and React Native's KeyboardAvoidingView can't tell where the screen is. The offset is measured
    // from the caret, so it leaves room for the rest of a multi-line field too. (The library sees another copy of
    // React's types, so its ref type is never; hence the cast.)
    const body = <KeyboardAwareScrollView ref={scrollRef as never} bottomOffset={CARET_ROOM + (footer ? footerHeight : 0)} style={{ flex: 1, backgroundColor: theme.background }}
        contentContainerStyle={[styles.column, styles.screen, { paddingBottom: footer ? space.lg : space.xxl + insets.bottom }, contentStyle]} keyboardShouldPersistTaps="handled">
        {children}
    </KeyboardAwareScrollView>;
    if (!footer && !banner) return body;
    return <View style={{ flex: 1, backgroundColor: theme.background }}>
        {banner ? <View style={[styles.column, { paddingHorizontal: space.lg, paddingTop: space.sm }]}>{banner}</View> : null}
        {body}
        {footer ? <KeyboardStickyView offset={{ opened: insets.bottom }}
            style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border, backgroundColor: theme.surface, paddingBottom: insets.bottom }}>
            <View onLayout={({ nativeEvent }) => setFooterHeight(nativeEvent.layout.height)}
                style={[styles.column, { paddingHorizontal: space.lg, paddingVertical: space.sm, gap: space.sm }]}>{footer}</View>
        </KeyboardStickyView> : null}
    </View>;
}

export function confirmDestructive(title: string, message: string, confirm: string, onConfirm: () => void) {
    if (Platform.OS === "web") {
        if (typeof window !== "undefined" && window.confirm(message)) onConfirm();
        return;
    }
    Alert.alert(title, message, [
        { text: i18n.t("common:actions.cancel"), style: "cancel" },
        { text: confirm, style: "destructive", onPress: onConfirm },
    ], { cancelable: true });
}

export function ErrorBanner({ children }: { children: ReactNode }) {
    const theme = useTheme();
    return <View accessibilityRole="alert" accessibilityLiveRegion="polite"
        style={{ borderLeftWidth: 3, borderColor: theme.danger, borderRadius: radius.sm, backgroundColor: theme.surfaceMuted, padding: space.md }}>
        <Text style={{ color: theme.danger, fontSize: 14, lineHeight: 20 }}>{children}</Text>
    </View>;
}

export function LoadingCards() {
    const { t } = useTranslation("common");
    const theme = useTheme();
    const reduced = useReducedMotion();
    const opacity = useSharedValue(1);
    useEffect(() => {
        if (reduced) return;
        opacity.value = withRepeat(withTiming(0.45, { duration: 900 }), -1, true);
        return () => cancelAnimation(opacity);
    }, [opacity, reduced]);
    return <Animated.View accessible accessibilityRole="progressbar" accessibilityState={{ busy: true }}
        accessibilityLabel={t("status.loading")} style={{ gap: space.md, opacity }}>
        {[0, 1, 2].map((index) => <View key={index} style={{ padding: space.lg, gap: space.sm, borderRadius: radius.lg, backgroundColor: theme.surface }}>
            <View style={{ height: 16, width: "55%", borderRadius: radius.sm, backgroundColor: theme.border }} />
            <View style={{ height: 12, width: "85%", borderRadius: radius.sm, backgroundColor: theme.border }} />
        </View>)}
    </Animated.View>;
}

export function Title({ children }: { children: ReactNode }) {
    const theme = useTheme();
    return <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{children}</Text>;
}

export function SectionLabel({ children }: { children: ReactNode }) {
    const theme = useTheme();
    return <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>{children}</Text>;
}

export function Card({ children, onPress, selected }: { children: ReactNode; selected?: boolean; onPress?: () => void }) {
    const theme = useTheme();
    const style = [styles.card, { backgroundColor: selected ? theme.selected : theme.surface, borderColor: selected ? theme.primary : theme.border }];
    if (!onPress) return <View style={style}>{children}</View>;
    return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={({ pressed }) => [style, pressed && { opacity: 0.7 }]}>
        {children}
    </Pressable>;
}

export function Chip({ label, selected, icon, onPress, disabled = !onPress }: { label: string; disabled?: boolean; selected?: boolean; icon?: IconName; onPress?: () => void }) {
    const theme = useTheme();
    const color = selected ? theme.primary : theme.text;
    return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: Boolean(selected), disabled }} disabled={disabled} onPress={() => {
            if (selected === false) void Haptics.selectionAsync().catch(() => undefined);
            onPress?.();
        }}
        style={({ pressed }) => [styles.chip, { borderColor: selected ? theme.selected : theme.border, backgroundColor: selected ? theme.selected : "transparent", opacity: disabled ? 0.45 : pressed ? 0.7 : 1 }]}>
        {icon ? <Ionicons name={icon} size={16} color={color} /> : null}
        <Text style={{ color, flexShrink: 1, fontSize: 13, fontWeight: selected ? "600" : "400" }}>{label}</Text>
    </Pressable>;
}

export function PrimaryButton({ label, onPress, disabled, tone, loading, variant = "primary" }: {
    label: string; onPress: () => void; disabled?: boolean; tone?: "danger"; loading?: boolean; variant?: "primary" | "secondary";
}) {
    const theme = useTheme();
    const blocked = Boolean(disabled || loading);
    const backgroundColor = tone === "danger" ? theme.danger : variant === "secondary" ? theme.surfaceMuted : theme.primary;
    const color = variant === "secondary" && !tone ? theme.text : theme.primaryText;
    return <Pressable accessibilityRole="button" accessibilityState={{ disabled: blocked, busy: Boolean(loading) }} disabled={blocked} onPress={onPress}
        style={({ pressed }) => [styles.primary, { backgroundColor, opacity: disabled && !loading ? 0.45 : pressed ? 0.8 : 1 }]}>
        {loading && <ActivityIndicator color={color} />}
        <Text style={{ color, flexShrink: 1, fontSize: 16, fontWeight: "600", textAlign: "center" }}>{label}</Text>
    </Pressable>;
}

/** tone "danger": for actions that destroy something (Delete account). */
export function TextButton({ label, onPress, disabled, tone }: { label: string; onPress: () => void; disabled?: boolean; tone?: "danger" }) {
    const theme = useTheme();
    return <Pressable accessibilityRole="button" accessibilityState={{ disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress}
        style={({ pressed }) => [styles.textButton, { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}>
        <Text style={{ color: tone === "danger" ? theme.danger : theme.primary, fontSize: 15, fontWeight: "600" }}>{label}</Text>
    </Pressable>;
}

export function SearchField({ value, onChange, label, disabled = false }: {
    value: string; onChange: (text: string) => void; label: string; disabled?: boolean;
}) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const [focused, setFocused] = useState(false);
    return <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingLeft: space.md, backgroundColor: theme.surface,
        borderWidth: 1, borderColor: focused ? theme.primary : theme.border, borderRadius: radius.md }}>
        <Ionicons name="search-outline" size={18} color={theme.textMuted} />
        <TextInput value={value} editable={!disabled} onChangeText={onChange} accessibilityLabel={label}
            placeholder={label} placeholderTextColor={theme.textMuted} returnKeyType="search" autoCorrect={false}
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
            style={{ minHeight: 46, flex: 1, fontSize: 16, color: theme.text, paddingVertical: space.sm }} />
        {value ? <Pressable accessibilityRole="button" accessibilityLabel={t("library.clearSearch")} disabled={disabled} onPress={() => onChange("")}
            style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="close-circle" size={19} color={theme.textMuted} />
        </Pressable> : null}
    </View>;
}

export function EmptyState({ icon, title, hint }: { icon: IconName; title: string; hint: string }) {
    const theme = useTheme();
    return <View style={styles.empty}>
        <View style={{ backgroundColor: theme.selected, padding: space.lg, borderRadius: radius.lg, marginBottom: space.sm }}>
            <Ionicons name={icon} size={30} color={theme.primary} />
        </View>
        <Text style={{ color: theme.text, fontSize: 20, fontWeight: "600", letterSpacing: -0.4, textAlign: "center" }}>{title}</Text>
        {hint ? <Text style={{ color: theme.textMuted, fontSize: 14, textAlign: "center", lineHeight: 20 }}>{hint}</Text> : null}
    </View>;
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
    return <View style={[styles.row, style]}>{children}</View>;
}

const styles = StyleSheet.create({
    column: { maxWidth: 640, width: "100%", alignSelf: "center" },
    screen: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
    title: { fontSize: 28, fontWeight: "700", letterSpacing: -0.5 },
    sectionLabel: { fontSize: 13, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.5 },
    card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
    chip: { minHeight: 44, minWidth: 44, flexDirection: "row", alignItems: "center", gap: space.xs, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.sm, paddingVertical: 6 },
    primary: { minHeight: 48, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: space.sm, padding: space.md, borderRadius: radius.md },
    textButton: { minHeight: 44, minWidth: 44, justifyContent: "center", paddingVertical: space.sm, alignItems: "center" },
    empty: { alignItems: "center", justifyContent: "center", gap: space.sm, paddingVertical: 64, paddingHorizontal: space.xl },
    row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
