import type { Asset } from "@fantasmai/contracts";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";
import { errorCode } from "../api";
import { useDeleteAsset } from "../queries";
import { useTheme } from "../theme";
import { Card, PrimaryButton, TextButton } from "./ui";

/**
 * "Delete" for a library item: asks once, then deletes it for good and leaves the viewer. Copies already saved
 * to Photos or shared stay where they are. While a job still uses the file the server says so (ASSET_IN_USE).
 */
export function DeleteAsset({ asset }: { asset: Asset }) {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const router = useRouter();
    const [confirming, setConfirming] = useState(false);
    const remove = useDeleteAsset(asset.id);

    if (!confirming) return <TextButton tone="danger" label={t("deleteAsset.open")} onPress={() => setConfirming(true)} />;
    return <Card>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{t(`deleteAsset.title.${asset.kind}`)}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("deleteAsset.hint")}</Text>
        {remove.isError ? <Text accessibilityLiveRegion="polite" style={{ color: theme.danger, fontSize: 14 }}>{t(`errors:${errorCode(remove.error)}`)}</Text> : null}
        <PrimaryButton tone="danger" label={remove.isPending ? t("deleteAsset.deleting") : t("deleteAsset.confirm")} disabled={remove.isPending}
            onPress={() => remove.mutate(undefined, { onSuccess: () => router.canGoBack() ? router.back() : router.replace("/library") })} />
        <TextButton label={t("common:actions.cancel")} disabled={remove.isPending} onPress={() => { setConfirming(false); remove.reset(); }} />
    </Card>;
}
