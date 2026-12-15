import type { Asset } from "@fantasmai/contracts";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { errorCode } from "../api";
import { useDeleteAsset } from "../queries";
import { confirmDestructive, ErrorBanner, TextButton } from "./ui";

/**
 * "Delete" for a library item: asks once, then deletes it for good and leaves the viewer. Copies already saved
 * to Photos or shared stay where they are. While a job still uses the file the server says so (ASSET_IN_USE).
 */
export function DeleteAsset({ asset }: { asset: Asset }) {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const router = useRouter();
    const remove = useDeleteAsset(asset.id);

    return <>
        {remove.isError ? <ErrorBanner>{t(`errors:${errorCode(remove.error)}`)}</ErrorBanner> : null}
        <TextButton tone="danger" disabled={remove.isPending} label={remove.isPending ? t("deleteAsset.deleting") : t("deleteAsset.open")}
            onPress={() => confirmDestructive(t(`deleteAsset.title.${asset.kind}`), t("deleteAsset.hint"), t("deleteAsset.confirm"), () =>
                remove.mutate(undefined, { onSuccess: () => router.canGoBack() ? router.back() : router.replace("/library") }))} />
    </>;
}
