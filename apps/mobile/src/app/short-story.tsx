import Ionicons from "@expo/vector-icons/Ionicons";
import {
    SHORT_LIMITS, estimateCredits, renderCredits, serverRenderCredits, shortRenderRequest, snapDuration,
    type ApiErrorCode, type GenerationJob, type ModelCatalogEntry, type ShortBatch, type VideoGenerationRequest,
} from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { useMutation } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import { setStringAsync } from "expo-clipboard";
import { File as LocalFile } from "expo-file-system";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ApiClientError, api, errorCode } from "../api";
import { AiConsentGate } from "../components/aiConsent";
import { AssetAudioPlayer, AssetPreview, MediaActions } from "../components/media";
import { DeviceRenderButton, LocalRenderVideo } from "../components/deviceRender";
import { useLocalRenders } from "../deviceRender/localRenders";
import { useDeviceRenderSupport } from "../deviceRender/support";
import { BuyCreditsLink } from "../components/credits";
import { RetentionCheckCard } from "../components/retentionCheck";
import { CaptionStylePreview, MOBILE_CAPTION_PRESETS, MOBILE_CAPTION_PRESET_IDS, MobileSafeZoneOverlay, detectMobileCaptionPreset } from "../components/safeZone";
import { IconButton } from "../components/story";
import { Card, Chip, confirmDestructive, EmptyState, ErrorBanner, PrimaryButton, Row, Screen, SectionLabel, TextButton } from "../components/ui";
import { registerForPush, useWatchedJobs } from "../push";
import { queryClient, queryKeys, useJobs, useMe, useModels, useShortBatches } from "../queries";
import { discardShortStory, newShotId, updateShortStory, updateShot, useShortStory, type ShortStory, type StoryShot } from "../shortStory";
import { radius, space, useTheme } from "../theme";
import { durationsOf } from "../video";

/** Wait before sending a clip batch again after the network or the server failed. */
const RESEND_MS = 5000;

type ShotState = "draft" | "waiting" | "running" | "done" | "failed" | "canceled";

function shotState(shot: StoryShot, jobs: Map<string, GenerationJob>): ShotState {
    if (shot.jobId) {
        const job = jobs.get(shot.jobId);
        if (!job) return "running";
        if (job.status === "succeeded" && job.results[0]) return "done";
        if (job.status === "failed" || job.status === "succeeded") return "failed";
        if (job.status === "canceled") return "canceled";
        return "running";
    }
    if (shot.pendingKey) return "waiting";
    return shot.startError ? "failed" : "draft";
}

const newBatchKey = () => `short_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

/** Shots waiting for the server to start their clip: handed over (batchId) or still to be. */
const waitingShots = (story: ShortStory) => story.shots.filter((shot) => shot.pendingKey && !shot.jobId);

/**
 * What the server's batches say about the shots handed to them: a started clip gives the shot its job, one that
 * couldn't start says why, and a batch the server no longer has gives its shots back to hand over again.
 * Null when nothing changed.
 */
function followBatches(story: ShortStory, batches: Map<string, ShortBatch | null>): ShortStory | null {
    let changed = false;
    const shots = story.shots.map((shot) => {
        if (!shot.batchId || shot.jobId || !batches.has(shot.batchId)) return shot;
        const batch = batches.get(shot.batchId);
        const clip = batch?.clips.find((entry) => entry.key === shot.pendingKey);
        if (!clip) {
            changed = true;
            return { ...shot, batchId: undefined };
        }
        if (clip.jobId) {
            changed = true;
            return { ...shot, jobId: clip.jobId, take: { prompt: shot.prompt.trim(), durationSec: shot.durationSec }, pendingKey: undefined, batchId: undefined, startError: undefined };
        }
        if (clip.status === "failed" || clip.status === "canceled") {
            changed = true;
            return { ...shot, pendingKey: undefined, batchId: undefined, startError: clip.status === "failed" ? clip.errorCode ?? "INTERNAL" : undefined };
        }
        return shot;
    });
    return changed ? { ...story, shots } : null;
}

function clipRequest(story: ShortStory, shot: StoryShot): VideoGenerationRequest {
    return {
        kind: "video", modelId: story.modelId, prompt: shot.prompt.trim(), durationSec: shot.durationSec, resolution: story.resolution,
        aspectRatio: story.aspectRatio, referenceAssetIds: [], generateAudio: false,
    };
}

const isStale = (shot: StoryShot) => Boolean(shot.take && (shot.take.prompt !== shot.prompt.trim() || shot.take.durationSec !== shot.durationSec));

function ShotCard({ story, shot, index, state, job, durations, retakeCost }: {
    story: ShortStory; shot: StoryShot; index: number; state: ShotState; job?: GenerationJob; durations: number[]; retakeCost?: number;
}) {
    const { t, i18n } = useTranslation(["mobile", "common", "story", "errors"]);
    const theme = useTheme();
    const router = useRouter();
    const [showVisual, setShowVisual] = useState(() => !shot.prompt.trim());
    const busy = state === "running" || state === "waiting";
    const clip = state === "done" ? job?.results[0] : undefined;
    const count = story.shots.length;
    const move = (by: number) => updateShortStory((current) => {
        const shots = [...current.shots];
        const [moved] = shots.splice(index, 1);
        shots.splice(index + by, 0, moved);
        return { ...current, shots };
    });
    const seconds = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "short" });
    const input = { color: theme.text, fontSize: 15, backgroundColor: theme.surfaceMuted, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm };

    const statusBadge: { key: "ready" | "making" | "failed" | "draft"; bg: string; fg: string } = state === "done"
        ? { key: "ready", bg: theme.selected, fg: theme.primary }
        : state === "running" || state === "waiting"
            ? { key: "making", bg: theme.surfaceMuted, fg: theme.accentShort }
            : state === "failed"
                ? { key: "failed", bg: theme.surfaceMuted, fg: theme.danger }
                : { key: "draft", bg: theme.surfaceMuted, fg: theme.textMuted };

    return <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space.xs }}>
                <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{t("shortStory.shotLabel", { number: index + 1 })}</Text>
                <View style={{ backgroundColor: statusBadge.bg, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 }}>
                    <Text style={{ color: statusBadge.fg, fontSize: 11, fontWeight: "600" }}>
                        {t(`shortStory.status.${statusBadge.key}`)}
                    </Text>
                </View>
            </View>
            <IconButton icon="chevron-up" label={t("shortStory.moveUp")} disabled={index === 0} onPress={() => move(-1)} />
            <IconButton icon="chevron-down" label={t("shortStory.moveDown")} disabled={index === count - 1} onPress={() => move(1)} />
            <IconButton icon="trash-outline" label={t("shortStory.remove")} disabled={count <= 1 || busy}
                onPress={() => updateShortStory((current) => ({ ...current, shots: current.shots.filter((item) => item.id !== shot.id) }))} />
        </View>
        <View style={{ flexDirection: "row", gap: space.md }}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={clip ? t("shortStory.openClip", { number: index + 1 }) : t(`story:status.${job?.status ?? "queued"}`)}
                disabled={!clip}
                onPress={() => clip && router.push({ pathname: "/asset/[id]", params: { id: clip.id } })}
                style={{ width: 72, aspectRatio: 9 / 16, borderRadius: radius.sm, backgroundColor: theme.surfaceMuted, alignItems: "center", justifyContent: "center", gap: 4 }}
            >
                {state === "running" ? <ActivityIndicator color={theme.text} />
                    : <Ionicons name={clip ? "play-circle" : state === "failed" ? "alert-circle-outline" : state === "waiting" ? "time-outline" : "film-outline"} size={26} color={clip ? theme.accentShort : theme.textMuted} />}
                <Text style={{ color: theme.textMuted, fontSize: 11, fontVariant: ["tabular-nums"] }}>{seconds(clip?.durationSec ?? shot.durationSec)}</Text>
            </Pressable>
            <View style={{ flex: 1, gap: space.sm }}>
                <TextInput
                    value={shot.caption}
                    onChangeText={(caption) => updateShot(shot.id, (current) => ({ ...current, caption }))}
                    maxLength={SHORT_LIMITS.captionChars}
                    placeholder={t("shortStory.caption")}
                    placeholderTextColor={theme.textMuted}
                    accessibilityLabel={t("shortStory.caption")}
                    style={input}
                />
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: showVisual }}
                    onPress={() => setShowVisual((open) => !open)}
                    style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                    <Ionicons name={showVisual ? "chevron-down" : "chevron-forward"} size={14} color={theme.textMuted} />
                    <Text style={{ color: theme.textMuted, fontSize: 12, fontWeight: "600" }}>
                        {t(showVisual ? "shortStory.hideVisual" : "shortStory.showVisual")}
                    </Text>
                </Pressable>
                {showVisual ? <TextInput
                    value={shot.prompt}
                    onChangeText={(prompt) => updateShot(shot.id, (current) => ({ ...current, prompt }))}
                    editable={!busy}
                    multiline
                    placeholder={t("shortStory.prompt")}
                    placeholderTextColor={theme.textMuted}
                    accessibilityLabel={t("shortStory.prompt")}
                    style={[input, { minHeight: 72, textAlignVertical: "top" }]}
                /> : null}
            </View>
        </View>
        <Row>
            {durations.map((value) => <Chip key={value} label={seconds(value)} selected={shot.durationSec === value}
                onPress={busy ? undefined : () => updateShot(shot.id, (current) => ({ ...current, durationSec: value }))} />)}
        </Row>
        {state === "waiting" ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("shortStory.waiting")}</Text>
            : state === "running" ? <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t(`story:status.${job?.status ?? "queued"}`)}</Text>
                : state === "failed" ? <Text style={{ color: theme.text, fontSize: 13 }}>
                    {/* A job that succeeded but has no clip: the clip was deleted from the library. */}
                    {job?.status === "succeeded" ? t("shortStory.clipDeleted") : t(`errors:${job?.errorCode ?? shot.startError ?? "PROVIDER_FAILED"}`)}
                </Text> : null}
        {state === "done" && isStale(shot) ? <Text style={{ color: theme.text, fontSize: 13 }}>{t("shortStory.stale")}</Text> : null}
        {state === "done" || state === "failed" || state === "canceled" ? <TextButton
            label={retakeCost !== undefined
                ? t(state === "done" ? "shortStory.retakeCost" : "shortStory.retryCost", { credits: t("common:credits.amount", { count: retakeCost }) })
                : state === "done" ? t("shortStory.retake") : t("common:actions.retry")}
            disabled={!shot.prompt.trim()}
            onPress={() => updateShot(shot.id, (current) => ({ ...current, jobId: undefined, take: undefined, startError: undefined, pendingKey: newShotId() }))}
        /> : null}
    </Card>;
}

/** Short story (PLAN.md §6.2): edit the drafted shots, make a clip for each, then join them into one video. */
export default function ShortStoryScreen() {
    return <AiConsentGate><ShortStoryEditor /></AiConsentGate>;
}

function ShortStoryEditor() {
    const { t, i18n } = useTranslation(["mobile", "common", "story", "errors"]);
    const theme = useTheme();
    const router = useRouter();
    const { story, loaded } = useShortStory();
    const models = useModels();
    const me = useMe();
    const model: ModelCatalogEntry | undefined = models.data?.models.find((entry) => entry.id === story?.modelId);
    const durations = model ? durationsOf(model) : [];
    const jobs = useJobs(story ? [...story.shots.flatMap((shot) => (shot.jobId ? [shot.jobId] : [])), ...(story.renderJobId ? [story.renderJobId] : [])] : []);
    const states = new Map(story?.shots.map((shot) => [shot.id, shotState(shot, jobs)]) ?? []);
    useWatchedJobs([story?.renderJobId]);
    const [startError, setStartError] = useState<ReturnType<typeof errorCode>>();
    const [confirming, setConfirming] = useState(false);
    // Whether this phone makes the video itself (else the server does): once every clip is made, at its length.
    const localRenders = useLocalRenders();
    const finished = Boolean(story?.shots.length) && Boolean(story?.shots.every((shot) => states.get(shot.id) === "done"));
    const finishedSec = finished && story ? story.shots.reduce((sum, shot) => sum + (jobs.get(shot.jobId!)?.results[0]?.durationSec ?? shot.durationSec), 0) : 0;
    const onPhone = useDeviceRenderSupport(finished && story ? { aspect: story.aspectRatio, resolution: "720p", durationSec: finishedSec } : undefined);

    // Hands every waiting shot to the server in one batch, which starts the clips as room allows even after the app
    // closes. The batch's key is saved first, so resending after a lost answer gets the same batch back; each clip's
    // own key means a clip that did start is never started (or paid for) twice.
    const sending = useRef<string | undefined>(undefined);
    const resend = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const [tick, setTick] = useState(0);
    useEffect(() => () => {
        if (resend.current) clearTimeout(resend.current);
        resend.current = undefined;
        sending.current = undefined;
    }, []);
    useEffect(() => {
        if (!story || sending.current || resend.current) return;
        const awaiting = story.shots.filter((shot) => shot.pendingKey && !shot.jobId && !shot.batchId);
        if (!awaiting.length) return;
        const keys = awaiting.map((shot) => shot.pendingKey!);
        const submission = story.submission?.shotKeys.join() === keys.join() ? story.submission : { key: newBatchKey(), shotKeys: keys };
        if (submission !== story.submission) updateShortStory((current) => ({ ...current, submission }), { keepRender: true });
        sending.current = submission.key;
        api.startShortBatch({
            title: story.title || story.idea,
            clips: awaiting.map((shot) => ({ key: shot.pendingKey!, request: clipRequest(story, shot) })),
            notify: true,
        }, submission.key).then(({ batch }) => {
            if (sending.current !== submission.key) return;
            queryClient.setQueryData(queryKeys.shortBatch(batch.id), batch);
            void queryClient.invalidateQueries({ queryKey: queryKeys.me });
            void queryClient.invalidateQueries({ queryKey: queryKeys.activeJobs });
            let claimed = false;
            updateShortStory((current) => ({
                ...current,
                submission: current.submission?.key === submission.key ? undefined : current.submission,
                shots: current.shots.map((shot) => {
                    if (!shot.pendingKey || shot.jobId || !keys.includes(shot.pendingKey)) return shot;
                    claimed = true;
                    return { ...shot, batchId: batch.id };
                }),
            }), { keepRender: true });
            // Stopped while it was on its way: nothing here waits for it any more.
            if (!claimed) void api.cancelShortBatch(batch.id, { stopStarted: true }).catch(() => undefined);
        }).catch((error: unknown) => {
            if (sending.current !== submission.key) return;
            const code = errorCode(error);
            // Offline, busy or a server hiccup: send the same batch again shortly. Anything else needs the user.
            if (code === "NETWORK" || code === "RATE_LIMITED" || (error instanceof ApiClientError && error.status >= 500)) {
                resend.current = setTimeout(() => {
                    resend.current = undefined;
                    setTick((value) => value + 1);
                }, RESEND_MS);
                return;
            }
            updateShortStory((current) => ({
                ...current,
                submission: current.submission?.key === submission.key ? undefined : current.submission,
                shots: current.shots.map((shot) => (shot.pendingKey && !shot.jobId && keys.includes(shot.pendingKey) ? { ...shot, pendingKey: undefined } : shot)),
            }), { keepRender: true });
            setStartError(code);
        }).finally(() => {
            if (sending.current !== submission.key) return;
            sending.current = undefined;
            setTick((value) => value + 1);
        });
    }, [story, tick]);

    // Follows the batches the server is working through, until each of their shots has a job (or a reason it has none).
    const batchIds = story ? [...new Set(waitingShots(story).flatMap((shot) => (shot.batchId ? [shot.batchId] : [])))] : [];
    const batches = useShortBatches(batchIds);
    const batchState = [...batches].map(([id, batch]) => `${id}:${batch?.updatedAt ?? "gone"}`).join()
        + (story ? waitingShots(story).map((shot) => `|${shot.pendingKey}@${shot.batchId ?? ""}`).join("") : "");
    useEffect(() => {
        if (!story || !batches.size) return;
        const next = followBatches(story, batches);
        if (next) updateShortStory(() => next, { keepRender: true });
        // The batch stopped starting clips for a reason the user can act on (buying credits, say).
        const stopped = [...batches.values()].find((batch) => batch?.errorCode)?.errorCode;
        if (stopped) setStartError(stopped);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [batchState]);

    const music = useMutation({
        mutationFn: async (picked: DocumentPicker.DocumentPickerAsset) => {
            const body = Platform.OS === "web" && picked.file ? picked.file : await new LocalFile(picked.uri).arrayBuffer();
            const { asset } = await api.uploadAsset(body);
            return { assetId: asset.id, name: picked.name };
        },
        onSuccess: (picked) => updateShortStory((current) => ({ ...current, music: picked })),
    });
    const [picking, setPicking] = useState(false);
    const [showSafeZone, setShowSafeZone] = useState(false);
    const [copiedPost, setCopiedPost] = useState(false);
    useEffect(() => {
        if (!copiedPost) return;
        const timer = setTimeout(() => setCopiedPost(false), 2000);
        return () => clearTimeout(timer);
    }, [copiedPost]);
    const pickMusic = async () => {
        setPicking(true);
        try {
            const result = await DocumentPicker.getDocumentAsync({ type: "audio/*", copyToCacheDirectory: true, multiple: false });
            if (!result.canceled && result.assets[0]) music.mutate(result.assets[0]);
        } finally {
            setPicking(false);
        }
    };
    const render = useMutation({
        mutationFn: api.createRender,
        onSuccess: ({ job }) => {
            queryClient.setQueryData(queryKeys.job(job.id), { job });
            void queryClient.invalidateQueries({ queryKey: queryKeys.me });
            updateShortStory((current) => ({ ...current, renderJobId: job.id }), { keepRender: true });
        },
    });
    /**
     * Stops the server from starting the short's waiting clips (stopStarted: and stops the running ones), including a
     * batch whose answer never arrived. The shots let go of them only once the server has agreed, so a failed stop
     * never leaves clips being made that this screen has forgotten.
     */
    const dropWaiting = async (current: ShortStory, stopStarted: boolean) => {
        const ids = new Set(waitingShots(current).flatMap((shot) => (shot.batchId ? [shot.batchId] : [])));
        if (current.submission) {
            const sent = await api.shortBatchByKey(current.submission.key).catch((error: unknown) => {
                if (error instanceof ApiClientError && error.code === "NOT_FOUND") return null;
                throw error;
            });
            if (sent) ids.add(sent.batch.id);
        }
        await Promise.all([...ids].map((id) => api.cancelShortBatch(id, { stopStarted }).then(({ batch }) => queryClient.setQueryData(queryKeys.shortBatch(id), batch))));
        const keys = new Set(waitingShots(current).map((shot) => shot.pendingKey));
        updateShortStory((latest) => ({
            ...latest,
            submission: undefined,
            shots: latest.shots.map((shot) => (shot.pendingKey && !shot.jobId && keys.has(shot.pendingKey) ? { ...shot, pendingKey: undefined, batchId: undefined } : shot)),
        }), { keepRender: true });
    };
    const stop = useMutation({
        mutationFn: async ({ current, jobIds }: { current: ShortStory; jobIds: string[] }) => {
            await dropWaiting(current, true);
            await Promise.all(jobIds.map((id) => api.cancelGeneration(id).then((result) => queryClient.setQueryData(queryKeys.job(id), result))));
        },
        onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.me }),
    });
    const discard = useMutation({
        mutationFn: (current: ShortStory) => dropWaiting(current, false),
        onSuccess: () => {
            discardShortStory();
            router.replace("/short");
        },
    });

    if (!loaded) return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: theme.background }}><ActivityIndicator color={theme.text} /></View>;
    if (!story) return <Screen>
        <EmptyState icon="albums-outline" title={t("shortStory.none")} hint={t("shortStory.noneHint")} />
        <PrimaryButton label={t("shortStory.start")} onPress={() => router.replace("/short")} />
    </Screen>;

    const seconds = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "short" });
    const credits = (count: number) => t("common:credits.amount", { count });
    const needClips = story.shots.filter((shot) => ["draft", "failed", "canceled"].includes(states.get(shot.id)!));
    const inFlight = story.shots.filter((shot) => ["waiting", "running"].includes(states.get(shot.id)!));
    const clipCost = model ? needClips.reduce((sum, shot) => sum + (estimateCredits(model, clipRequest(story, shot)) ?? 0), 0) : 0;
    const available = me.data?.credits.available;
    const allDone = story.shots.every((shot) => states.get(shot.id) === "done");
    const clips = allDone ? story.shots.map((shot) => {
        const clip = jobs.get(shot.jobId!)!.results[0];
        return { assetId: clip.id, durationSec: clip.durationSec ?? shot.durationSec, caption: shot.caption };
    }) : [];
    const totalSec = allDone ? clips.reduce((sum, clip) => sum + clip.durationSec, 0) : story.shots.reduce((sum, shot) => sum + shot.durationSec, 0);
    // Made on the phone it costs renderCredits, on our servers twice that.
    const renderCost = onPhone === "yes" ? renderCredits(totalSec) : serverRenderCredits(totalSec);
    const renderJob = story.renderJobId ? jobs.get(story.renderJobId) : undefined;
    const rendering = render.isPending || (Boolean(story.renderJobId) && (!renderJob || renderJob.status === "queued" || renderJob.status === "running"));
    const video = renderJob?.status === "succeeded" ? renderJob.results[0] : undefined;
    const localVideo = story.localRenderId ? localRenders.find((item) => item.id === story.localRenderId) : undefined;
    const captionPreset = detectMobileCaptionPreset(story.captionStyle);
    const shortRequest = allDone ? {
        ...shortRenderRequest({ title: story.title || story.idea, aspectRatio: story.aspectRatio, clips, captions: story.captions, musicAssetId: story.music?.assetId }),
        ...(story.captions && story.captionStyle ? { captionStyle: story.captionStyle } : {}),
        ...(story.watermark?.trim() ? { watermark: story.watermark.trim() } : {}),
    } : undefined;
    const failure: ApiErrorCode | "NETWORK" | undefined = startError ?? (stop.error ? errorCode(stop.error) : discard.error ? errorCode(discard.error)
        : render.error ? errorCode(render.error) : renderJob?.status === "failed" ? renderJob.errorCode ?? "RENDER_FAILED" : music.error ? errorCode(music.error) : undefined);
    const missingPrompt = needClips.some((shot) => !shot.prompt.trim());
    // The server's FFmpeg can't burn in captions (no libass): say so, rather than "some fields are invalid".
    const captionsUnavailable = render.error instanceof ApiClientError && Boolean(render.error.fields?.captions?.includes("unsupported"));

    const anyClipStarted = story.shots.some((shot) => Boolean(shot.jobId || shot.pendingKey));
    const hasRender = Boolean(video || localVideo);
    const activeStep = hasRender || finished ? 2 : anyClipStarted ? 1 : 0;
    const stepItems = [
        { key: "script", done: story.shots.length > 0 && activeStep > 0 },
        { key: "clips", done: finished },
        { key: "video", done: hasRender },
    ] as const;

    return <Screen banner={failure ? <View>
        <ErrorBanner>{captionsUnavailable ? t("shortStory.captionsUnavailable") : t(`errors:${failure}`)}</ErrorBanner>
        {failure === "INSUFFICIENT_CREDITS" ? <BuyCreditsLink /> : null}
    </View> : null}>
        <View style={{ flexDirection: "row", gap: space.xs }}>
            {stepItems.map((item, idx) => {
                const active = activeStep === idx;
                return <View key={item.key} style={{ flex: 1, gap: 4 }}>
                    <View style={{ height: 4, borderRadius: 2, backgroundColor: item.done || active ? theme.accentShort : theme.border }} />
                    <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: active ? "700" : "500", color: active || item.done ? theme.text : theme.textMuted }}>
                        {`${idx + 1}. ${t(`shortStory.steps.${item.key}`)}`}
                    </Text>
                </View>;
            })}
        </View>
        <View style={{ gap: space.xs }}>
            <TextInput
                value={story.title}
                onChangeText={(title) => updateShortStory((current) => ({ ...current, title }))}
                placeholder={t("shortStory.titlePlaceholder")}
                placeholderTextColor={theme.textMuted}
                accessibilityLabel={t("shortStory.titlePlaceholder")}
                // Long titles wrap: on one line Android scrolls to the end and cuts off the start. Return still ends editing.
                multiline
                submitBehavior="blurAndSubmit"
                returnKeyType="done"
                style={{ color: theme.text, fontSize: 22, fontWeight: "700", paddingVertical: space.xs, paddingHorizontal: 0 }}
            />
            <Text style={{ color: theme.textMuted, fontSize: 14 }}>
                {t("shortStory.summary", { shots: t("shortStory.shotCount", { count: story.shots.length }), length: seconds(Math.round(totalSec)) })}
            </Text>
        </View>

        <RetentionCheckCard
            story={story}
            onApplyViralCaptions={() => updateShortStory((current) => ({ ...current, captions: true, captionStyle: MOBILE_CAPTION_PRESETS.viral }))}
        />

        {story.shots.map((shot, index) => <ShotCard key={shot.id} story={story} shot={shot} index={index} state={states.get(shot.id)!}
            job={shot.jobId ? jobs.get(shot.jobId) : undefined} durations={durations}
            retakeCost={model ? (estimateCredits(model, clipRequest(story, shot)) ?? undefined) : undefined} />)}
        {story.shots.length < SHORT_LIMITS.maxShots ? <Row style={{ justifyContent: "center" }}>
            <Chip icon="add" label={t("shortStory.addShot")} onPress={() => updateShortStory((current) => ({
                ...current, shots: [...current.shots, { id: newShotId(), prompt: "", caption: "", durationSec: snapDuration(6, durations) }],
            }))} />
        </Row> : null}

        {!allDone ? <Card>
            {inFlight.length ? <View style={{ gap: space.xs, alignItems: "center" }} accessibilityLiveRegion="polite">
                <Text style={{ color: theme.text, fontSize: 15 }}>{t("shortStory.progress", { done: story.shots.filter((shot) => states.get(shot.id) === "done").length, total: story.shots.length })}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("shortStory.generatingHint")}</Text>
                <TextButton label={stop.isPending ? t("short.stopping") : t("short.stop")} disabled={stop.isPending} onPress={() => {
                    stop.mutate({ current: story, jobIds: inFlight.flatMap((shot) => (shot.jobId && states.get(shot.id) === "running" ? [shot.jobId] : [])) });
                }} />
            </View> : null}
            {needClips.length ? confirming ? <View style={{ gap: space.sm }}>
                <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{t("shortStory.confirmClips", { count: needClips.length, credits: credits(clipCost) })}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{t("shortStory.confirmClipsHint")}</Text>
                <PrimaryButton
                    label={t("shortStory.startClips")}
                    disabled={missingPrompt || !model || (available !== undefined && available < clipCost)}
                    onPress={() => {
                        setConfirming(false);
                        setStartError(undefined);
                        stop.reset();
                        // The clips are made whether or not the app stays open: offer a notification for when they're ready.
                        void registerForPush({ account: story.owner, ask: true });
                        const ids = new Set(needClips.map((shot) => shot.id));
                        updateShortStory((current) => ({ ...current, shots: current.shots.map((shot) => (ids.has(shot.id) ? { ...shot, jobId: undefined, take: undefined, startError: undefined, batchId: undefined, pendingKey: newShotId() } : shot)) }));
                    }}
                />
                <TextButton label={t("common:actions.cancel")} onPress={() => setConfirming(false)} />
            </View> : <PrimaryButton
                label={t("shortStory.generate", { count: needClips.length, credits: credits(clipCost) })}
                disabled={missingPrompt || !model || (available !== undefined && available < clipCost)}
                onPress={() => setConfirming(true)}
            /> : null}
            {missingPrompt ? <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("shortStory.missingPrompt")}</Text>
                : available !== undefined && available < clipCost ? <>
                    <Text style={{ color: theme.danger, fontSize: 13, textAlign: "center" }}>{t("errors:INSUFFICIENT_CREDITS")}</Text>
                    <BuyCreditsLink />
                </> : null}
        </Card> : <Card>
            <SectionLabel>{t("shortStory.finish")}</SectionLabel>
            <Row>
                <Chip icon={story.captions ? "checkmark" : undefined} label={t("shortStory.captions")} selected={story.captions}
                    onPress={() => updateShortStory((current) => ({ ...current, captions: !current.captions }))} />
                {story.music ? <Chip icon="close" label={story.music.name} selected
                    onPress={() => updateShortStory((current) => ({ ...current, music: undefined }))} />
                    : <Chip icon="musical-notes-outline" label={music.isPending ? t("shortStory.uploadingMusic") : t("shortStory.addMusic")}
                        onPress={music.isPending || picking ? undefined : () => void pickMusic()} />}
            </Row>
            {story.captions ? <>
                <Text style={{ color: theme.textMuted, fontSize: 12, fontWeight: "600" }}>{t("shortStory.captionStyle")}</Text>
                <Row>
                    {MOBILE_CAPTION_PRESET_IDS.map((presetId) => (
                        <Chip key={presetId} label={t(`shortStory.caption_${presetId}`)} selected={captionPreset === presetId}
                            onPress={() => updateShortStory((current) => ({ ...current, captionStyle: MOBILE_CAPTION_PRESETS[presetId] }))} />
                    ))}
                </Row>
                <CaptionStylePreview
                    preset={captionPreset}
                    sample={story.shots[0]?.caption || undefined}
                    watermark={story.watermark}
                />
            </> : null}
            <TextInput
                value={story.watermark ?? ""}
                onChangeText={(watermark) => updateShortStory((current) => ({ ...current, watermark }))}
                maxLength={60}
                placeholder={t("shortStory.watermarkPlaceholder")}
                placeholderTextColor={theme.textMuted}
                accessibilityLabel={t("shortStory.watermarkPlaceholder")}
                style={{ color: theme.text, fontSize: 14, backgroundColor: theme.surfaceMuted, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm }}
            />
            {story.music ? <AssetAudioPlayer assetId={story.music.assetId} label={story.music.name} /> : null}
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("shortStory.musicHint")}</Text>
            {localVideo || video ? <Row>
                {story.aspectRatio === "9:16" ? (
                    <Chip icon={showSafeZone ? "checkmark" : "scan-outline"} label={t("shortStory.safeZone")} selected={showSafeZone}
                        onPress={() => setShowSafeZone((value) => !value)} />
                ) : null}
                <Chip
                    icon={copiedPost ? "checkmark" : "copy-outline"}
                    label={t(copiedPost ? "shortStory.postCaptionCopied" : "shortStory.copyPostCaption")}
                    selected={copiedPost}
                    onPress={() => {
                        const postCaption = [story.title || story.idea, story.shots[0]?.caption?.trim(), "#shorts #reels #tiktok #shortdrama"].filter(Boolean).join("\n\n");
                        void setStringAsync(postCaption).then((ok) => { if (ok) setCopiedPost(true); });
                    }}
                />
            </Row> : null}
            {localVideo ? <LocalRenderVideo render={localVideo} aspectRatio={9 / 16} label={story.title || story.idea}
                overlay={showSafeZone && story.aspectRatio === "9:16" ? <MobileSafeZoneOverlay /> : undefined} />
                : video ? <View style={{ gap: space.sm }}>
                <AssetPreview asset={video} fallbackAspect={9 / 16}
                    overlay={showSafeZone && story.aspectRatio === "9:16" ? <MobileSafeZoneOverlay /> : undefined} />
                <MediaActions asset={video} />
            </View> : rendering ? <View style={{ alignItems: "center", gap: space.sm, paddingVertical: space.lg }} accessibilityLiveRegion="polite">
                <ActivityIndicator color={theme.text} />
                <Text style={{ color: theme.text, fontSize: 15 }}>{t("shortStory.rendering")}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("shortStory.renderHint")}</Text>
            </View> : <>
                {onPhone === "yes" ? <DeviceRenderButton
                    input={shortRequest ? { key: "short", kind: "short", title: story.title || story.idea, request: shortRequest, durationSec: totalSec, resolution: "720p" } : undefined}
                    label={t("deviceRender.makeShort", { credits: credits(renderCost) })}
                    disabled={available !== undefined && available < renderCost}
                    onDone={(made) => updateShortStory((current) => ({ ...current, localRenderId: made.id }), { keepRender: true })} />
                    : <PrimaryButton
                        label={t("shortStory.render", { credits: credits(renderCost) })}
                        disabled={(available !== undefined && available < renderCost) || onPhone === "checking"}
                        onPress={() => {
                            // The render runs on the server whether or not the app stays open: offer a notification for when it's done.
                            void registerForPush({ account: story.owner, ask: true });
                            render.mutate({ ...shortRequest!, notify: true });
                        }}
                    />}
                {available !== undefined && available < renderCost ? <>
                    <Text style={{ color: theme.danger, fontSize: 13, textAlign: "center" }}>{t("errors:INSUFFICIENT_CREDITS")}</Text>
                    <BuyCreditsLink />
                </> : null}
            </>}
        </Card>}

        <TextButton label={discard.isPending ? t("short.stopping") : t("shortStory.newShort")} disabled={discard.isPending} onPress={() =>
            confirmDestructive(t("shortStory.newShort"), t("shortStory.confirmDiscard"), t("shortStory.newShort"), () => discard.mutate(story))} />
    </Screen>;
}
