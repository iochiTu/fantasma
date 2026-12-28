import Ionicons from "@expo/vector-icons/Ionicons";
import {
    MIN_TRIM_SEC, SHOT_TRANSITIONS, STORY_LIMITS, clippableShots, continuesFrom, fitsServer, shotClipCredits, shotClipRunning,
    storyCaptions, storyMinuteCredits, storyMusicVolume, storyRenderPlan, storyVideoModel, takeIsRunning,
    type ModelCatalogEntry, type RenderResolution, type Scene, type Shot, type ShotTransition, type StoryRecord, type Take,
} from "@fantasmai/contracts";
import { formatDuration, formatList, formatNumber } from "@fantasmai/i18n";
import { useMutation } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import { File as LocalFile } from "expo-file-system";
import { useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, Switch, Text, TextInput, View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { useAuth } from "../auth";
import { useLocalRenders } from "../deviceRender/localRenders";
import { latestStoryRender, preferLocalRender } from "../deviceRender/renderList";
import { useDeviceRenderSupport } from "../deviceRender/support";
import { registerForPush } from "../push";
import { storyChanged, useAsset, useMe, useModels } from "../queries";
import { radius, space, useTheme } from "../theme";
import { BuyCreditsLink } from "./credits";
import { DeviceRenderButton, LocalRenderVideo } from "./deviceRender";
import { AssetAudioPlayer, ClipPlayer } from "./media";
import { CaptionStylePreview, MOBILE_CAPTION_PRESETS, MOBILE_CAPTION_PRESET_IDS, MobileSafeZoneOverlay, detectMobileCaptionPreset } from "./safeZone";
import { Failure, StoryStep, useFieldStyle } from "./story";
import { Keyframe, THUMB, byOrder } from "./storyBoard";
import { TILE, TakeTile } from "./storyCast";
import { StoryVideo } from "./storyVoice";
import { Card, Chip, PrimaryButton, Row, TextButton } from "./ui";

const RATIO = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1 } as const;

const runningClips = (shots: Shot[]) => shots.reduce((sum, shot) => sum + shot.clipTakes.filter(takeIsRunning).length, 0);

/** Credits for these shots' clips, or undefined when the model doesn't price them per second. */
function clipsCost(model: ModelCatalogEntry | undefined, shots: Shot[]): number | undefined {
    if (!model) return undefined;
    let total = 0;
    for (const shot of shots) {
        const credits = shotClipCredits(model, shot);
        if (credits === null) return undefined;
        total += credits;
    }
    return total;
}

/**
 * The last step (PLAN.md §6.3): every shot's keyframe is animated into a clip, then the story is rendered from its clips,
 * voice lines and captions. Clips are the costliest part of a story, so "Make missing clips" names its total before
 * anything starts, and starts them a few at a time while the screen is open. A shot uses its newest clip until another
 * is tapped; a shot without a clip shows its keyframe in the render, so a story can be rendered at any point.
 */
export function ClipsStep({ story, reload, onBack, onDone }: { story: StoryRecord; reload: () => void; onBack: () => void; onDone: () => void }) {
    const { t, i18n } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const auth = useAuth();
    const available = useMe().data?.credits.available;
    const model = storyVideoModel(useModels().data?.models ?? []);
    const scenes = byOrder(story.scenes);
    const shots = scenes.flatMap((scene) => byOrder(scene.shots));
    const can = clippableShots(shots);
    const keyed = shots.filter((shot) => can.has(shot.id));
    const done = keyed.filter((shot) => shot.clipAssetId).length;
    /** A shot still to animate: it can be, has no clip, and none is being made. */
    const needsClip = (shot: Shot) => can.has(shot.id) && !shot.clipAssetId && !shotClipRunning(shot);
    const missing = shots.filter(needsClip);
    const [open, setOpen] = useState<string>();
    const [confirm, setConfirm] = useState(false);
    const [failure, setFailure] = useState<unknown>();

    const clipBatch = story.batches.find((batch) => batch.kind === "clip" && batch.status === "running");
    const startBatch = useMutation({
        mutationFn: (shotIds: string[]) => api.startStoryBatch(story.id, { kind: "clip", shotIds, modelId: model?.id, notify: true }),
        onMutate: () => {
            setFailure(undefined);
            if (auth.status === "signedIn") void registerForPush({ account: auth.userId, ask: true });
        },
        onSuccess: ({ story: next }) => storyChanged(next, { charged: true }),
        onError: setFailure,
    });
    const cancelBatch = useMutation({
        mutationFn: (batchId: string) => api.cancelStoryBatch(story.id, batchId),
        onSuccess: ({ story: next }) => storyChanged(next),
        onError: setFailure,
    });

    const number = (value: number) => formatNumber(i18n.language, value);
    const running = runningClips(shots);
    const waitingClips = clipBatch ? Math.max(0, clipBatch.pending - running) : 0;
    const busy = running > 0 || Boolean(clipBatch);
    const credits = clipsCost(model, missing);
    const short = credits !== undefined && available !== undefined && available < credits;
    const seconds = missing.reduce((sum, shot) => sum + shot.durationSec, 0);

    return <StoryStep error={failure} reload={reload} onBack={onBack} nextLabel={t("common:actions.done")} onNext={onDone}>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("story.clipsHint")}</Text>
        <Card>
            <Text style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>{t("story.clipsDone", { done: number(done), total: number(keyed.length) })}</Text>
            {busy ? <>
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                    <ActivityIndicator color={theme.text} />
                    <Text style={{ flex: 1, color: theme.textMuted, fontSize: 14 }}>{t("story.clipsProgress", { running: number(running), waiting: number(waitingClips) })}</Text>
                </View>
                {clipBatch ? <TextButton label={t("story.stopStarting")} disabled={cancelBatch.isPending} onPress={() => cancelBatch.mutate(clipBatch.id)} /> : null}
            </> : missing.length ? confirm ? <>
                <Text style={{ color: theme.text, fontSize: 15 }}>{t("story.makeClipsConfirm", { count: missing.length })}</Text>
                <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>
                    {credits === undefined ? t("story.makeClipsSeconds", { length: formatNumber(i18n.language, seconds, { style: "unit", unit: "second", unitDisplay: "short" }) })
                        : t("story.makeClipsCost", { credits: t("common:credits.amount", { count: credits }) })}
                </Text>
                <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{t("story.makeClipsHint")}</Text>
                {short ? <>
                    <Text style={{ color: theme.danger, fontSize: 13, textAlign: "center" }}>{t("errors:INSUFFICIENT_CREDITS")}</Text>
                    <BuyCreditsLink />
                </> : null}
                <PrimaryButton label={t("story.startClips")} disabled={short || startBatch.isPending} onPress={() => { setConfirm(false); startBatch.mutate(missing.map((shot) => shot.id)); }} />
                <TextButton label={t("common:actions.cancel")} onPress={() => setConfirm(false)} />
            </> : <PrimaryButton label={t("story.makeClips", { count: missing.length })} disabled={!model || startBatch.isPending} onPress={() => setConfirm(true)} />
                : null}
            {shots.length > keyed.length ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.clipsNeedKeyframes", { count: shots.length - keyed.length })}</Text> : null}
            {!model ? <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("errors:MODEL_UNAVAILABLE")}</Text> : null}
        </Card>
        <RenderCard story={story} busy={busy} reload={reload} />
        {scenes.map((scene, index) => <SceneClips key={scene.id} story={story} scene={scene} index={index} open={open} shots={shots}
            onToggle={(id) => setOpen(open === id ? undefined : id)} model={model} onFailure={setFailure} />)}
    </StoryStep>;
}

/**
 * The story render: each shot's clip (or its keyframe, held, while it has none) with its voice line and captions, the
 * story's music under it, at 720p or 1080p. Made on this phone when it can (kept here until the user uploads it), else
 * on the server; the newer of the two is shown. One an agent had the user's web app make is only named: its video is on that
 * computer. Also what the story has cost so far, and per finished minute.
 */
function RenderCard({ story, busy, reload }: { story: StoryRecord; busy: boolean; reload: () => void }) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const [resolution, setResolution] = useState<RenderResolution>("720p");
    const plan = storyRenderPlan(story, resolution);
    const take = story.render;
    const running = take ? takeIsRunning(take) : false;
    const make = useMutation({
        mutationFn: () => api.renderStory(story.id, { resolution }),
        onSuccess: (result) => storyChanged(result.story, { charged: true }),
    });
    const setMusic = useMutation({
        mutationFn: async (picked: DocumentPicker.DocumentPickerAsset | null) => {
            const musicAssetId = picked
                ? (await api.uploadAsset(Platform.OS === "web" && picked.file ? picked.file : await new LocalFile(picked.uri).arrayBuffer())).asset.id
                : undefined;
            const { musicAssetId: _old, ...style } = story.style;
            return api.updateStory(story.id, { version: story.version, style: { ...style, ...(musicAssetId ? { musicAssetId } : {}) } });
        },
        onSuccess: (result) => storyChanged(result.story),
    });
    const updateStyle = useMutation({
        mutationFn: (change: Partial<StoryRecord["style"]>) => api.updateStory(story.id, { version: story.version, style: { ...story.style, ...change } }),
        onSuccess: (result) => storyChanged(result.story),
    });
    const VOLUME_STEPS = [0, 20, 35, 50, 75, 100] as const;
    const currentVolume = Math.round(storyMusicVolume(story) * 100);
    const captionsOn = storyCaptions(story);
    const captionPreset = detectMobileCaptionPreset(story.style.captionStyle);
    const [picking, setPicking] = useState(false);
    const [showSafeZone, setShowSafeZone] = useState(false);
    const pickMusic = async () => {
        setPicking(true);
        try {
            const result = await DocumentPicker.getDocumentAsync({ type: "audio/*", copyToCacheDirectory: true, multiple: false });
            if (!result.canceled && result.assets[0]) setMusic.mutate(result.assets[0]);
        } finally {
            setPicking(false);
        }
    };
    const stills = plan ? plan.request.clips.length - plan.clips : 0;
    const local = latestStoryRender(useLocalRenders(), story.id, "render");
    // Longer than this, only a computer makes it.
    const tooLong = plan !== null && !fitsServer({ durationSec: plan.durationSec, clips: plan.request.clips.length, captions: plan.request.captions?.length });
    const onPhone = useDeviceRenderSupport(plan ? { aspect: story.aspect, resolution, durationSec: plan.durationSec } : undefined);
    // Made on the phone it costs plan.credits, on our servers twice that (plan.serverCredits).
    const credits = plan ? t("common:credits.amount", { count: onPhone === "yes" ? plan.credits : plan.serverCredits }) : undefined;
    const showLocal = preferLocalRender(local, take);
    const again = Boolean(take || local);
    const label = t("story.renderLabel", { title: story.title || story.idea });
    const perMinute = plan ? storyMinuteCredits(story.spentCredits, plan.durationSec) : null;
    const amount = (count: number) => t("common:credits.amount", { count });

    return <Card>
        <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>{t("story.renderTitle")}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("story.renderHint")}</Text>
        {running ? <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
            <ActivityIndicator color={theme.text} />
            <Text style={{ flex: 1, color: theme.textMuted, fontSize: 14 }}>{t("story.renderRunning")}</Text>
        </View> : showLocal ? <>
            {story.aspect === "9:16" ? <Row>
                <Chip icon={showSafeZone ? "checkmark" : "scan-outline"} label={t("shortStory.safeZone")} selected={showSafeZone}
                    onPress={() => setShowSafeZone((value) => !value)} />
            </Row> : null}
            <LocalRenderVideo render={showLocal} aspectRatio={RATIO[story.aspect]} label={label}
                overlay={showSafeZone && story.aspect === "9:16" ? <MobileSafeZoneOverlay /> : undefined} />
        </> : take?.status === "succeeded" && take.assetId ? <>
            {story.aspect === "9:16" ? <Row>
                <Chip icon={showSafeZone ? "checkmark" : "scan-outline"} label={t("shortStory.safeZone")} selected={showSafeZone}
                    onPress={() => setShowSafeZone((value) => !value)} />
            </Row> : null}
            <StoryVideo assetId={take.assetId} aspectRatio={RATIO[story.aspect]} label={label}
                overlay={showSafeZone && story.aspect === "9:16" ? <MobileSafeZoneOverlay /> : undefined} />
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.animaticSaved")}</Text>
        </> : take?.renderedOn === "device" ? <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("story.madeOnComputer")}</Text>
            : take?.status === "failed" ? <Text style={{ color: theme.danger, fontSize: 14 }}>{t("story.renderFailed")}</Text> : null}
        <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600", paddingTop: space.xs }}>{t("story.music")}</Text>
        <Row>
            {story.style.musicAssetId
                ? <Chip icon="close" label={setMusic.isPending ? t("story.musicSaving") : t("story.musicOn")} selected
                    onPress={setMusic.isPending ? undefined : () => setMusic.mutate(null)} />
                : <Chip icon="musical-notes-outline" label={setMusic.isPending ? t("story.musicSaving") : t("story.addMusic")}
                    onPress={setMusic.isPending || picking ? undefined : () => void pickMusic()} />}
        </Row>
        <Text style={{ color: theme.textMuted, fontSize: 12, lineHeight: 17 }}>{t("story.musicHint")}</Text>
        {story.style.musicAssetId ? <>
            <AssetAudioPlayer assetId={story.style.musicAssetId} label={t("story.music")} />
            <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600", paddingTop: space.xs }}>{t("story.musicVolume")}</Text>
            <Row>
                {VOLUME_STEPS.map((pct) => <Chip key={pct} label={`${pct}%`} selected={Math.abs(currentVolume - pct) <= 5}
                    onPress={updateStyle.isPending ? undefined : () => updateStyle.mutate({ musicVolume: pct / 100 })} />)}
            </Row>
        </> : null}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: space.xs }}>
            <Text style={{ color: theme.text, fontSize: 14, fontWeight: "600" }}>{t("story.captions")}</Text>
            <Switch value={captionsOn} disabled={updateStyle.isPending} onValueChange={(captions) => updateStyle.mutate({ captions })}
                accessibilityLabel={t("story.captions")} />
        </View>
        {captionsOn ? <>
            <Row>
                {MOBILE_CAPTION_PRESET_IDS.map((presetId) => (
                    <Chip key={presetId} label={t(`shortStory.caption_${presetId}`)} selected={captionPreset === presetId}
                        onPress={updateStyle.isPending ? undefined : () => updateStyle.mutate({ captionStyle: MOBILE_CAPTION_PRESETS[presetId] })} />
                ))}
            </Row>
            <CaptionStylePreview preset={captionPreset} />
        </> : null}
        {setMusic.error ? <Failure error={setMusic.error} reload={reload} /> : null}
        {updateStyle.error ? <Failure error={updateStyle.error} reload={reload} /> : null}
        <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600", paddingTop: space.xs }}>{t("story.quality")}</Text>
        <Row>
            {(["720p", "1080p"] as const).map((value) => <Chip key={value} label={t(`story.quality_${value}`)} selected={resolution === value}
                onPress={() => setResolution(value)} />)}
        </Row>
        {plan ? <>
            {stills ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.renderStills", { count: stills })}</Text> : null}
            {plan.skipped ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.animaticSkipped", { count: plan.skipped })}</Text> : null}
            {plan.hidden ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.hiddenCount", { count: plan.hidden })}</Text> : null}
            {busy && !running ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.renderWait")}</Text> : null}
            {tooLong ? <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{t("story.needsComputer", { length: formatDuration(plan.durationSec) })}</Text> : null}
        </> : <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.animaticNoKeyframes")}</Text>}
        {onPhone === "yes" ? <DeviceRenderButton
            input={plan ? { key: `story:${story.id}:render`, kind: "render", storyId: story.id, title: story.title || story.idea, request: plan.request, durationSec: plan.durationSec, resolution } : undefined}
            label={credits ? t(again ? "deviceRender.renderAgain" : "deviceRender.renderStory", { credits }) : t("story.renderStoryPlain")}
            disabled={!plan || tooLong || busy || running} />
            : <PrimaryButton
                label={make.isPending ? t("story.startingSheet") : credits ? t(again ? "story.renderAgain" : "story.renderStory", { credits }) : t(again ? "story.renderAgainPlain" : "story.renderStoryPlain")}
                disabled={!plan || tooLong || busy || running || make.isPending || onPhone === "checking"} onPress={() => make.mutate()} />}
        {make.error ? <Failure error={make.error} reload={reload} /> : null}
        {story.spentCredits > 0 ? <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>
            {perMinute === null ? t("story.costSoFar", { credits: amount(story.spentCredits) })
                : t("story.costPerMinute", { credits: amount(story.spentCredits), perMinute: amount(perMinute) })}
        </Text> : null}
    </Card>;
}

function SceneClips({ story, scene, index, open, shots: all, onToggle, model, onFailure }: {
    story: StoryRecord; scene: Scene; index: number; open?: string; shots: Shot[]; onToggle: (shotId: string) => void; model?: ModelCatalogEntry;
    onFailure: (error: unknown) => void;
}) {
    const { t } = useTranslation(["mobile", "story"]);
    const theme = useTheme();
    const shots = byOrder(scene.shots);
    if (!shots.length) return null;
    return <View style={{ gap: space.sm }}>
        <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 16, fontWeight: "700", paddingTop: space.sm }}>
            {[t("story:scene.label", { number: index + 1 }), scene.title].filter(Boolean).join(" · ")}
        </Text>
        {shots.map((shot, number) => <ShotClip key={shot.id} story={story} shot={shot} number={number} open={open === shot.id} previous={continuesFrom(all, shot)}
            onToggle={() => onToggle(shot.id)} model={model} onFailure={onFailure} />)}
    </View>;
}

/** A shot: its keyframe and whether it has a clip; opened, the clip playing, the clips made for it, and Make another. */
function ShotClip({ story, shot, number, open, previous, onToggle, model, onFailure }: {
    story: StoryRecord; shot: Shot; number: number; open: boolean; previous?: Shot; onToggle: () => void; model?: ModelCatalogEntry; onFailure: (error: unknown) => void;
}) {
    const { t, i18n } = useTranslation(["mobile", "common", "story"]);
    const theme = useTheme();
    const field = useFieldStyle();
    const [note, setNote] = useState("");
    const pick = useMutation({
        mutationFn: (take: Take) => api.updateShot(story.id, shot.id, { version: story.version, clipAssetId: take.assetId! }),
        onMutate: () => onFailure(undefined),
        onSuccess: ({ story: next }) => storyChanged(next),
        onError: onFailure,
    });
    const patchShot = useMutation({
        mutationFn: (body: { transition?: ShotTransition; clipTrim?: { startSec: number; endSec: number } | null; hidden?: boolean }) =>
            api.updateShot(story.id, shot.id, { version: story.version, ...body }),
        onMutate: () => onFailure(undefined),
        onSuccess: ({ story: next }) => storyChanged(next),
        onError: onFailure,
    });
    const generate = useMutation({
        mutationFn: () => api.generateClip(story.id, shot.id, { modelId: model?.id, note: note.trim() || undefined }),
        onMutate: () => onFailure(undefined),
        onSuccess: (result) => { storyChanged(result.story, { charged: true }); setNote(""); },
        onError: onFailure,
    });
    const clipLen = shot.clipSec ?? 0;
    const savedStart = shot.clipTrim?.startSec ?? 0;
    const savedEnd = shot.clipTrim?.endSec ?? clipLen;
    const [trimStart, setTrimStart] = useState(savedStart);
    const [trimEnd, setTrimEnd] = useState(savedEnd);
    const trimKey = `${shot.clipAssetId ?? ""}:${savedStart}:${savedEnd}:${clipLen}`;
    const [trimBase, setTrimBase] = useState(trimKey);
    if (trimBase !== trimKey) {
        setTrimBase(trimKey);
        setTrimStart(savedStart);
        setTrimEnd(savedEnd);
    }
    const trimChanged = Math.abs(trimStart - savedStart) > 0.01 || Math.abs(trimEnd - savedEnd) > 0.01;
    const effectiveClipSec = shot.clipTrim ? shot.clipTrim.endSec - shot.clipTrim.startSec : clipLen || shot.durationSec;
    const voiceOver = shot.clipAssetId && shot.voiceSec ? shot.voiceSec - effectiveClipSec : 0;
    const stepTrim = (edge: "start" | "end", delta: number) => {
        if (edge === "start") {
            const next = Math.round(Math.max(0, Math.min(trimEnd - MIN_TRIM_SEC, trimStart + delta)) * 10) / 10;
            setTrimStart(next);
        } else {
            const next = Math.round(Math.min(clipLen, Math.max(trimStart + MIN_TRIM_SEC, trimEnd + delta)) * 10) / 10;
            setTrimEnd(next);
        }
    };
    const secLabel = (val: number) => formatNumber(i18n.language, val, { style: "unit", unit: "second", unitDisplay: "short", minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const running = shot.clipTakes.some(takeIsRunning);
    const label = t("story:shot.label", { number: number + 1 });
    const seconds = formatNumber(i18n.language, shot.durationSec, { style: "unit", unit: "second", unitDisplay: "short" });
    const people = story.cast.filter((character) => shot.characterIds.includes(character.id)).map((character) => character.name);
    const price = model ? shotClipCredits(model, shot) : null;
    const credits = price === null ? undefined : t("common:credits.amount", { count: price });
    // A "continue" shot starts from the end of the clip before it, so it needs no keyframe of its own once that clip exists.
    const startable = Boolean(shot.keyframeAssetId || previous?.clipAssetId);
    const status = running ? t("story.clipRunning") : shot.clipAssetId ? t("story.clipReady")
        : startable ? t("story.clipNotYet") : previous ? t("story.clipWaitsForPrevious") : t("story.clipNoKeyframe");
    const again = shot.clipTakes.length > 0;

    return <Card>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={onToggle}
            style={({ pressed }) => ({ flexDirection: "row", gap: space.md, alignItems: "center", opacity: pressed ? 0.7 : shot.hidden ? 0.55 : 1 })}>
            <View>
                <Keyframe assetId={shot.keyframeAssetId ?? shot.clipAssetId} running={false} size={THUMB[story.aspect]} />
                {shot.clipAssetId || running ? <View style={{ position: "absolute", right: 3, bottom: 3, width: 22, height: 22, borderRadius: 11, backgroundColor: "rgba(0, 0, 0, 0.55)", alignItems: "center", justifyContent: "center" }}>
                    {running ? <ActivityIndicator size="small" color="#ffffff" /> : <Ionicons name="play" size={12} color="#ffffff" />}
                </View> : null}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, flexWrap: "wrap" }}>
                    <Text style={{ color: theme.textMuted, fontSize: 12, fontWeight: "600" }}>{[label, seconds, shot.camera].filter(Boolean).join(" · ")}</Text>
                    {shot.hidden ? <View style={{ backgroundColor: theme.surfaceMuted, paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.sm }}>
                        <Text style={{ color: theme.textMuted, fontSize: 11, fontWeight: "600" }}>{t("story.leftOutBadge")}</Text>
                    </View> : null}
                </View>
                <Text numberOfLines={open ? undefined : 2} style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{shot.description}</Text>
                {people.length ? <Text style={{ color: theme.textMuted, fontSize: 12 }}>{formatList(i18n.language, people)}</Text> : null}
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>{status}</Text>
                {voiceOver > 0.05 ? <Text style={{ color: theme.danger, fontSize: 12 }}>{t("story.lineCut", { seconds: secLabel(voiceOver) })}</Text> : null}
                {previous ? <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("story.clipContinues")}</Text> : null}
            </View>
            <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={theme.textMuted} />
        </Pressable>
        {open ? <Animated.View entering={FadeIn.reduceMotion(ReduceMotion.System)} style={{ gap: space.sm }}>
            {shot.clipAssetId ? <ShotClipPlayer assetId={shot.clipAssetId} aspect={RATIO[story.aspect]} label={t("story.clipLabel", { shot: label })} /> : null}
            {shot.clipAssetId && clipLen > MIN_TRIM_SEC ? <View style={{ gap: space.xs, paddingTop: space.xs }}>
                <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600" }}>{t("story.trimTitle")}</Text>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm }}>
                    <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.trimStart")}: {secLabel(trimStart)}</Text>
                    <Row>
                        <Chip label="-0.5s" onPress={patchShot.isPending ? undefined : () => stepTrim("start", -0.5)} />
                        <Chip label="+0.5s" onPress={patchShot.isPending ? undefined : () => stepTrim("start", 0.5)} />
                    </Row>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm }}>
                    <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.trimEnd")}: {secLabel(trimEnd)}</Text>
                    <Row>
                        <Chip label="-0.5s" onPress={patchShot.isPending ? undefined : () => stepTrim("end", -0.5)} />
                        <Chip label="+0.5s" onPress={patchShot.isPending ? undefined : () => stepTrim("end", 0.5)} />
                    </Row>
                </View>
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("story.trimKept", { kept: secLabel(trimEnd - trimStart), length: secLabel(clipLen) })}</Text>
                <Row>
                    {trimChanged ? <Chip label={t("story.saveTrim")} selected onPress={patchShot.isPending ? undefined : () => patchShot.mutate({
                        clipTrim: trimStart <= 0.05 && trimEnd >= clipLen - 0.05 ? null : { startSec: trimStart, endSec: trimEnd },
                    })} /> : null}
                    {shot.clipTrim ? <Chip label={t("story.untrim")} onPress={patchShot.isPending ? undefined : () => patchShot.mutate({ clipTrim: null })} /> : null}
                </Row>
            </View> : null}
            <View style={{ gap: space.xs, paddingTop: space.xs }}>
                <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600" }}>{t("story.transitionInto")}</Text>
                <Row>
                    {SHOT_TRANSITIONS.map((transition) => <Chip key={transition} label={t(`story:transition.${transition}`)} selected={shot.transition === transition}
                        onPress={patchShot.isPending || shot.transition === transition ? undefined : () => patchShot.mutate({ transition })} />)}
                </Row>
                <Row>
                    <Chip icon={shot.hidden ? "eye-outline" : "eye-off-outline"} label={shot.hidden ? t("story.putBack") : t("story.leaveOut")} selected={Boolean(shot.hidden)}
                        onPress={patchShot.isPending ? undefined : () => patchShot.mutate({ hidden: !shot.hidden })} />
                </Row>
            </View>
            <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600", paddingTop: space.xs }}>{t("story.clips")}</Text>
            {again ? <>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingTop: 6, paddingRight: space.sm }}>
                    {shot.clipTakes.map((take) => <TakeTile key={take.id} kind="clip" take={take} size={TILE[story.aspect]} disabled={pick.isPending || take.selected}
                        onPress={() => pick.mutate(take)} />)}
                </ScrollView>
                <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.clipsTakesHint")}</Text>
            </> : <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.noClips")}</Text>}
            {startable ? <>
                <TextInput value={note} onChangeText={setNote} editable={!generate.isPending} maxLength={STORY_LIMITS.noteChars} placeholder={t("story.clipNote")}
                    placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.clipNote")} style={field} />
                <PrimaryButton
                    label={generate.isPending ? t("story.startingSheet") : credits ? t(again ? "story.makeAnotherClip" : "story.makeClip", { credits }) : t(again ? "story.makeAnotherClipPlain" : "story.makeClipPlain")}
                    disabled={generate.isPending || running || !model} onPress={() => generate.mutate()} />
            </> : null}
        </Animated.View> : null}
    </Card>;
}

function ShotClipPlayer({ assetId, aspect, label }: { assetId: string; aspect: number; label: string }) {
    const theme = useTheme();
    const asset = useAsset(assetId).data?.asset;
    // The clip's own shape when known (a model may not make the story's exactly); tall ones stay a reasonable height.
    const ratio = asset?.width && asset.height ? asset.width / asset.height : aspect;
    return <View style={{ width: ratio < 1 ? "55%" : "100%", alignSelf: "center" }}>
        {asset ? <ClipPlayer key={asset.id} url={asset.url} aspectRatio={ratio} label={label} />
            : <View style={{ width: "100%", aspectRatio: aspect, borderRadius: radius.lg, backgroundColor: theme.surfaceMuted, alignItems: "center", justifyContent: "center" }}><ActivityIndicator /></View>}
    </View>;
}
