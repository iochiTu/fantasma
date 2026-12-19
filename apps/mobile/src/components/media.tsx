import { Image } from "expo-image";
import { RENDER_MODEL_ID, type Asset } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useMutation } from "@tanstack/react-query";
import { useVideoPlayer, VideoView } from "expo-video";
import { createAudioPlayer, type AudioStatus } from "expo-audio";
import { useFocusEffect } from "expo-router";
import Animated, { FadeIn, ReduceMotion, useReducedMotion } from "react-native-reanimated";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Platform, Pressable, Text, useWindowDimensions, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { canShareFiles, MediaActionError, saveToDevice, shareAsset } from "../media";
import { useAsset } from "../queries";
import { radius, space, useTheme } from "../theme";
import { Chip, ErrorBanner, Row, TextButton } from "./ui";

/** What a screen reader says for an asset. */
export function assetLabel(t: TFunction<"mobile">, asset: Asset): string {
    if (asset.kind === "audio") return t("library.audioLabel");
    return t(asset.kind === "video" ? "library.videoLabel" : "library.imageLabel", { prompt: asset.prompt ?? "" });
}

// Only the selected line loads audio, even when every shot in a long story has a player.
let stopPreview: (() => void) | undefined;

export function AudioPlayer({ url, durationSec, label }: { url: string; durationSec?: number; label: string }) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const player = useRef<ReturnType<typeof createAudioPlayer> | null>(null);
    const [status, setStatus] = useState<AudioStatus>();
    const stop = useCallback(() => {
        const audio = player.current;
        player.current = null;
        audio?.remove();
        setStatus(undefined);
        if (stopPreview === stop) stopPreview = undefined;
    }, []);
    useFocusEffect(useCallback(() => stop, [stop]));
    useEffect(() => stop, [stop, url]);
    const toggle = () => {
        if (!player.current || status?.error) {
            stopPreview?.();
            const audio = createAudioPlayer(url);
            player.current = audio;
            stopPreview = stop;
            audio.addListener("playbackStatusUpdate", (next) => {
                if (player.current !== audio) return;
                if (next.didJustFinish) stop();
                else setStatus(next);
            });
        }
        if (player.current.playing) player.current.pause();
        else player.current.play();
    };
    const playing = status?.playing ?? false;
    const position = status?.currentTime ?? 0;
    const total = status?.duration || durationSec || 0;
    const progress = total > 0 ? Math.min(1, Math.max(0, position / total)) : 0;

    return <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: theme.surfaceMuted, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t(playing ? "media.pauseAudio" : "media.playAudio", { label })} onPress={toggle}
            style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, backgroundColor: theme.primary, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.7 : 1 })}>
            <Ionicons name={playing ? "pause" : "play"} size={18} color={theme.primaryText} />
        </Pressable>
        <View style={{ flex: 1, gap: 4 }}>
            <Text numberOfLines={1} style={{ color: theme.text, fontSize: 13, fontWeight: "600" }}>{status?.error ? t("media.playbackFailed") : label}</Text>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: theme.border, overflow: "hidden" }}>
                <View style={{ width: `${Math.round(progress * 100)}%`, height: "100%", backgroundColor: theme.primary }} />
            </View>
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 12, fontVariant: ["tabular-nums"] }}>
            {total > 0 ? `${formatDuration(Math.floor(position))} / ${formatDuration(Math.ceil(total))}` : formatDuration(Math.floor(position))}
        </Text>
    </View>;
}

/** Loads an audio asset by id (hitting the embedded story cache when available) and renders an inline AudioPlayer. */
export function AssetAudioPlayer({ assetId, label }: { assetId: string; label: string }) {
    const theme = useTheme();
    const query = useAsset(assetId);
    const asset = query.data?.asset;
    if (query.isError) return <Chip icon="refresh" label={label} onPress={() => void query.refetch()} />;
    if (!asset) return <ActivityIndicator size="small" color={theme.textMuted} />;
    return <AudioPlayer key={asset.id} url={asset.url} durationSec={asset.durationSec} label={label} />;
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
    const reducedMotion = useReducedMotion();
    useFocusEffect(useCallback(() => {
        if (!reducedMotion && (!sound || Platform.OS !== "web")) player.play();
        return () => player.pause();
    }, [player, reducedMotion, sound]));
    return <VideoView
        player={player}
        nativeControls
        contentFit="contain"
        accessibilityLabel={label}
        style={{ width: "100%", aspectRatio, borderRadius: radius.lg, overflow: "hidden", backgroundColor: theme.surfaceMuted }}
    />;
}

/**
 * An image, a playing clip, or an inline audio player at its own shape (`fallbackAspect` when the size isn't known),
 * no taller than 60% of the screen so a portrait clip leaves room for what's below it.
 */
export function AssetPreview({ asset, fallbackAspect = 1, sound, overlay }: { asset: Asset; fallbackAspect?: number; sound?: boolean; overlay?: ReactNode }) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const screen = useWindowDimensions();
    const aspectRatio = asset.width && asset.height ? asset.width / asset.height : fallbackAspect;
    const width = Math.min(Math.min(screen.width, 640) - space.lg * 2, screen.height * 0.6 * aspectRatio);
    const label = assetLabel(t, asset);
    const playWithSound = sound ?? asset.modelId === RENDER_MODEL_ID;
    if (asset.kind === "audio") return <View style={{ alignSelf: "stretch", gap: space.sm }}>
        <AudioPlayer key={asset.id} url={asset.url} durationSec={asset.durationSec} label={asset.prompt || label} />
    </View>;
    return <View style={{ width, maxWidth: "100%", alignSelf: "center", position: "relative" }}>
        {asset.kind === "video"
            ? <ClipPlayer key={asset.id} url={asset.url} aspectRatio={aspectRatio} label={label} sound={playWithSound} />
            : <Image source={{ uri: asset.url }} accessibilityLabel={label} contentFit="contain" style={{ width: "100%", aspectRatio, borderRadius: radius.lg, backgroundColor: theme.surfaceMuted }} />}
        {asset.source === "generated" ? <AiBadge /> : null}
        {overlay}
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
        {code ? <ErrorBanner>{message}</ErrorBanner> : message ? <Animated.View entering={FadeIn.reduceMotion(ReduceMotion.System)}
            style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, backgroundColor: theme.surfaceMuted, borderRadius: radius.md }}>
            <Ionicons name="checkmark-circle" size={20} color={theme.primary} />
            <Text accessibilityLiveRegion="polite" style={{ color: theme.text, fontSize: 14, flex: 1 }}>{message}</Text>
            <TextButton label={t("common:actions.close")} onPress={() => save.reset()} />
        </Animated.View> : null}
    </View>;
}
