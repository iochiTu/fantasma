import Ionicons from "@expo/vector-icons/Ionicons";
import {
    SPEECH_VOICES, animaticPlan, fitsServer, shotNeedsVoice, shotVoiceLine, speechCredits, storyVoice, voiceSampleId, takeIsRunning, type ModelCatalogEntry, type Shot, type SpeechVoice, type StoryRecord,
} from "@fantasmai/contracts";
import { formatDuration, formatNumber } from "@fantasmai/i18n";
import { useMutation } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { useLocalRenders } from "../deviceRender/localRenders";
import { latestStoryRender, preferLocalRender } from "../deviceRender/renderList";
import { useDeviceRenderSupport } from "../deviceRender/support";
import { storyChanged, useAsset, useMe } from "../queries";
import { space, useTheme } from "../theme";
import { BuyCreditsLink } from "./credits";
import { DeviceRenderButton, LocalRenderVideo } from "./deviceRender";
import { AssetAudioPlayer, ClipPlayer, MediaActions } from "./media";
import { Failure } from "./story";
import { Card, Chip, PrimaryButton, Row, TextButton } from "./ui";

const VOICE_KEYS = {
    "calm-woman": "story.voices.calmWoman",
    "wise-woman": "story.voices.wiseWoman",
    "friendly-man": "story.voices.friendlyMan",
    "deep-man": "story.voices.deepMan",
    "patient-man": "story.voices.patientMan",
} as const satisfies Record<SpeechVoice, string>;
const RATIO = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1 } as const;

export const needsVoice = shotNeedsVoice;
export const runningVoices = (shots: Shot[]) => shots.reduce((sum, shot) => sum + shot.voiceTakes.filter(takeIsRunning).length, 0);

/** Credits to read these shots' lines, or undefined when the speech model isn't priced per character. */
export function voiceCost(model: ModelCatalogEntry | undefined, shots: Shot[]): number | undefined {
    if (!model) return undefined;
    let total = 0;
    for (const shot of shots) {
        const credits = speechCredits(model, shotVoiceLine(shot));
        if (credits === null) return undefined;
        total += credits;
    }
    return total;
}

/**
 * Voice lines: the story's voice, how many lines are read, and "Read missing lines" with the same confirm and
 * few-at-a-time start as keyframes (the Storyboard's queue starts them).
 */
export function VoiceCard({ story, shots, model, running, waiting, onStart, onStop, onFailure }: {
    story: StoryRecord; shots: Shot[]; model?: ModelCatalogEntry; running: number; waiting: number;
    onStart: (shotIds: string[]) => void; onStop: () => void; onFailure: (error: unknown) => void;
}) {
    const { t, i18n } = useTranslation(["mobile", "common", "errors"]);
    const theme = useTheme();
    const available = useMe().data?.credits.available;
    const [confirm, setConfirm] = useState(false);
    const number = (value: number) => formatNumber(i18n.language, value);
    const voice = storyVoice(story);
    const sampleId = voiceSampleId(story, voice);
    const lined = shots.filter((shot) => shotVoiceLine(shot));
    const done = lined.filter((shot) => shot.voiceAssetId).length;
    const missing = shots.filter(needsVoice);
    const busy = running > 0 || waiting > 0;
    const credits = voiceCost(model, missing);
    const short = credits !== undefined && available !== undefined && available < credits;
    const pick = useMutation({
        mutationFn: (next: SpeechVoice) => api.updateStory(story.id, { version: story.version, style: { ...story.style, voice: next } }),
        onMutate: () => onFailure(undefined),
        onSuccess: ({ story: next }) => storyChanged(next),
        onError: onFailure,
    });

    return <Card>
        <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>{t("story.voiceTitle")}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("story.voiceHint")}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600" }}>{t("story.voiceLabel")}</Text>
        <Row style={{ flexWrap: "wrap" }}>
            {SPEECH_VOICES.map((id) => <Chip key={id} label={t(VOICE_KEYS[id])} selected={id === voice}
                onPress={() => { if (id !== voice && !pick.isPending && !busy) pick.mutate(id); }} />)}
        </Row>
        {sampleId ? <AssetAudioPlayer assetId={sampleId} label={t(VOICE_KEYS[voice])} /> : null}
        {lined.length ? <Text style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>{t("story.voiceDone", { done: number(done), total: number(lined.length) })}</Text>
            : <Text style={{ color: theme.textMuted, fontSize: 14 }}>{t("story.voiceNone")}</Text>}
        {busy ? <>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
                <ActivityIndicator color={theme.text} />
                <Text style={{ flex: 1, color: theme.textMuted, fontSize: 14 }}>{t("story.voiceProgress", { running: number(running), waiting: number(waiting) })}</Text>
            </View>
            {waiting ? <TextButton label={t("story.stopStarting")} onPress={onStop} /> : null}
        </> : missing.length ? confirm ? <>
            <Text style={{ color: theme.text, fontSize: 15 }}>{t("story.makeVoiceLinesConfirm", { count: missing.length })}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>
                {[credits === undefined ? "" : t("story.makeKeyframesCost", { credits: t("common:credits.amount", { count: credits }) }), t("story.makeKeyframesHint")].filter(Boolean).join(" ")}
            </Text>
            {short ? <>
                <Text style={{ color: theme.danger, fontSize: 13, textAlign: "center" }}>{t("errors:INSUFFICIENT_CREDITS")}</Text>
                <BuyCreditsLink />
            </> : null}
            <PrimaryButton label={t("story.startKeyframes")} disabled={short} onPress={() => { setConfirm(false); onStart(missing.map((shot) => shot.id)); }} />
            <TextButton label={t("common:actions.cancel")} onPress={() => setConfirm(false)} />
        </> : <PrimaryButton label={t("story.makeVoiceLines", { count: missing.length })} disabled={!model} onPress={() => setConfirm(true)} />
            : null}
        {!model ? <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("errors:MODEL_UNAVAILABLE")}</Text> : null}
    </Card>;
}

/** In an open shot card: its line, whether it is read as it is now, and Read it (again). */
export function ShotVoice({ story, shot, model, onFailure }: { story: StoryRecord; shot: Shot; model?: ModelCatalogEntry; onFailure: (error: unknown) => void }) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const line = shotVoiceLine(shot);
    const read = useMutation({
        mutationFn: () => api.generateVoiceLine(story.id, shot.id),
        onMutate: () => onFailure(undefined),
        onSuccess: (result) => storyChanged(result.story, { charged: true }),
        onError: onFailure,
    });
    if (!line) return null;
    const running = shot.voiceTakes.some(takeIsRunning);
    const credits = model ? speechCredits(model, line) : null;
    const amount = credits === null ? undefined : t("common:credits.amount", { count: credits });
    const again = Boolean(shot.voiceAssetId);
    const status = running ? t("story.voiceReading")
        : shot.voiceAssetId ? t("story.voiceReady")
        : shot.voiceTakes.some((take) => take.status === "succeeded") ? t("story.voiceChanged") : t("story.voiceNotYet");
    return <View style={{ gap: space.xs, paddingTop: space.xs }}>
        <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600" }}>{t("story.voiceLine")}</Text>
        <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{line}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
            {running ? <ActivityIndicator size="small" color={theme.textMuted} />
                : <Ionicons name={shot.voiceAssetId ? "checkmark-circle" : "mic-outline"} size={16} color={theme.textMuted} />}
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{status}</Text>
        </View>
        {shot.voiceAssetId ? <AssetAudioPlayer assetId={shot.voiceAssetId} label={t("story.voiceLine")} /> : null}
        <TextButton
            label={read.isPending ? t("story.startingSheet") : amount ? t(again ? "story.readLineAgain" : "story.readLine", { credits: amount }) : t(again ? "story.readLineAgainPlain" : "story.readLinePlain")}
            disabled={read.isPending || running || !model} onPress={() => read.mutate()} />
    </View>;
}

/**
 * The animatic: the whole story as keyframes held for their shots with a slow zoom, voice lines and captions. Made on
 * this phone when it can (kept on the phone until the user uploads it), else on the server, where it also lands in the
 * Library. Priced and planned the same either way (animaticPlan). The newer of the two is shown; one an agent had the
 * user's web app make is only named, since its video is on that computer.
 */
export function AnimaticCard({ story, busy, reload }: { story: StoryRecord; busy: boolean; reload: () => void }) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const plan = animaticPlan(story);
    const take = story.animatic;
    const running = take ? takeIsRunning(take) : false;
    const make = useMutation({
        mutationFn: () => api.renderAnimatic(story.id),
        onSuccess: (result) => storyChanged(result.story, { charged: true }),
    });
    const unvoiced = plan ? Math.max(0, (plan.request.captions?.length ?? 0) - plan.voiced) : 0;
    const local = latestStoryRender(useLocalRenders(), story.id, "animatic");
    const resolution = plan?.request.resolution ?? "720p";
    // Longer than this, only a computer makes it.
    const tooLong = plan !== null && !fitsServer({ durationSec: plan.durationSec, clips: plan.request.clips.length, captions: plan.request.captions?.length });
    const onPhone = useDeviceRenderSupport(plan ? { aspect: story.aspect, resolution, durationSec: plan.durationSec } : undefined);
    // Made on the phone it costs plan.credits, on our servers twice that (plan.serverCredits).
    const credits = plan ? t("common:credits.amount", { count: onPhone === "yes" ? plan.credits : plan.serverCredits }) : undefined;
    const showLocal = preferLocalRender(local, take);
    const again = Boolean(take || local);
    const label = t("story.animaticLabel", { title: story.title || story.idea });

    return <Card>
        <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>{t("story.animaticTitle")}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("story.animaticHint")}</Text>
        {running ? <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
            <ActivityIndicator color={theme.text} />
            <Text style={{ flex: 1, color: theme.textMuted, fontSize: 14 }}>{t("story.animaticRunning")}</Text>
        </View> : showLocal ? <LocalRenderVideo render={showLocal} aspectRatio={RATIO[story.aspect]} label={label} />
            : take?.status === "succeeded" && take.assetId ? <>
            <StoryVideo assetId={take.assetId} aspectRatio={RATIO[story.aspect]} label={label} />
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.animaticSaved")}</Text>
        </> : take?.renderedOn === "device" ? <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{t("story.madeOnComputer")}</Text>
            : take?.status === "failed" ? <Text style={{ color: theme.danger, fontSize: 14 }}>{t("story.animaticFailed")}</Text> : null}
        {plan ? <>
            {plan.skipped ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.animaticSkipped", { count: plan.skipped })}</Text> : null}
            {unvoiced ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.animaticUnvoiced", { count: unvoiced })}</Text> : null}
            {busy && !running ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.animaticWait")}</Text> : null}
            {tooLong ? <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{t("story.needsComputer", { length: formatDuration(plan.durationSec) })}</Text> : null}
        </> : <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.animaticNoKeyframes")}</Text>}
        {onPhone === "yes" ? <DeviceRenderButton
            input={plan ? { key: `story:${story.id}:animatic`, kind: "animatic", storyId: story.id, title: story.title || story.idea, request: plan.request, durationSec: plan.durationSec, resolution } : undefined}
            label={credits ? t(again ? "deviceRender.remakeAnimatic" : "deviceRender.makeAnimatic", { credits }) : t("story.makeAnimaticPlain")}
            disabled={!plan || tooLong || busy || running} />
            : <PrimaryButton
                label={make.isPending ? t("story.startingSheet") : credits ? t(again ? "story.remakeAnimatic" : "story.makeAnimatic", { credits }) : t(again ? "story.remakeAnimaticPlain" : "story.makeAnimaticPlain")}
                disabled={!plan || tooLong || busy || running || make.isPending || onPhone === "checking"} onPress={() => make.mutate()} />}
        {make.error ? <Failure error={make.error} reload={reload} /> : null}
    </Card>;
}

/** A story video (the animatic or the render), with sound and inline Save/Share/Report actions. */
export function StoryVideo({ assetId, aspectRatio, label, overlay }: { assetId: string; aspectRatio: number; label: string; overlay?: ReactNode }) {
    const asset = useAsset(assetId).data?.asset;
    if (!asset) return <ActivityIndicator />;
    return <View style={{ gap: space.sm }}>
        <View style={{ width: aspectRatio < 1 ? "60%" : "100%", alignSelf: "center", position: "relative" }}>
            <ClipPlayer key={asset.id} url={asset.url} aspectRatio={asset.width && asset.height ? asset.width / asset.height : aspectRatio} label={label} sound />
            {overlay}
        </View>
        <MediaActions asset={asset} />
    </View>;
}
