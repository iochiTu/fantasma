import { RENDER_MODEL_ID, type Asset } from "@fantasmai/contracts";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useMutation } from "@tanstack/react-query";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect } from "react";
import { Image, Platform, Text, useWindowDimensions, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { canShareFiles, MediaActionError, saveToDevice, shareAsset } from "../media";
import { radius, space, useTheme } from "../theme";
import { Chip, Row } from "./ui";

/** What a screen reader says for an asset. */
export function assetLabel(t: TFunction<"mobile">, asset: Asset): string {
    if (asset.kind === "audio") return t("library.audioLabel");
    return t(asset.kind === "video" ? "library.videoLabel" : "library.imageLabel", { prompt: asset.prompt ?? "" });
}

/**
 * Plays a clip on a loop, with the platform's own controls. Muted so it may start by itself
 * (browsers block autoplay with sound); clips are made without audio for now. With `sound` (an animatic's
 * voice lines), it plays once with sound when the user starts it.
 */
export function ClipPlayer({ url, aspectRatio, label, sound = false }: { url: string; aspectRatio: number; label: string; sound?: boolean }) {
    const theme = useTheme();
    const player = useVideoPlayer(url, (instance) => {
        instance.loop = !sound;
        instance.muted = !sound;
    });
    // Autoplay muted previews everywhere, and play with sound automatically on native (browsers restrict autoplay with sound).
    useEffect(() => {
        if (!sound || Platform.OS !== "web") player.play();
    }, [player, sound]);
    return <VideoView
        player={player}
        nativeControls
        contentFit="contain"
        accessibilityLabel={label}
        style={{ width: "100%", aspectRatio, borderRadius: radius.lg, overflow: "hidden", backgroundColor: theme.surfaceMuted }}
    />;
}

/**
 * An image or a playing clip at its own shape (`fallbackAspect` when the size isn't known), no taller than
 * 60% of the screen so a portrait clip leaves room for what's below it.
 */
export function AssetPreview({ asset, fallbackAspect = 1, sound }: { asset: Asset; fallbackAspect?: number; sound?: boolean }) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const screen = useWindowDimensions();
    const aspectRatio = asset.width && asset.height ? asset.width / asset.height : fallbackAspect;
    const width = Math.min(Math.min(screen.width, 640) - space.lg * 2, screen.height * 0.6 * aspectRatio);
    const label = assetLabel(t, asset);
    const playWithSound = sound ?? asset.modelId === RENDER_MODEL_ID;
    // Audio (music uploaded for renders): a placeholder; it plays from Share for now.
    if (asset.kind === "audio") return <View accessible accessibilityLabel={label} style={{ alignSelf: "stretch", aspectRatio: 2, alignItems: "center", justifyContent: "center", borderRadius: radius.lg, backgroundColor: theme.surfaceMuted }}>
        <Ionicons name="musical-notes-outline" size={48} color={theme.textMuted} />
    </View>;
    return <View style={{ width, alignSelf: "center" }}>
        {asset.kind === "video"
            ? <ClipPlayer key={asset.id} url={asset.url} aspectRatio={aspectRatio} label={label} sound={playWithSound} />
            : <Image source={{ uri: asset.url }} accessibilityLabel={label} style={{ width: "100%", aspectRatio, borderRadius: radius.lg, backgroundColor: theme.surfaceMuted }} />}
        {asset.source === "generated" ? <AiBadge /> : null}
    </View>;
}

/** Marks media the service generated, so it is never mistaken for a photo or footage. */
function AiBadge() {
    const { t } = useTranslation("mobile");
    return <View style={{ pointerEvents: "none", position: "absolute", top: space.sm, left: space.sm, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: space.sm, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: "rgba(0, 0, 0, 0.55)" }}>
        <Ionicons name="sparkles" size={12} color="#ffffff" />
        <Text style={{ color: "#ffffff", fontSize: 12, fontWeight: "600" }}>{t("media.aiLabel")}</Text>
    </View>;
}

/** Save to Photos (Download on web) and Share, with the outcome announced underneath. */
export function MediaActions({ asset }: { asset: Asset }) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const web = Platform.OS === "web";
    const save = useMutation({ mutationFn: () => saveToDevice(asset) });
    const share = useMutation({ mutationFn: () => shareAsset(asset, t(asset.kind === "video" ? "media.shareVideo" : asset.kind === "audio" ? "media.shareAudio" : "media.shareImage")) });
    // Photos takes images and videos only; audio can still be downloaded (web) or shared.
    const canSave = web || asset.kind !== "audio";
    const error = save.error ?? share.error;
    const code = error instanceof MediaActionError ? error.code : error ? "failed" : undefined;
    const message = code ? t(`media.errors.${code}`) : save.isSuccess ? t(web ? "media.downloaded" : "media.saved") : undefined;
    return <View style={{ gap: space.xs }}>
        <Row style={{ justifyContent: "center" }}>
            {canSave ? <Chip
                icon={web ? "download-outline" : "save-outline"}
                label={save.isPending ? t("media.saving") : t(web ? "media.download" : "media.save")}
                onPress={save.isPending ? undefined : () => { share.reset(); save.mutate(); }}
            /> : null}
            {canShareFiles() ? <Chip
                icon="share-outline"
                label={t("common:actions.share")}
                onPress={share.isPending ? undefined : () => { save.reset(); share.mutate(); }}
            /> : null}
        </Row>
        {message ? <Text accessibilityLiveRegion="polite" style={{ color: code ? theme.text : theme.textMuted, fontSize: 13, textAlign: "center" }}>{message}</Text> : null}
    </View>;
}
