import Ionicons from "@expo/vector-icons/Ionicons";
import type { ComponentProps, ReactNode, RefObject } from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { radius, space, useTheme } from "../theme";

export type IconName = ComponentProps<typeof Ionicons>["name"];

const CARET_ROOM = 64;

/** What a screen's scroll view lets its page do. */
export type ScreenScroll = { scrollTo: (to: { x?: number; y?: number; animated?: boolean }) => void };

export function Screen({ children, contentStyle, scrollRef }: { children: ReactNode; contentStyle?: StyleProp<ViewStyle>; scrollRef?: RefObject<ScreenScroll | null> }) {
    const theme = useTheme();
    const insets = useSafeAreaInsets();
    // Keeps the focused field above the keyboard. Android draws edge to edge, so the window no longer shrinks for
    // the keyboard and React Native's KeyboardAvoidingView can't tell where the screen is. The offset is measured
    // from the caret, so it leaves room for the rest of a multi-line field too. (The library sees another copy of
    // React's types, so its ref type is never; hence the cast.)
    return <KeyboardAwareScrollView ref={scrollRef as never} bottomOffset={CARET_ROOM} style={{ flex: 1, backgroundColor: theme.background }}
        contentContainerStyle={[styles.screen, { paddingBottom: space.xxl + insets.bottom }, contentStyle]} keyboardShouldPersistTaps="handled">
        {children}
    </KeyboardAwareScrollView>;
}

export function Title({ children }: { children: ReactNode }) {
    const theme = useTheme();
    return <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{children}</Text>;
}

export function SectionLabel({ children }: { children: ReactNode }) {
    const theme = useTheme();
    return <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>{children}</Text>;
}

export function Card({ children, onPress, accessibilityLabel }: { children: ReactNode; onPress?: () => void; accessibilityLabel?: string }) {
    const theme = useTheme();
    const style = [styles.card, { backgroundColor: theme.surface, borderColor: theme.border }];
    if (!onPress) return <View style={style}>{children}</View>;
    return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={({ pressed }) => [style, pressed && { opacity: 0.7 }]}>
        {children}
    </Pressable>;
}

export function Chip({ label, selected, icon, onPress }: { label: string; selected?: boolean; icon?: IconName; onPress?: () => void }) {
    const theme = useTheme();
    const disabled = !onPress;
    return <Pressable accessibilityRole="button" accessibilityState={{ selected: Boolean(selected), disabled }} disabled={disabled} onPress={onPress}
        style={({ pressed }) => [styles.chip, { borderColor: selected ? theme.text : theme.border, backgroundColor: selected ? theme.surfaceMuted : "transparent", opacity: disabled ? 0.45 : pressed ? 0.7 : 1 }]}>
        {icon ? <Ionicons name={icon} size={14} color={theme.text} /> : null}
        <Text style={{ color: theme.text, flexShrink: 1, fontSize: 13, fontWeight: selected ? "600" : "400" }}>{label}</Text>
    </Pressable>;
}

export function PrimaryButton({ label, onPress, disabled, tone }: { label: string; onPress: () => void; disabled?: boolean; tone?: "danger" }) {
    const theme = useTheme();
    return <Pressable accessibilityRole="button" accessibilityState={{ disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress}
        style={({ pressed }) => [styles.primary, { backgroundColor: tone === "danger" ? theme.danger : theme.primary, opacity: disabled ? 0.4 : pressed ? 0.8 : 1 }]}>
        <Text style={{ color: theme.primaryText, fontSize: 16, fontWeight: "600" }}>{label}</Text>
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

export function EmptyState({ icon, title, hint }: { icon: IconName; title: string; hint: string }) {
    const theme = useTheme();
    return <View style={styles.empty}>
        <Ionicons name={icon} size={40} color={theme.textMuted} />
        <Text style={{ color: theme.text, fontSize: 17, fontWeight: "600", textAlign: "center" }}>{title}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 14, textAlign: "center", lineHeight: 20 }}>{hint}</Text>
    </View>;
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
    return <View style={[styles.row, style]}>{children}</View>;
}

const styles = StyleSheet.create({
    screen: { maxWidth: 640, width: "100%", alignSelf: "center", padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
    title: { fontSize: 28, fontWeight: "700", letterSpacing: -0.5 },
    sectionLabel: { fontSize: 13, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.5 },
    card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
    chip: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.xs, borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 6 },
    primary: { borderRadius: radius.md, paddingVertical: 14, alignItems: "center" },
    textButton: { minHeight: 44, justifyContent: "center", paddingVertical: space.sm, alignItems: "center" },
    empty: { alignItems: "center", justifyContent: "center", gap: space.sm, paddingVertical: 64, paddingHorizontal: space.xl },
    row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
