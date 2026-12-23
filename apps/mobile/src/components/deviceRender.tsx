import Ionicons from "@expo/vector-icons/Ionicons";
import { formatDate, formatDuration, formatNumber } from "@fantasmai/i18n";
import { useMutation } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ApiClientError, errorCode } from "../api";
import { useAuth } from "../auth";
import { i18n } from "../i18n";
import { cancelActiveDeviceRender, startDeviceRender, uploadLocalRender, useActiveDeviceRender, type DeviceRenderInput } from "../deviceRender/jobs";
import { deleteLocalRender, localRenderFile } from "../deviceRender/localRenders";
import { DeviceRenderError, type DeviceRenderProgress } from "../deviceRender/render";
import type { LocalRender } from "../deviceRender/renderList";
import { MediaActionError, saveFileToPhotos, shareFile } from "../media";
import { radius, space, useTheme } from "../theme";
import { BuyCreditsLink } from "./credits";
import { ClipPlayer } from "./media";
import { Card, Chip, ErrorBanner, PrimaryButton, Row, TextButton, confirmDestructive } from "./ui";

const percent = (locale: string, share: number) => formatNumber(locale, Math.min(1, Math.max(0, share)), { style: "percent", maximumFractionDigits: 0 });
/** A file's size in megabytes, to one decimal. Rounded here and the unit translated: Hermes's Intl on iOS ignores both for units. */
const megabytes = (locale: string, bytes: number) =>
    i18n.t("mobile:deviceRender.megabytes", { value: formatNumber(locale, Math.max(0.1, Math.round(bytes / 100_000) / 10), { maximumFractionDigits: 1 }) });

/** What the render is doing, in words. */
function ProgressText({ state: { phase, progress } }: { state: DeviceRenderProgress }) {
    const { t, i18n } = useTranslation("mobile");
    const theme = useTheme();
    const text = phase === "downloading" ? t("deviceRender.downloading", { percent: percent(i18n.language, progress) })
        : phase === "rendering" ? t("deviceRender.rendering", { percent: percent(i18n.language, progress) })
            : t(`deviceRender.phase.${phase}`);
    return <Text style={{ flex: 1, color: theme.text, fontSize: 15 }}>{text}</Text>;
}

/** A failed render or upload, in words: the engine's reasons, or the API's error codes. */
function DeviceRenderFailure({ error }: { error: unknown }) {
    const { t } = useTranslation(["mobile", "errors"]);
    const theme = useTheme();
    if (error instanceof DeviceRenderError) return <ErrorBanner>{t(`deviceRender.errors.${error.code}`)}</ErrorBanner>;
    const code = errorCode(error);
    const tooLarge = error instanceof ApiClientError && Boolean(error.fields?._?.includes("too_large"));
    return <View style={{ gap: space.xs }}>
        <ErrorBanner>{tooLarge ? t("deviceRender.errors.tooLarge") : t(`errors:${code}`)}</ErrorBanner>
        {code === "INSUFFICIENT_CREDITS" || code === "STORAGE_QUOTA_EXCEEDED" || code === "STORAGE_NEEDS_CREDITS" ? <BuyCreditsLink /> : null}
        {code === "STORAGE_QUOTA_EXCEEDED" ? <Text style={{ color: theme.textMuted, fontSize: 12, textAlign: "center" }}>{t("deviceRender.storageHint")}</Text> : null}
    </View>;
}

/**
 * "Render on this phone": holds the credits, renders here and keeps the video on the phone. While it runs: what it is
 * doing, Cancel, and a reminder to keep the app open (leaving it stops the render, and nothing is charged).
 */
export function DeviceRenderButton({ input, label, disabled, onDone }: {
    input: Omit<DeviceRenderInput, "userId"> | undefined; label: string; disabled?: boolean; onDone?: (render: LocalRender) => void;
}) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const auth = useAuth();
    const active = useActiveDeviceRender();
    const mine = Boolean(input && active?.key === input.key);
    const start = useMutation({
        mutationFn: () => {
            if (!input || auth.status !== "signedIn") throw new ApiClientError("UNAUTHENTICATED", 401);
            return startDeviceRender({ ...input, userId: auth.userId });
        },
        onSuccess: (render) => onDone?.(render),
    });
    const canceled = start.error instanceof DeviceRenderError && start.error.code === "canceled";

    if (mine && active) return <View style={{ gap: space.sm }} accessibilityLiveRegion="polite">
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
            <ActivityIndicator color={theme.text} />
            <ProgressText state={active.progress} />
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{t("deviceRender.keepOpen")}</Text>
        <TextButton label={t("common:actions.cancel")} onPress={cancelActiveDeviceRender} />
    </View>;
    return <View style={{ gap: space.sm }}>
        <PrimaryButton label={label} disabled={disabled || !input || Boolean(active) || start.isPending} onPress={() => start.mutate()} />
        {active && !mine ? <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("deviceRender.otherRunning")}</Text> : null}
        {canceled ? <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("deviceRender.errors.canceled")}</Text>
            : start.error ? <DeviceRenderFailure error={start.error} /> : null}
    </View>;
}

/**
 * A video this phone rendered: it plays from the phone, with Save to Photos, Share, Upload to Library (once; it then
 * counts against the account's storage) and Delete from phone.
 */
export function LocalRenderVideo({ render, aspectRatio, label, overlay }: { render: LocalRender; aspectRatio: number; label: string; overlay?: ReactNode }) {
    const { t, i18n } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const auth = useAuth();
    const userId = auth.status === "signedIn" ? auth.userId : undefined;
    const file = localRenderFile(render);
    const [sent, setSent] = useState(0);
    const save = useMutation({ mutationFn: () => saveFileToPhotos(file) });
    const share = useMutation({ mutationFn: () => shareFile(file, "video/mp4", t("media.shareVideo")) });
    const upload = useMutation({
        mutationFn: () => {
            if (!userId) throw new ApiClientError("UNAUTHENTICATED", 401);
            setSent(0);
            return uploadLocalRender(userId, render, setSent);
        },
    });
    const remove = () => confirmDestructive(t("deviceRender.deleteTitle"), t(render.uploadedAssetId ? "deviceRender.deleteBodyUploaded" : "deviceRender.deleteBody"),
        t("common:actions.delete"), () => { if (userId) void deleteLocalRender(userId, render); });
    const mediaError = save.error ?? share.error;
    const mediaCode = mediaError instanceof MediaActionError ? mediaError.code : mediaError ? "failed" : undefined;
    const ratio = render.width && render.height ? render.width / render.height : aspectRatio;
    const details = [t("deviceRender.onThisPhone"), formatDuration(render.durationSec), megabytes(i18n.language, render.bytes)].join(" · ");

    return <View style={{ gap: space.sm }}>
        <View style={{ width: ratio < 1 ? "60%" : "100%", alignSelf: "center", position: "relative" }}>
            <ClipPlayer key={render.id} url={file.uri} aspectRatio={ratio} label={label} sound />
            {overlay}
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{details}</Text>
        <Row style={{ justifyContent: "center" }}>
            <Chip icon="save-outline" label={save.isPending ? t("media.saving") : t("media.save")} onPress={save.isPending ? undefined : () => { share.reset(); save.mutate(); }} />
            <Chip icon="share-outline" label={t("common:actions.share")} onPress={share.isPending ? undefined : () => { save.reset(); share.mutate(); }} />
            {render.uploadedAssetId ? <Chip icon="cloud-done-outline" label={t("deviceRender.inLibrary")} selected />
                : <Chip icon="cloud-upload-outline" label={upload.isPending ? t("deviceRender.uploading", { percent: percent(i18n.language, sent) }) : t("deviceRender.upload")}
                    onPress={upload.isPending ? undefined : () => upload.mutate()} />}
            <Chip icon="trash-outline" label={t("deviceRender.delete")} onPress={upload.isPending ? undefined : remove} />
        </Row>
        {!render.uploadedAssetId && !upload.isPending ? <Text style={{ color: theme.textMuted, fontSize: 12, lineHeight: 17, textAlign: "center" }}>{t("deviceRender.uploadHint")}</Text> : null}
        {upload.error ? <DeviceRenderFailure error={upload.error} /> : null}
        {mediaCode ? <ErrorBanner>{t(`media.errors.${mediaCode}`)}</ErrorBanner>
            : save.isSuccess ? <Text accessibilityLiveRegion="polite" style={{ color: theme.text, fontSize: 14, textAlign: "center" }}>{t("media.saved")}</Text> : null}
    </View>;
}

/** A render on this phone in the Library's "On this phone" list: what it is, and opened, its video and actions. */
export function LocalRenderCard({ render }: { render: LocalRender }) {
    const { t, i18n } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const [open, setOpen] = useState(false);
    const title = render.title || t(`deviceRender.kind.${render.kind}`);
    return <Card>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.md, opacity: pressed ? 0.7 : 1 })}>
            <View style={{ width: 44, height: 44, borderRadius: radius.md, backgroundColor: theme.surfaceMuted, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="phone-portrait-outline" size={22} color={theme.textMuted} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={open ? undefined : 1} style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>{title}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                    {[t(`deviceRender.kind.${render.kind}`), formatDuration(render.durationSec), megabytes(i18n.language, render.bytes), formatDate(i18n.language, render.createdAt)].join(" · ")}
                </Text>
                {render.uploadedAssetId ? <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("deviceRender.inLibrary")}</Text> : null}
            </View>
            <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={theme.textMuted} />
        </Pressable>
        {open ? <LocalRenderVideo render={render} aspectRatio={render.width / render.height || 9 / 16} label={title} /> : null}
    </Card>;
}
