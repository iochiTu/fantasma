import Ionicons from "@expo/vector-icons/Ionicons";
import {
    SHORT_LIMITS, estimateCredits, renderCredits, shortRenderRequest, snapDuration,
    type GenerationJob, type ModelCatalogEntry, type VideoGenerationRequest,
} from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { useMutation } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import { File as LocalFile } from "expo-file-system";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ApiClientError, api, errorCode } from "../api";
import { AiConsentGate } from "../components/aiConsent";
import { AssetAudioPlayer, AssetPreview, MediaActions } from "../components/media";
import { BuyCreditsLink } from "../components/credits";
import { Card, Chip, EmptyState, PrimaryButton, Row, Screen, SectionLabel, TextButton } from "../components/ui";
import { registerForPush, useWatchedJobs } from "../push";
import { queryClient, queryKeys, useJobs, useMe, useModels } from "../queries";
import { discardShortStory, newShotId, updateShortStory, updateShot, useShortStory, type ShortStory, type StoryShot } from "../shortStory";
import { radius, space, useTheme } from "../theme";
import { durationsOf } from "../video";

/** Clips started at once. The API allows a few running jobs per account; the rest wait their turn here. */
const MAX_PARALLEL = 3;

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
    return shot.pendingKey ? "waiting" : "draft";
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

    return <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
            <Text style={{ flex: 1, color: theme.text, fontSize: 15, fontWeight: "700" }}>{t("shortStory.shotLabel", { number: index + 1 })}</Text>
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
                    value={shot.prompt}
                    onChangeText={(prompt) => updateShot(shot.id, (current) => ({ ...current, prompt }))}
                    editable={!busy}
                    multiline
                    placeholder={t("shortStory.prompt")}
                    placeholderTextColor={theme.textMuted}
                    accessibilityLabel={t("shortStory.prompt")}
                    style={[input, { minHeight: 72, textAlignVertical: "top" }]}
                />
                <TextInput
                    value={shot.caption}
                    onChangeText={(caption) => updateShot(shot.id, (current) => ({ ...current, caption }))}
                    maxLength={SHORT_LIMITS.captionChars}
                    placeholder={t("shortStory.caption")}
                    placeholderTextColor={theme.textMuted}
                    accessibilityLabel={t("shortStory.caption")}
                    style={input}
                />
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
                    {job?.status === "succeeded" ? t("shortStory.clipDeleted") : t(`errors:${job?.errorCode ?? "PROVIDER_FAILED"}`)}
                </Text> : null}
        {state === "done" && isStale(shot) ? <Text style={{ color: theme.text, fontSize: 13 }}>{t("shortStory.stale")}</Text> : null}
        {state === "done" || state === "failed" || state === "canceled" ? <TextButton
            label={retakeCost !== undefined
                ? t(state === "done" ? "shortStory.retakeCost" : "shortStory.retryCost", { credits: t("common:credits.amount", { count: retakeCost }) })
                : state === "done" ? t("shortStory.retake") : t("common:actions.retry")}
            disabled={!shot.prompt.trim()}
            onPress={() => updateShot(shot.id, (current) => ({ ...current, jobId: undefined, take: undefined, pendingKey: newShotId() }))}
        /> : null}
    </Card>;
}

function IconButton({ icon, label, onPress, disabled }: { icon: "chevron-up" | "chevron-down" | "trash-outline"; label: string; onPress: () => void; disabled?: boolean }) {
    const theme = useTheme();
    return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress} hitSlop={8}
        style={({ pressed }) => ({ padding: 4, opacity: disabled ? 0.3 : pressed ? 0.6 : 1 })}>
        <Ionicons name={icon} size={20} color={theme.text} />
    </Pressable>;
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
    const [confirmDiscard, setConfirmDiscard] = useState(false);

    // Starts waiting shots a few at a time. Reopening the app picks up where it stopped: the jobs are on the server.
    const starting = useRef(new Set<string>());
    const [tick, setTick] = useState(0);
    const retries = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    useEffect(() => {
        const pending = retries.current;
        const submitted = starting.current;
        return () => {
            for (const timer of pending.values()) clearTimeout(timer);
            pending.clear();
            submitted.clear();
        };
    }, []);
    useEffect(() => {
        if (!story) return;
        const active = story.shots.filter((shot) => states.get(shot.id) === "running").length + starting.current.size;
        const next = story.shots.filter((shot) => shot.pendingKey && !shot.jobId && !starting.current.has(shot.pendingKey) && !retries.current.has(shot.pendingKey)).slice(0, Math.max(0, MAX_PARALLEL - active));
        for (const shot of next) {
            const key = shot.pendingKey!;
            starting.current.add(key);
            const request = clipRequest(story, shot);
            api.createGeneration(request, key).then(({ job }) => {
                if (!starting.current.has(key)) return;
                queryClient.setQueryData(queryKeys.job(job.id), { job });
                void queryClient.invalidateQueries({ queryKey: queryKeys.me });
                void queryClient.invalidateQueries({ queryKey: queryKeys.activeJobs });
                updateShot(shot.id, (current) => current.pendingKey === key
                    ? { ...current, jobId: job.id, pendingKey: undefined, take: { prompt: request.prompt, durationSec: shot.durationSec } }
                    : current);
            }).catch((error: unknown) => {
                if (!starting.current.has(key)) return;
                const code = errorCode(error);
                // Too many running, or offline: try again shortly. Anything else needs the user.
                if (code === "RATE_LIMITED" || code === "NETWORK") {
                    retries.current.set(key, setTimeout(() => {
                        retries.current.delete(key);
                        setTick((value) => value + 1);
                    }, 5000));
                    return;
                }
                updateShot(shot.id, (current) => current.pendingKey === key ? { ...current, pendingKey: undefined } : current);
                setStartError(code);
            }).finally(() => {
                if (starting.current.delete(key) && !retries.current.has(key)) setTick((value) => value + 1);
            });
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [story, jobs.size, [...states.values()].join(), tick]);

    const music = useMutation({
        mutationFn: async (picked: DocumentPicker.DocumentPickerAsset) => {
            const body = Platform.OS === "web" && picked.file ? picked.file : await new LocalFile(picked.uri).arrayBuffer();
            const { asset } = await api.uploadAsset(body);
            return { assetId: asset.id, name: picked.name };
        },
        onSuccess: (picked) => updateShortStory((current) => ({ ...current, music: picked })),
    });
    const [picking, setPicking] = useState(false);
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
    const stop = useMutation({
        mutationFn: async (ids: string[]) => Promise.all(ids.map((id) => api.cancelGeneration(id).then((result) => queryClient.setQueryData(queryKeys.job(id), result)))),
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
    const renderCost = renderCredits(totalSec);
    const renderJob = story.renderJobId ? jobs.get(story.renderJobId) : undefined;
    const rendering = render.isPending || (Boolean(story.renderJobId) && (!renderJob || renderJob.status === "queued" || renderJob.status === "running"));
    const video = renderJob?.status === "succeeded" ? renderJob.results[0] : undefined;
    const failure = startError ?? (render.error ? errorCode(render.error) : renderJob?.status === "failed" ? renderJob.errorCode ?? "RENDER_FAILED" : music.error ? errorCode(music.error) : undefined);
    const missingPrompt = needClips.some((shot) => !shot.prompt.trim());
    // The server's FFmpeg can't burn in captions (no libass): say so, rather than "some fields are invalid".
    const captionsUnavailable = render.error instanceof ApiClientError && Boolean(render.error.fields?.captions?.includes("unsupported"));

    return <Screen>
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
                    updateShortStory((current) => ({ ...current, shots: current.shots.map((shot) => ({ ...shot, pendingKey: undefined })) }));
                    stop.mutate(inFlight.flatMap((shot) => (shot.jobId && states.get(shot.id) === "running" ? [shot.jobId] : [])));
                }} />
            </View> : null}
            {needClips.length ? <PrimaryButton
                label={t("shortStory.generate", { count: needClips.length, credits: credits(clipCost) })}
                disabled={missingPrompt || !model || (available !== undefined && available < clipCost)}
                onPress={() => {
                    setStartError(undefined);
                    const ids = new Set(needClips.map((shot) => shot.id));
                    updateShortStory((current) => ({ ...current, shots: current.shots.map((shot) => (ids.has(shot.id) ? { ...shot, jobId: undefined, take: undefined, pendingKey: newShotId() } : shot)) }));
                }}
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
            {story.music ? <AssetAudioPlayer assetId={story.music.assetId} label={story.music.name} /> : null}
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("shortStory.musicHint")}</Text>
            {video ? <View style={{ gap: space.sm }}>
                <AssetPreview asset={video} fallbackAspect={9 / 16} />
                <MediaActions asset={video} />
            </View> : rendering ? <View style={{ alignItems: "center", gap: space.sm, paddingVertical: space.lg }} accessibilityLiveRegion="polite">
                <ActivityIndicator color={theme.text} />
                <Text style={{ color: theme.text, fontSize: 15 }}>{t("shortStory.rendering")}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("shortStory.renderHint")}</Text>
            </View> : <>
                <PrimaryButton
                    label={t("shortStory.render", { credits: credits(renderCost) })}
                    disabled={available !== undefined && available < renderCost}
                    onPress={() => {
                        // The render runs on the server whether or not the app stays open: offer a notification for when it's done.
                        void registerForPush({ account: story.owner, ask: true });
                        render.mutate({ ...shortRenderRequest({ title: story.title || story.idea, aspectRatio: story.aspectRatio, clips, captions: story.captions, musicAssetId: story.music?.assetId }), notify: true });
                    }}
                />
                {available !== undefined && available < renderCost ? <>
                    <Text style={{ color: theme.danger, fontSize: 13, textAlign: "center" }}>{t("errors:INSUFFICIENT_CREDITS")}</Text>
                    <BuyCreditsLink />
                </> : null}
            </>}
        </Card>}

        {failure ? <View style={{ gap: space.xs }} accessibilityLiveRegion="polite">
            <Text style={{ color: theme.danger, fontSize: 14, textAlign: "center" }}>
                {captionsUnavailable ? t("shortStory.captionsUnavailable") : t(`errors:${failure}`)}
            </Text>
            {failure === "INSUFFICIENT_CREDITS" ? <BuyCreditsLink /> : null}
        </View> : null}
        <TextButton
            label={confirmDiscard ? t("shortStory.confirmDiscard") : t("shortStory.newShort")}
            onPress={() => {
                if (!confirmDiscard) return setConfirmDiscard(true);
                discardShortStory();
                router.replace("/short");
            }}
        />
    </Screen>;
}
