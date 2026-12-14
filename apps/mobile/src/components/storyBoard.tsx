import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { STORY_LIMITS, shotNeedsKeyframe, storyImageModel, storySpeechModel, takeIsRunning, type AspectRatio, type ModelCatalogEntry, type Scene, type Shot, type StoryRecord, type Take } from "@fantasmai/contracts";
import { formatList, formatNumber } from "@fantasmai/i18n";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View, type DimensionValue } from "react-native";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { useAuth } from "../auth";
import { registerForPush } from "../push";
import { storyChanged, useAsset, useMe, useModels } from "../queries";
import { radius, space, useTheme } from "../theme";
import { BuyCreditsLink } from "./credits";
import { Failure, StepNav, useFieldStyle } from "./story";
import { TILE, TakeTile } from "./storyCast";
import { AnimaticCard, ShotVoice, VoiceCard, needsVoice, runningVoices } from "./storyVoice";
import { Card, PrimaryButton, TextButton } from "./ui";

/** The thumbnail on a shot card. */
export const THUMB: Record<AspectRatio, { width: number; height: number }> = { "16:9": { width: 96, height: 54 }, "9:16": { width: 54, height: 96 }, "1:1": { width: 72, height: 72 } };
/** The open shot's keyframe: wide ones fill the card, tall ones stay a reasonable height. */
const PREVIEW_WIDTH: Record<AspectRatio, DimensionValue> = { "16:9": "100%", "9:16": "55%", "1:1": "75%" };
const RATIO: Record<AspectRatio, number> = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1 };

export const byOrder = <T extends { order: number }>(items: T[]) => [...items].sort((a, b) => a.order - b.order);
const runningTakes = (shots: Shot[]) => shots.reduce((sum, shot) => sum + shot.takes.filter(takeIsRunning).length, 0);

/**
 * The Storyboard step (PLAN.md §6.3): every shot gets a keyframe, a still its clip will start from, drawn from the shot,
 * its characters and background (with their locked reference images) and the style; its voiceover and dialogue are read
 * aloud in the story's voice; and the animatic previews it all before any clip is paid for. "Make missing keyframes" and
 * "Read missing lines" start them a few at a time while the screen is open; the newest keyframe of a shot is used until
 * another one is tapped.
 */
export function StoryboardStep({ story, reload, onBack, onNext }: { story: StoryRecord; reload: () => void; onBack: () => void; onNext: () => void }) {
    const { t, i18n } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const auth = useAuth();
    const models = useModels().data?.models ?? [];
    const available = useMe().data?.credits.available;
    const model = storyImageModel(models);
    const speechModel = storySpeechModel(models);
    const price = model?.pricing.unit === "image" ? Math.ceil(model.pricing.credits) : undefined;
    const scenes = byOrder(story.scenes);
    const shots = scenes.flatMap((scene) => byOrder(scene.shots));
    const done = shots.filter((shot) => shot.keyframeAssetId).length;
    const missing = shots.filter(shotNeedsKeyframe);
    const [open, setOpen] = useState<string>();
    const [confirm, setConfirm] = useState(false);
    const [failure, setFailure] = useState<unknown>();

    const keyframeBatch = story.batches.find((batch) => batch.kind === "keyframe" && batch.status === "running");
    const voiceBatch = story.batches.find((batch) => batch.kind === "voice" && batch.status === "running");
    const startBatch = useMutation({
        mutationFn: ({ kind, shotIds, modelId }: { kind: "keyframe" | "voice"; shotIds: string[]; modelId?: string }) =>
            api.startStoryBatch(story.id, { kind, shotIds, modelId, notify: true }),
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
    const totalCost = price === undefined ? undefined : price * missing.length;
    const cost = totalCost === undefined ? undefined : t("common:credits.amount", { count: totalCost });
    const short = totalCost !== undefined && available !== undefined && available < totalCost;
    const keyframesRunning = runningTakes(shots);
    const waitingKeyframes = keyframeBatch ? Math.max(0, keyframeBatch.pending - keyframesRunning) : 0;
    const waitingVoices = voiceBatch ? Math.max(0, voiceBatch.pending - runningVoices(shots)) : 0;
    const busy = Boolean(keyframeBatch) || keyframesRunning > 0;
    const anyBusy = busy || Boolean(voiceBatch) || runningVoices(shots) > 0;

    return <>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("story.storyboardHint")}</Text>
        <Card>
            <Text style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>{t("story.keyframesDone", { done: number(done), total: number(shots.length) })}</Text>
            {busy ? <>
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                    <ActivityIndicator color={theme.text} />
                    <Text style={{ flex: 1, color: theme.textMuted, fontSize: 14 }}>{t("story.keyframesProgress", { running: number(keyframesRunning), waiting: number(waitingKeyframes) })}</Text>
                </View>
                {keyframeBatch ? <TextButton label={t("story.stopStarting")} disabled={cancelBatch.isPending} onPress={() => cancelBatch.mutate(keyframeBatch.id)} /> : null}
            </> : missing.length ? confirm ? <>
                <Text style={{ color: theme.text, fontSize: 15 }}>{t("story.makeKeyframesConfirm", { count: missing.length })}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>
                    {[cost ? t("story.makeKeyframesCost", { credits: cost }) : "", t("story.makeKeyframesHint")].filter(Boolean).join(" ")}
                </Text>
                {short ? <>
                    <Text style={{ color: theme.danger, fontSize: 13, textAlign: "center" }}>{t("errors:INSUFFICIENT_CREDITS")}</Text>
                    <BuyCreditsLink />
                </> : null}
                <PrimaryButton label={t("story.startKeyframes")} disabled={short || startBatch.isPending} onPress={() => { setConfirm(false); startBatch.mutate({ kind: "keyframe", shotIds: missing.map((shot) => shot.id), modelId: model?.id }); }} />
                <TextButton label={t("common:actions.cancel")} onPress={() => setConfirm(false)} />
            </> : <PrimaryButton label={t("story.makeKeyframes", { count: missing.length })} disabled={!model || startBatch.isPending} onPress={() => setConfirm(true)} />
                : null}
            {!model ? <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("errors:MODEL_UNAVAILABLE")}</Text> : null}
        </Card>
        <VoiceCard story={story} shots={shots} model={speechModel} running={runningVoices(shots)} waiting={waitingVoices}
            onStart={(ids) => startBatch.mutate({ kind: "voice", shotIds: ids })} onStop={() => { if (voiceBatch) cancelBatch.mutate(voiceBatch.id); }} onFailure={setFailure} />
        <AnimaticCard story={story} busy={anyBusy} reload={reload} />
        {scenes.map((scene, index) => <SceneShots key={scene.id} story={story} scene={scene} index={index} open={open} onToggle={(id) => setOpen(open === id ? undefined : id)}
            modelId={model?.id} price={price} speechModel={speechModel} onFailure={setFailure} />)}
        {failure ? <Failure error={failure} reload={reload} /> : null}
        {shots.length > done ? <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>
            {t("story.keyframesMissing", { count: shots.length - done })}
        </Text> : null}
        {/* Clips start from keyframes: the next step needs at least one (a shot without is left out of the render). */}
        <StepNav onBack={onBack} nextLabel={t("common:actions.next")} nextDisabled={!done} onNext={onNext} />
    </>;
}

function SceneShots({ story, scene, index, open, onToggle, modelId, price, speechModel, onFailure }: {
    story: StoryRecord; scene: Scene; index: number; open?: string; onToggle: (shotId: string) => void; modelId?: string; price?: number;
    speechModel?: ModelCatalogEntry; onFailure: (error: unknown) => void;
}) {
    const { t } = useTranslation(["mobile", "story"]);
    const theme = useTheme();
    const place = story.locations.find((location) => location.id === scene.locationId);
    const shots = byOrder(scene.shots);
    return <View style={{ gap: space.sm }}>
        <View style={{ paddingTop: space.sm }}>
            <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>
                {[t("story:scene.label", { number: index + 1 }), scene.title].filter(Boolean).join(" · ")}
            </Text>
            {place ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{place.name}</Text> : null}
        </View>
        {shots.length ? shots.map((shot, number) => <ShotCard key={shot.id} story={story} shot={shot} number={number} open={open === shot.id}
            onToggle={() => onToggle(shot.id)} modelId={modelId} price={price} speechModel={speechModel} onFailure={onFailure} />)
            : <Card><Text style={{ color: theme.textMuted, fontSize: 14 }}>{t("story.sceneNoShots")}</Text></Card>}
    </View>;
}

/** A shot: its keyframe, what it shows and who is in it; opened, the keyframes made for it, Make another, and its voice line. */
function ShotCard({ story, shot, number, open, onToggle, modelId, price, speechModel, onFailure }: {
    story: StoryRecord; shot: Shot; number: number; open: boolean; onToggle: () => void; modelId?: string; price?: number;
    speechModel?: ModelCatalogEntry; onFailure: (error: unknown) => void;
}) {
    const { t, i18n } = useTranslation(["mobile", "common", "story"]);
    const theme = useTheme();
    const field = useFieldStyle();
    const [note, setNote] = useState("");
    const pick = useMutation({
        mutationFn: (take: Take) => api.updateShot(story.id, shot.id, { version: story.version, keyframeAssetId: take.assetId! }),
        onMutate: () => onFailure(undefined),
        onSuccess: ({ story: next }) => storyChanged(next),
        onError: onFailure,
    });
    const generate = useMutation({
        mutationFn: () => api.generateKeyframe(story.id, shot.id, { modelId, note: note.trim() || undefined }),
        onMutate: () => onFailure(undefined),
        onSuccess: (result) => { storyChanged(result.story, { charged: true }); setNote(""); },
        onError: onFailure,
    });
    const running = shot.takes.some(takeIsRunning);
    const people = story.cast.filter((character) => shot.characterIds.includes(character.id)).map((character) => character.name);
    const seconds = formatNumber(i18n.language, shot.durationSec, { style: "unit", unit: "second", unitDisplay: "short" });
    const label = t("story:shot.label", { number: number + 1 });
    const credits = price === undefined ? undefined : t("common:credits.amount", { count: price });
    const again = shot.takes.length > 0;

    return <Card>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={label} onPress={onToggle}
            style={({ pressed }) => ({ flexDirection: "row", gap: space.md, alignItems: "center", opacity: pressed ? 0.7 : 1 })}>
            <Keyframe assetId={shot.keyframeAssetId} running={running} size={THUMB[story.aspect]} />
            <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: theme.textMuted, fontSize: 12, fontWeight: "600" }}>{[label, seconds, shot.camera].filter(Boolean).join(" · ")}</Text>
                <Text numberOfLines={open ? undefined : 3} style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{shot.description}</Text>
                {people.length ? <Text style={{ color: theme.textMuted, fontSize: 12 }}>{formatList(i18n.language, people)}</Text> : null}
            </View>
            <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={theme.textMuted} />
        </Pressable>
        {open ? <>
            {shot.keyframeAssetId ? <View style={{ width: PREVIEW_WIDTH[story.aspect], alignSelf: "center", aspectRatio: RATIO[story.aspect] }}>
                <Keyframe assetId={shot.keyframeAssetId} running={false} size={{ width: "100%", height: "100%" }} />
            </View> : null}
            <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600", paddingTop: space.xs }}>{t("story.keyframes")}</Text>
            {again ? <>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingTop: 6, paddingRight: space.sm }}>
                    {shot.takes.map((take) => <TakeTile key={take.id} kind="keyframe" take={take} size={TILE[story.aspect]} disabled={pick.isPending || take.selected}
                        onPress={() => pick.mutate(take)} />)}
                </ScrollView>
                <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.keyframesHint")}</Text>
            </> : <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.noKeyframes")}</Text>}
            <TextInput value={note} onChangeText={setNote} editable={!generate.isPending} maxLength={STORY_LIMITS.noteChars} placeholder={t("story.shotNote")}
                placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.shotNote")} style={field} />
            <PrimaryButton
                label={generate.isPending ? t("story.startingSheet") : credits ? t(again ? "story.makeAnotherKeyframe" : "story.makeKeyframe", { credits }) : t(again ? "story.makeAnotherKeyframePlain" : "story.makeKeyframePlain")}
                disabled={generate.isPending || !modelId} onPress={() => generate.mutate()} />
            <ShotVoice story={story} shot={shot} model={speechModel} onFailure={onFailure} />
        </> : null}
    </Card>;
}

/** A keyframe image, a spinner while the first one is being made, or an empty frame. */
export function Keyframe({ assetId, running, size }: { assetId?: string; running: boolean; size: { width: DimensionValue; height: DimensionValue } }) {
    const theme = useTheme();
    const asset = useAsset(assetId ?? "").data?.asset;
    return <View style={{ ...size, borderRadius: radius.sm, overflow: "hidden", backgroundColor: theme.surfaceMuted, alignItems: "center", justifyContent: "center" }}>
        {asset ? <Image source={{ uri: asset.thumbnailUrl ?? asset.url }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
            : running ? <ActivityIndicator color={theme.text} /> : <Ionicons name="image-outline" size={20} color={theme.textMuted} />}
    </View>;
}
