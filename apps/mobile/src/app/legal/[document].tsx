import { LEGAL_DETAILS, LEGAL_SECTIONS, isLegalDocument, legalBlocks } from "@fantasmai/contracts";
import { formatDate } from "@fantasmai/i18n";
import * as Linking from "expo-linking";
import { Stack, useLocalSearchParams } from "expo-router";
import { Fragment } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { EmptyState, Screen } from "../../components/ui";
import { space, useTheme } from "../../theme";

/** The privacy policy or terms of use, from the same text the API serves at /legal/<document>. */
export default function LegalScreen() {
    const { t, i18n } = useTranslation(["legal", "errors"]);
    const theme = useTheme();
    const { document } = useLocalSearchParams<{ document: string }>();
    if (!isLegalDocument(document)) return <Screen><EmptyState icon="document-text-outline" title={t("errors:NOT_FOUND")} hint="" /></Screen>;

    const values = { ...LEGAL_DETAILS, date: formatDate(i18n.language, `${LEGAL_DETAILS.updated}T12:00:00Z`, { dateStyle: "long" }) };
    const text = (key: string) => t(`legal:${key}` as never, values) as string;
    const body = { color: theme.text, fontSize: 15, lineHeight: 22 } as const;
    // The contact address opens the mail app.
    const inline = (value: string) => value.split(LEGAL_DETAILS.email).map((part, index) => <Fragment key={index}>
        {index ? <Text accessibilityRole="link" style={{ color: theme.primary }} onPress={() => void Linking.openURL(`mailto:${LEGAL_DETAILS.email}`)}>{LEGAL_DETAILS.email}</Text> : null}
        {part}
    </Fragment>);

    return <Screen contentStyle={{ gap: space.md }}>
        <Stack.Screen options={{ title: text(`${document}.title`) }} />
        <Text style={{ color: theme.textMuted, fontSize: 13 }}>{text("updated")}</Text>
        <Text style={body}>{inline(text(`${document}.intro`))}</Text>
        {LEGAL_SECTIONS[document].map((key) => <View key={key} style={{ gap: space.sm }}>
            <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 17, fontWeight: "700", marginTop: space.sm }}>{text(`${document}.sections.${key}.title`)}</Text>
            {legalBlocks(text(`${document}.sections.${key}.body`)).map((block, index) => block.kind === "paragraph"
                ? <Text key={index} style={body}>{inline(block.text)}</Text>
                : <View key={index} style={{ gap: space.xs }}>
                    {block.items.map((item) => <View key={item} style={{ flexDirection: "row", gap: space.sm, paddingStart: space.xs }}>
                        <Text style={body}>•</Text>
                        <Text style={[body, { flex: 1 }]}>{inline(item)}</Text>
                    </View>)}
                </View>)}
        </View>)}
    </Screen>;
}
