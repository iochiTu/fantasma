import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { SPEECH_VOICES, STORY_LIMITS, storyImageModel, takeIsRunning, type AspectRatio, type Character, type Location, type SpeechVoice, type StoryRecord, type StoryUpdateRequestInput, type Take } from "@fantasmai/contracts";
import { formatDuration, formatList, formatNumber } from "@fantasmai/i18n";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { storyChanged, useAsset, useModels } from "../queries";
import { radius, space, useTheme } from "../theme";
import { Failure, STYLE_PRESETS, StepNav, useFieldStyle } from "./story";
import { RefImages, RefThumb } from "./storyRefs";
import { Card, Chip, PrimaryButton, Row, SectionLabel, TextButton } from "./ui";

const VOICE_KEYS = {
    "calm-woman": "story.voices.calmWoman",
    "wise-woman": "story.voices.wiseWoman",
    "friendly-man": "story.voices.friendlyMan",
    "deep-man": "story.voices.deepMan",
    "patient-man": "story.voices.patientMan",
} as const satisfies Record<SpeechVoice, string>;

type Kind = "character" | "location";
type Item = Character | Location;
type ItemPatch = { description?: string; refAssetIds?: string[]; locked?: boolean; voiceId?: string };

const inputOf = (item: Item) => ({
    id: item.id, name: item.name, description: item.description, refAssetIds: item.refAssetIds,
    ...("voiceId" in item && item.voiceId ? { voiceId: item.voiceId } : {}),
});

/** A PATCH changing one character or location; the rest of the list goes as saved. */
function itemUpdate(story: StoryRecord, kind: Kind, id: string, patch: ItemPatch): StoryUpdateRequestInput {
    const apply = (item: Item) => {
        if (item.id !== id) return inputOf(item);
        const merged = { ...inputOf(item), ...patch };
        if (patch.voiceId === undefined && "voiceId" in patch) delete merged.voiceId;
        return merged;
    };
    return kind === "character" ? { version: story.version, cast: story.cast.map(apply) } : { version: story.version, locations: story.locations.map(apply) };
}

type StyleDraft = { preset: string; palette: string; lighting: string; lens: string; negative: string; refAssetIds: string[] };
const styleOf = (story: StoryRecord): StyleDraft => ({
    preset: story.style.preset, palette: story.style.palette, lighting: story.style.lighting,
    lens: story.style.lens, negative: story.style.negative, refAssetIds: story.style.refAssetIds,
});
const tidyStyle = (style: StyleDraft): StyleDraft => ({
    ...style, palette: style.palette.trim(), lighting: style.lighting.trim(), lens: style.lens.trim(), negative: style.negative.trim(),
});

/** Sheet tile sizes: characters are drawn three times side by side (16:9); places are framed like the story. */
export const TILE: Record<AspectRatio, { width: number; height: number }> = { "16:9": { width: 128, height: 72 }, "9:16": { width: 54, height: 96 }, "1:1": { width: 84, height: 84 } };

/**
 * The Cast & look step (PLAN.md §6.3): the story's style, then a reference sheet for each character and background.
 * The AI draws sheets from the look, the reference images and the style; a sheet tapped becomes one of the reference
 * images, and a lock keeps the look as it is for the keyframes. Every character needs a reference image to go on.
 */
export function CastStep({ story, reload, onBack, onNext }: { story: StoryRecord; reload: () => void; onBack: () => void; onNext: () => void }) {
    const { t, i18n } = useTranslation(["mobile", "common", "story"]);
    const theme = useTheme();
    const field = useFieldStyle();
    const models = useModels();
    const model = storyImageModel(models.data?.models ?? []);
    const price = model?.pricing.unit === "image" ? Math.ceil(model.pricing.credits) : undefined;
    const [style, setStyle] = useState(() => styleOf(story));
    // Another save (a card's, or another device's) leaves an unsaved style alone; a saved style starts it again.
    const savedStyle = JSON.stringify(styleOf(story));
    const [styleBase, setStyleBase] = useState(savedStyle);
    if (styleBase !== savedStyle) {
        setStyleBase(savedStyle);
        setStyle(styleOf(story));
    }
    const [failure, setFailure] = useState<unknown>();
    const saveStyle = useMutation({
        mutationFn: () => api.updateStory(story.id, { version: story.version, style: { ...story.style, ...tidyStyle(style) } }),
        onMutate: () => setFailure(undefined),
        onSuccess: ({ story: saved }) => storyChanged(saved),
        onError: setFailure,
    });
    const styleDirty = JSON.stringify(tidyStyle(style)) !== savedStyle;
    const scenes = [...story.scenes].sort((a, b) => a.order - b.order);
    const scenesAt = (id: string) => scenes.flatMap((scene, index) => (scene.locationId === id ? [index + 1] : []));
    const missing = story.cast.filter((character) => !character.refAssetIds.length);
    const card = (kind: Kind, item: Item, footnote?: string) => <SheetCard key={item.id} story={story} kind={kind} item={item} modelId={model?.id} price={price}
        blocked={styleDirty} footnote={footnote} onFailure={setFailure} />;

    return <>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("story.castLookHint")}</Text>
        <SectionLabel>{t("story.style")}</SectionLabel>
        <Card>
            <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{t("story.styleHint")}</Text>
            <Row>
                {STYLE_PRESETS.map((preset) => <Chip key={preset.value} label={t(`story:stylePresets.${preset.key}`)} selected={style.preset === preset.value}
                    onPress={saveStyle.isPending ? undefined : () => setStyle((current) => ({ ...current, preset: preset.value }))} />)}
            </Row>
            <TextInput value={style.palette} onChangeText={(palette) => setStyle((current) => ({ ...current, palette }))} editable={!saveStyle.isPending} maxLength={300}
                placeholder={t("story.palette")} placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.palette")} style={field} />
            <TextInput value={style.lighting} onChangeText={(lighting) => setStyle((current) => ({ ...current, lighting }))} editable={!saveStyle.isPending} maxLength={300}
                placeholder={t("story.lighting")} placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.lighting")} style={field} />
            <TextInput value={style.lens} onChangeText={(lens) => setStyle((current) => ({ ...current, lens }))} editable={!saveStyle.isPending} maxLength={300}
                placeholder={t("story.lens")} placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.lens")} style={field} />
            <TextInput value={style.negative} onChangeText={(negative) => setStyle((current) => ({ ...current, negative }))} editable={!saveStyle.isPending} maxLength={300}
                placeholder={t("story.negative")} placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.negative")} style={field} />
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.styleImagesHint")}</Text>
            <RefImages ids={style.refAssetIds} onChange={(refAssetIds) => setStyle((current) => ({ ...current, refAssetIds }))} editable={!saveStyle.isPending} />
            {styleDirty ? <>
                <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.saveStyleFirst")}</Text>
                <PrimaryButton label={saveStyle.isPending ? t("common:actions.saving") : t("common:actions.save")} disabled={saveStyle.isPending} onPress={() => saveStyle.mutate()} />
                <TextButton label={t("story.discardChanges")} disabled={saveStyle.isPending} onPress={() => setStyle(styleOf(story))} />
            </> : null}
        </Card>
        <SectionLabel>{t("story.cast")}</SectionLabel>
        {story.cast.length ? story.cast.map((item) => card("character", item))
            : <Card><Text style={{ color: theme.textMuted, fontSize: 14 }}>{t("story.noCast")}</Text></Card>}
        {story.locations.length ? <>
            <SectionLabel>{t("story.backgrounds")}</SectionLabel>
            {story.locations.map((item) => {
                const at = scenesAt(item.id);
                return card("location", item, at.length
                    ? t("story.usedInScenes", { count: at.length, scenes: formatList(i18n.language, at.map((number) => formatNumber(i18n.language, number))) })
                    : t("story.notUsed"));
            })}
        </> : null}
        {failure ? <Failure error={failure} reload={reload} /> : null}
        {missing.length ? <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>
            {t("story.needsImages", { names: formatList(i18n.language, missing.map((character) => character.name)) })}
        </Text> : null}
        <StepNav onBack={onBack} nextLabel={t("common:actions.next")} nextDisabled={styleDirty || missing.length > 0} onNext={onNext} />
    </>;
}

/**
 * One character or background: its look and reference images (saved from the card), the sheets made for it (a tap
 * adds one to the reference images or takes it out, saved at once), Make a sheet, and the lock.
 */
function SheetCard({ story, kind, item, modelId, price, blocked, footnote, onFailure }: {
    story: StoryRecord; kind: Kind; item: Item; modelId?: string; price?: number; blocked: boolean; footnote?: string; onFailure: (error: unknown) => void;
}) {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const field = useFieldStyle();
    const saved = { description: item.description, refAssetIds: item.refAssetIds, voiceId: "voiceId" in item ? item.voiceId : undefined };
    const savedKey = JSON.stringify(saved);
    const [draft, setDraft] = useState(saved);
    const [base, setBase] = useState(savedKey);
    if (base !== savedKey) {
        setBase(savedKey);
        setDraft(saved);
    }
    const [note, setNote] = useState("");
    const edits = { description: draft.description.trim(), refAssetIds: draft.refAssetIds, ...(kind === "character" ? { voiceId: draft.voiceId } : {}) };
    const dirty = JSON.stringify(edits) !== savedKey;
    const save = useMutation({
        mutationFn: (patch: ItemPatch) => api.updateStory(story.id, itemUpdate(story, kind, item.id, { ...edits, ...patch })),
        onMutate: () => onFailure(undefined),
        onSuccess: ({ story: next }) => storyChanged(next),
        onError: onFailure,
    });
    const generate = useMutation({
        // A sheet is drawn from the saved look, so unsaved changes to it go up first.
        mutationFn: async () => {
            if (dirty) storyChanged((await api.updateStory(story.id, itemUpdate(story, kind, item.id, edits))).story);
            return api.generateSheet(story.id, { target: kind, targetId: item.id, modelId, note: note.trim() || undefined });
        },
        onMutate: () => onFailure(undefined),
        onSuccess: (result) => { storyChanged(result.story, { charged: true }); setNote(""); },
        onError: onFailure,
    });
    const busy = save.isPending || generate.isPending;
    const editable = !busy && !item.locked;
    const full = draft.refAssetIds.length >= STORY_LIMITS.maxRefAssets;
    const toggleTake = (take: Take) => {
        if (!take.assetId) return;
        const used = draft.refAssetIds.includes(take.assetId);
        if (!used && full) return;
        save.mutate({ refAssetIds: used ? draft.refAssetIds.filter((id) => id !== take.assetId) : [...draft.refAssetIds, take.assetId] });
    };
    const tile = TILE[kind === "character" ? "16:9" : story.aspect];
    const credits = price === undefined ? undefined : t("common:credits.amount", { count: price });

    return <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            {item.refAssetIds[0] ? <RefThumb assetId={item.refAssetIds[0]} size={44} />
                : <View style={{ width: 44, height: 44, borderRadius: radius.sm, backgroundColor: theme.surfaceMuted, alignItems: "center", justifyContent: "center" }}>
                    <Ionicons name={kind === "character" ? "person-outline" : "image-outline"} size={20} color={theme.textMuted} />
                </View>}
            <Text numberOfLines={1} accessibilityRole="header" style={{ flex: 1, color: theme.text, fontSize: 16, fontWeight: "700" }}>{item.name}</Text>
            {item.locked ? <Ionicons name="lock-closed" size={18} color={theme.text} accessibilityLabel={t("story.locked")} /> : null}
        </View>
        {item.locked ? <>
            {item.description ? <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{item.description}</Text> : null}
            <RefImages ids={item.refAssetIds} onChange={() => undefined} editable={false} />
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.lockedHint")}</Text>
        </> : <>
            <TextInput value={draft.description} onChangeText={(description) => setDraft((current) => ({ ...current, description }))} editable={editable} multiline maxLength={1000}
                placeholder={kind === "character" ? t("story.characterLook") : t("story.backgroundLook")} placeholderTextColor={theme.textMuted}
                accessibilityLabel={kind === "character" ? t("story.characterLook") : t("story.backgroundLook")} style={[field, { minHeight: 60, textAlignVertical: "top" }]} />
            {kind === "character" ? <>
                <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600" }}>{t("story.characterVoice")}</Text>
                <Row>
                    <Chip label={t("story.storyVoiceDefault")} selected={!draft.voiceId}
                        onPress={editable ? () => setDraft((current) => ({ ...current, voiceId: undefined })) : undefined} />
                    {SPEECH_VOICES.map((voice) => <Chip key={voice} label={t(VOICE_KEYS[voice])} selected={draft.voiceId === voice}
                        onPress={editable ? () => setDraft((current) => ({ ...current, voiceId: voice })) : undefined} />)}
                </Row>
            </> : null}
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{kind === "character" ? t("story.characterImagesHint") : t("story.backgroundImagesHint")}</Text>
            <RefImages ids={draft.refAssetIds} onChange={(refAssetIds) => setDraft((current) => ({ ...current, refAssetIds }))} editable={editable} />
            {dirty ? <Row style={{ justifyContent: "flex-end" }}>
                <TextButton label={t("story.discardChanges")} disabled={busy} onPress={() => setDraft(saved)} />
                <TextButton label={save.isPending ? t("common:actions.saving") : t("common:actions.save")} disabled={busy} onPress={() => save.mutate({})} />
            </Row> : null}
        </>}
        <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600", paddingTop: space.xs }}>{t("story.sheets")}</Text>
        {item.takes.length ? <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingTop: 6, paddingRight: space.sm }}>
                {item.takes.map((take) => <TakeTile key={take.id} take={take} size={tile} disabled={!editable || (!take.selected && full)} onPress={() => toggleTake(take)} />)}
            </ScrollView>
            {item.locked ? null : <Text style={{ color: theme.textMuted, fontSize: 13 }}>{full ? t("story.refsFull", { max: STORY_LIMITS.maxRefAssets }) : t("story.sheetsHint")}</Text>}
        </> : <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.noSheets")}</Text>}
        {item.locked ? null : <>
            <TextInput value={note} onChangeText={setNote} editable={editable} maxLength={STORY_LIMITS.noteChars} placeholder={t("story.shotNote")}
                placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.shotNote")} style={field} />
            <PrimaryButton label={generate.isPending ? t("story.startingSheet") : credits ? t("story.makeSheet", { credits }) : t("story.makeSheetPlain")}
                disabled={!editable || blocked || !modelId} onPress={() => generate.mutate()} />
            {!modelId ? <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("errors:MODEL_UNAVAILABLE")}</Text> : null}
        </>}
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
            <Text style={{ flex: 1, color: theme.textMuted, fontSize: 13 }}>{footnote ?? ""}</Text>
            <Chip icon={item.locked ? "lock-open-outline" : "lock-closed-outline"} label={item.locked ? t("story.unlock") : t("story.lock")}
                onPress={busy || (!item.locked && !draft.refAssetIds.length) ? undefined : () => save.mutate({ locked: !item.locked })} />
        </View>
    </Card>;
}

/**
 * A sheet or keyframe: its image once made (outlined when it is used: a reference image, or the shot's keyframe), a
 * spinner while it is being made.
 */
export function TakeTile({ take, size, disabled, onPress, kind = "sheet" }: {
    take: Take; size: { width: number; height: number }; disabled: boolean; onPress: () => void; kind?: "sheet" | "keyframe" | "clip";
}) {
    const { t } = useTranslation("mobile");
    const theme = useTheme();
    const asset = useAsset(take.assetId ?? "").data?.asset;
    const running = takeIsRunning(take);
    const failed = take.status === "failed" || take.status === "canceled";
    const label = running ? t("story.sheetRunning") : failed ? t("story.sheetFailed")
        : kind === "keyframe" ? (take.selected ? t("story.keyframeUsed") : t("story.keyframeUnused"))
            : kind === "clip" ? (take.selected ? t("story.clipUsed") : t("story.clipUnused"))
            : take.selected ? t("story.sheetUsed") : t("story.sheetUnused");
    return <View style={{ gap: 4, alignItems: "center" }}>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: take.selected, disabled: disabled || !take.assetId }} accessibilityLabel={label}
            disabled={disabled || !take.assetId} onPress={onPress}
            style={({ pressed }) => ({ ...size, borderRadius: radius.sm, overflow: "hidden", backgroundColor: theme.surfaceMuted, alignItems: "center", justifyContent: "center",
                borderWidth: 3, borderColor: take.selected ? theme.accentStory : "transparent", opacity: pressed ? 0.7 : 1 })}>
            {asset?.kind === "video" ? <>
                {asset.thumbnailUrl ? <Image source={{ uri: asset.thumbnailUrl }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : null}
                <Ionicons name="play-circle" size={26} color={asset.thumbnailUrl ? "rgba(255,255,255,0.9)" : theme.textMuted} style={asset.thumbnailUrl ? { position: "absolute" } : undefined} />
                {asset.durationSec ? <Text style={{ position: "absolute", left: 4, bottom: 3, color: asset.thumbnailUrl ? "#ffffff" : theme.textMuted, backgroundColor: asset.thumbnailUrl ? "rgba(0,0,0,0.55)" : undefined, paddingHorizontal: asset.thumbnailUrl ? 4 : 0, borderRadius: 4, fontSize: 11, fontVariant: ["tabular-nums"] }}>{formatDuration(asset.durationSec)}</Text> : null}
            </> : asset ? <Image source={{ uri: asset.thumbnailUrl ?? asset.url }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
                : running ? <ActivityIndicator color={theme.text} /> : failed ? <Ionicons name="alert-circle-outline" size={22} color={theme.textMuted} /> : null}
            {take.selected ? <View style={{ position: "absolute", top: 3, right: 3, width: 20, height: 20, borderRadius: 10, backgroundColor: theme.accentStory, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="checkmark" size={14} color="#ffffff" />
            </View> : null}
        </Pressable>
        {running || failed ? <Text style={{ color: theme.textMuted, fontSize: 11 }}>{label}</Text> : null}
    </View>;
}
