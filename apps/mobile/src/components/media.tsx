import type { Asset } from "@fantasmai/contracts";
import { useMutation } from "@tanstack/react-query";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect } from "react";
import { Image, Platform, Text, useWindowDimensions, View } from "react-native";
import { useTranslation } from "react-i18next";
import { canShareFiles, MediaActionError, saveToDevice, shareAsset } from "../media";
import { radius, space, useTheme } from "../theme";
import { Chip, Row } from "./ui";

/**
 * Plays a clip on a loop, with the platform's own controls. Muted so it may start by itself
 * (browsers block autoplay with sound); clips are made without audio for now.
 */
export function ClipPlayer({ url, aspectRatio, label }: { url: string; aspectRatio: number; label: string }) {
    const theme = useTheme();
    const player = useVideoPlayer(url, (instance) => {
        instance.loop = true;
        instance.muted = true;
    });
    // After the view mounts: on web, play() before then has no <video> element to start.
    useEffect(() => { player.play(); }, [player]);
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
export function AssetPreview({ asset, fallbackAspect = 1 }: { asset: Asset; fallbackAspect?: number }) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const screen = useWindowDimensions();
    const aspectRatio = asset.width && asset.height ? asset.width / asset.height : fallbackAspect;
    const width = Math.min(Math.min(screen.width, 640) - space.lg * 2, screen.height * 0.6 * aspectRatio);
    const label = t(asset.kind === "video" ? "library.videoLabel" : "library.imageLabel", { prompt: asset.prompt ?? "" });
    return <View style={{ width, alignSelf: "center" }}>
        {asset.kind === "video"
            ? <ClipPlayer key={asset.id} url={asset.url} aspectRatio={aspectRatio} label={label} />
            : <Image source={{ uri: asset.url }} accessibilityLabel={label} style={{ width: "100%", aspectRatio, borderRadius: radius.lg, backgroundColor: theme.surfaceMuted }} />}
    </View>;
}

/** Save to Photos (Download on web) and Share, with the outcome announced underneath. */
export function MediaActions({ asset }: { asset: Asset }) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const web = Platform.OS === "web";
    const save = useMutation({ mutationFn: () => saveToDevice(asset) });
    const share = useMutation({ mutationFn: () => shareAsset(asset, t(asset.kind === "video" ? "media.shareVideo" : "media.shareImage")) });
    const error = save.error ?? share.error;
    const code = error instanceof MediaActionError ? error.code : error ? "failed" : undefined;
    const message = code ? t(`media.errors.${code}`) : save.isSuccess ? t(web ? "media.downloaded" : "media.saved") : undefined;
    return <View style={{ gap: space.xs }}>
        <Row style={{ justifyContent: "center" }}>
            <Chip
                icon={web ? "download-outline" : "save-outline"}
                label={save.isPending ? t("media.saving") : t(web ? "media.download" : "media.save")}
                onPress={save.isPending ? undefined : () => { share.reset(); save.mutate(); }}
            />
            {canShareFiles() ? <Chip
                icon="share-outline"
                label={t("common:actions.share")}
                onPress={share.isPending ? undefined : () => { save.reset(); share.mutate(); }}
            /> : null}
        </Row>
        {message ? <Text accessibilityLiveRegion="polite" style={{ color: code ? theme.text : theme.textMuted, fontSize: 13, textAlign: "center" }}>{message}</Text> : null}
    </View>;
}
