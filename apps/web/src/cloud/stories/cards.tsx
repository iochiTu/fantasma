import {
    RENDER_LIMITS, RENDER_RESOLUTIONS, SPEECH_VOICES, STORY_LIMITS, animaticPlan, renderSize, storyMinuteCredits, storyRenderPlan, storyVoice, takeIsRunning, voiceSampleId,
    type RenderResolution, type SpeechVoice, type StoryRecord, type Take,
} from "@fantasmai/contracts";
import { formatDuration, formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Download, Loader2, Music, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { storiesApi, useAsset } from "./api";
import { openBuyCredits } from "../billing";
import { useCredits } from "../credits";
import { isOwnKeyMode } from "../mode";
import { ReportContentButton } from "../report";
import { useBuiltinAudioId } from "../shorts/audio-library";
import { BuiltinBgmPicker } from "../shorts/components/builtin-audio-picker";
import { AssetAudio, AssetVideo } from "./media";
import { openChannelSettings, type StoryModelOption } from "./own-key";
import { checkBrowserRenderSupport, type BrowserRenderPhase } from "./render";
import type { ShotActions } from "./shot";
import { useActiveRender, type ActiveBrowserRender } from "./takes";

const VOICE_KEYS = {
    "calm-woman": "cloud.stories.voices.calmWoman",
    "wise-woman": "cloud.stories.voices.wiseWoman",
    "friendly-man": "cloud.stories.voices.friendlyMan",
    "deep-man": "cloud.stories.voices.deepMan",
    "patient-man": "cloud.stories.voices.patientMan",
} as const satisfies Record<SpeechVoice, string>;

export function Card({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
    return <section className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-col gap-1">
            <h3 className="text-base font-semibold">{title}</h3>
            {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
        </div>
        {children}
    </section>;
}

function Chip({ selected, disabled, onClick, children }: { selected: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
    return <button type="button" aria-pressed={selected} disabled={disabled} onClick={onClick}
        className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors disabled:opacity-60 ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`}>
        {children}
    </button>;
}

export function ModelSelect({ label, models, selected, disabled, onChange }: {
    label: string;
    models: StoryModelOption[];
    selected?: string;
    disabled: boolean;
    onChange: (id: string) => void;
}) {
    return <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <div className="flex flex-wrap gap-1.5">
            {models.map((entry) => {
                const active = entry.id === selected;
                return <button key={entry.id} type="button" aria-pressed={active} disabled={disabled} onClick={() => onChange(entry.id)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors disabled:opacity-60 ${active ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent"}`}>
                    <span>{entry.label}</span>
                    {entry.badge ? <span className="opacity-75">· {entry.badge}</span> : null}
                </button>;
            })}
        </div>
    </div>;
}

/**
 * "Make N missing …": how many are done, then a confirm that names the price (in Cloud mode) before anything starts;
 * while the batch runs, how many are running and waiting, and Stop starting (what already started keeps going).
 */
export function BatchCard({ title, hint, done, missing, running, waiting, cost, here = false, unavailable, labels, onStart, onStop, children }: {
    title: string; hint?: string; done: string; missing: number; running: number; waiting: number; cost?: number; unavailable: boolean;
    /** Made on this computer, which stops when the page closes. */
    here?: boolean; labels: { make: string; confirm: string }; onStart: () => void; onStop: () => void; children?: ReactNode;
}) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const ownKey = isOwnKeyMode();
    const balance = useCredits();
    const [confirm, setConfirm] = useState(false);
    const number = (value: number) => formatNumber(i18n.language, value);
    const busy = running > 0 || waiting > 0;
    const short = !ownKey && cost !== undefined && balance !== undefined && balance.available < cost;
    return <Card title={title} hint={hint}>
        {children}
        <p className="text-sm font-medium">{done}</p>
        {busy ? <div className="flex flex-wrap items-center gap-3">
            <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
            <span className="text-sm text-muted-foreground" aria-live="polite">{t("cloud.stories.batch.progress", { running: number(running), waiting: number(waiting) })}</span>
            {waiting ? <Button type="button" size="sm" variant="ghost" onClick={onStop}>{t("cloud.stories.batch.stop")}</Button> : null}
        </div> : missing ? confirm ? <div className="flex flex-col gap-2 rounded-md bg-muted p-3">
            <p className="text-sm font-medium">{labels.confirm}</p>
            <p className="text-sm text-muted-foreground">
                {[ownKey || cost === undefined ? "" : t("cloud.stories.batch.cost", { credits: t("common:credits.amount", { count: cost }) }), t(here ? "cloud.stories.batch.hintHere" : "cloud.stories.batch.hint")].filter(Boolean).join(" ")}
            </p>
            {short ? <p className="text-sm text-destructive">{t("errors:INSUFFICIENT_CREDITS")}</p> : null}
            <div className="flex flex-wrap gap-2">
                {short
                    ? <Button type="button" size="sm" onClick={() => openBuyCredits("buy")}>{t("common:credits.buyAction")}</Button>
                    : <Button type="button" size="sm" onClick={() => { setConfirm(false); onStart(); }}>{t("cloud.stories.batch.start")}</Button>}
                <Button type="button" size="sm" variant="ghost" onClick={() => setConfirm(false)}>{t("common:actions.cancel")}</Button>
            </div>
        </div> : <div><Button type="button" disabled={unavailable} onClick={() => setConfirm(true)}>{labels.make}</Button></div> : null}
        {unavailable ? ownKey ? <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>{t("cloud.ownKey.needModel")}</span>
            <Button type="button" size="sm" variant="outline" onClick={openChannelSettings}>{t("cloud.ownKey.configureKeys")}</Button>
        </div> : <p className="text-sm text-muted-foreground">{t("errors:MODEL_UNAVAILABLE")}</p> : null}
    </Card>;
}

/** The voice the story's lines are read in. Changing it asks for new readings (old ones come back if it is changed back). */
export function VoicePicker({ story, disabled, actions }: { story: StoryRecord; disabled: boolean; actions: ShotActions }) {
    const { t } = useTranslation(["workbench"]);
    const [saving, setSaving] = useState(false);
    const voice = storyVoice(story);
    const sampleId = voiceSampleId(story, voice);
    const pick = (next: SpeechVoice) => {
        if (next === voice || saving) return;
        actions.onFailure(undefined);
        setSaving(true);
        storiesApi.update(story.id, { version: story.version, style: { ...story.style, voice: next } }).then(({ story: updated }) => actions.onStory(updated), actions.onFailure).finally(() => setSaving(false));
    };
    return <div className="flex flex-col gap-2">
        <span className="text-xs font-medium text-muted-foreground">{t("cloud.stories.voice.label")}</span>
        <div className="flex flex-wrap gap-2">
            {SPEECH_VOICES.map((id) => <Chip key={id} selected={id === voice} disabled={disabled || saving} onClick={() => pick(id)}>{t(VOICE_KEYS[id])}</Chip>)}
        </div>
        {sampleId ? <AssetAudio assetId={sampleId} label={t(VOICE_KEYS[voice])} /> : null}
    </div>;
}

const PHASE_KEYS = {
    preparing: "cloud.stories.render.phasePreparing",
    audio: "cloud.stories.render.phaseAudio",
    rendering: "cloud.stories.render.phaseRendering",
    finalizing: "cloud.stories.render.phaseFinalizing",
} as const satisfies Record<BrowserRenderPhase, string>;

function useBrowserRenderSupport({ width, height }: { width: number; height: number }): boolean | undefined {
    const [supported, setSupported] = useState<boolean | undefined>(undefined);
    useEffect(() => {
        let live = true;
        setSupported(undefined);
        void checkBrowserRenderSupport({ width, height }).then((ok) => {
            if (live) setSupported(ok);
        });
        return () => { live = false; };
    }, [width, height]);
    return supported;
}

function downloadFilename(name: string): string {
    const base = name.trim().replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").slice(0, 80).trim();
    return `${base || "story"}.mp4`;
}

/** A finished render or animatic: the video, and a link to download it. */
function Finished({ take, story, label }: { take: Take; story: StoryRecord; label: string }) {
    const { t } = useTranslation(["workbench", "common"]);
    const asset = useAsset(take.assetId);
    return <div className="flex flex-col gap-2">
        <AssetVideo assetId={take.assetId!} aspect={story.aspect} label={label} className="max-h-[28rem] w-auto max-w-full self-center" />
        {asset ? <div className="flex flex-wrap items-center gap-3">
            <a href={asset.url} download={downloadFilename(label)} className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline">
                <Download className="size-4" aria-hidden />{t("common:actions.download")}
            </a>
            <ReportContentButton assetId={take.assetId!} />
        </div> : null}
    </div>;
}

function TakeState({ take, active, story, label, runningText, failedText }: {
    take?: Take; active?: ActiveBrowserRender; story: StoryRecord; label: string; runningText: string; failedText: string;
}) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    if (active) {
        const percent = Math.max(0, Math.min(100, Math.round(active.progress * 100)));
        const phaseLabel = t(PHASE_KEYS[active.phase]);
        return <div className="flex flex-col gap-2 rounded-md bg-muted/60 p-3">
            <div className="flex items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-2 font-medium" aria-live="polite">
                    <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
                    {t("cloud.stories.render.progress", { phase: phaseLabel, percent: formatNumber(i18n.language, percent) })}
                </span>
                <Button type="button" size="sm" variant="ghost" onClick={active.cancel}>{t("common:actions.cancel")}</Button>
            </div>
            <div role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={phaseLabel}
                className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-primary transition-[width] duration-200" style={{ width: `${percent}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">{t("cloud.stories.render.keepTabOpen")}</p>
        </div>;
    }
    if (!take) return null;
    if (takeIsRunning(take)) return <div className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite"><Loader2 className="size-4 animate-spin" aria-hidden />{runningText}</div>;
    if (take.status === "succeeded" && take.assetId) return <Finished take={take} story={story} label={label} />;
    if (take.status === "canceled") return <p className="text-sm text-muted-foreground">{t(isOwnKeyMode() ? "cloud.stories.render.canceledFree" : "cloud.stories.render.canceled")}</p>;
    if (take.status === "failed") return <p className="text-sm text-destructive">{failedText}</p>;
    return null;
}

/** The animatic: keyframes held for their shots, with their lines and captions, before any clip is made. */
export function AnimaticCard({ story, busy, actions }: { story: StoryRecord; busy: boolean; actions: ShotActions }) {
    const { t } = useTranslation(["workbench", "common", "errors"]);
    const ownKey = isOwnKeyMode();
    const balance = useCredits();
    const [starting, setStarting] = useState(false);
    const active = useActiveRender(story.id, "animatic");
    const supported = useBrowserRenderSupport(renderSize(story.aspect, "720p"));
    const plan = animaticPlan(story);
    const take = story.animatic;
    const running = take ? takeIsRunning(take) : false;
    const tooLong = plan !== null && plan.durationSec > RENDER_LIMITS.maxDurationSec;
    const short = !ownKey && plan !== null && balance !== undefined && balance.available < plan.credits;
    const price = !ownKey && plan ? t("common:credits.amount", { count: plan.credits }) : undefined;
    const label = t(take ? "cloud.stories.animatic.again" : "cloud.stories.animatic.make");
    const make = () => {
        actions.onFailure(undefined);
        setStarting(true);
        storiesApi.animatic(story.id).then((result) => actions.onStory(result.story, { charged: !ownKey }), actions.onFailure).finally(() => setStarting(false));
    };
    return <Card title={t("cloud.stories.animatic.title")} hint={t("cloud.stories.animatic.hint")}>
        <TakeState take={take} active={active} story={story} label={t("cloud.stories.animatic.title")} runningText={t("cloud.stories.animatic.running")} failedText={t("cloud.stories.animatic.failed")} />
        {plan ? plan.skipped ? <p className="text-sm text-muted-foreground">{t("cloud.stories.skipped", { count: plan.skipped })}</p> : null
            : <p className="text-sm text-muted-foreground">{t("cloud.stories.noKeyframes")}</p>}
        {supported === false ? <p role="alert" className="text-sm text-destructive">{t("cloud.stories.render.unsupportedBrowser")}</p> : null}
        {plan && tooLong ? <p role="alert" className="text-sm text-destructive">{t("cloud.stories.render.tooLong", { length: formatDuration(plan.durationSec), max: formatDuration(STORY_LIMITS.maxTargetSec) })}</p> : null}
        {busy && !running && !active ? <p className="text-sm text-muted-foreground">{t("cloud.stories.render.wait")}</p> : null}
        {short ? <p className="text-sm text-destructive">{t("errors:INSUFFICIENT_CREDITS")}</p> : null}
        <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" disabled={supported === false || !plan || tooLong || busy || running || Boolean(active) || starting || short} onClick={make}>
                {starting ? t("cloud.stories.starting") : price ? `${label} · ${price}` : label}
            </Button>
            {short ? <Button type="button" size="sm" variant="outline" onClick={() => openBuyCredits("buy")}>{t("common:credits.buyAction")}</Button> : null}
        </div>
    </Card>;
}

/**
 * The finished video: each shot's clip (or its keyframe, held, while it has none) with its line and captions and the
 * story's music under it, at 720p or 1080p; and what the story has cost so far, per finished minute too.
 */
export function RenderCard({ story, busy, actions }: { story: StoryRecord; busy: boolean; actions: ShotActions }) {
    const { t } = useTranslation(["workbench", "common", "errors"]);
    const ownKey = isOwnKeyMode();
    const balance = useCredits();
    const [resolution, setResolution] = useState<RenderResolution>("720p");
    const [starting, setStarting] = useState(false);
    const [savingMusic, setSavingMusic] = useState(false);
    const file = useRef<HTMLInputElement>(null);
    const active = useActiveRender(story.id, "render");
    const supported = useBrowserRenderSupport(renderSize(story.aspect, resolution));
    const plan = storyRenderPlan(story, resolution);
    const take = story.render;
    const builtinMusicId = useBuiltinAudioId(story.style.musicAssetId);
    const running = take ? takeIsRunning(take) : false;
    const tooLong = plan !== null && plan.durationSec > RENDER_LIMITS.maxDurationSec;
    const short = !ownKey && plan !== null && balance !== undefined && balance.available < plan.credits;
    const stills = plan ? plan.request.clips.length - plan.clips : 0;
    const amount = (count: number) => t("common:credits.amount", { count });
    const perMinute = plan ? storyMinuteCredits(story.spentCredits, plan.durationSec) : null;
    const label = t(take ? "cloud.stories.render.again" : "cloud.stories.render.make");

    const make = () => {
        actions.onFailure(undefined);
        setStarting(true);
        storiesApi.render(story.id, { resolution }).then((result) => actions.onStory(result.story, { charged: !ownKey }), actions.onFailure).finally(() => setStarting(false));
    };
    const applyMusicId = async (musicAssetId?: string) => {
        actions.onFailure(undefined);
        setSavingMusic(true);
        try {
            const { musicAssetId: _old, ...style } = story.style;
            const { story: updated } = await storiesApi.update(story.id, { version: story.version, style: { ...style, ...(musicAssetId ? { musicAssetId } : {}) } });
            actions.onStory(updated);
        } catch (error) {
            actions.onFailure(error);
        } finally {
            setSavingMusic(false);
        }
    };
    const setMusic = async (picked: File | null) => {
        if (!picked) {
            await applyMusicId(undefined);
            return;
        }
        actions.onFailure(undefined);
        setSavingMusic(true);
        try {
            const musicAssetId = (await storiesApi.upload(picked)).asset.id;
            await applyMusicId(musicAssetId);
        } catch (error) {
            actions.onFailure(error);
            setSavingMusic(false);
        }
    };

    return <Card title={t("cloud.stories.render.title")} hint={t("cloud.stories.render.hint")}>
        <TakeState take={take} active={active} story={story} label={story.title || story.idea} runningText={t("cloud.stories.render.running")} failedText={t("cloud.stories.render.failed")} />
        <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">{t("cloud.stories.music.label")}</span>
            <div>
                <input ref={file} type="file" accept="audio/*" className="hidden" onChange={(event) => {
                    const picked = event.target.files?.[0];
                    event.target.value = "";
                    if (picked) void setMusic(picked);
                }} />
                {story.style.musicAssetId
                    ? <div className="flex flex-col gap-2">
                        <div>
                            <Chip selected disabled={savingMusic} onClick={() => void setMusic(null)}><X className="size-3.5" aria-hidden />{savingMusic ? t("cloud.stories.music.saving") : t("cloud.stories.music.remove")}</Chip>
                        </div>
                        <AssetAudio assetId={story.style.musicAssetId} label={t("cloud.stories.music.label")} />
                    </div>
                    : <Chip selected={false} disabled={savingMusic} onClick={() => file.current?.click()}><Music className="size-3.5" aria-hidden />{savingMusic ? t("cloud.stories.music.saving") : t("cloud.stories.music.add")}</Chip>}
            </div>
            <BuiltinBgmPicker
                compact
                activeId={builtinMusicId}
                hasBgm={Boolean(story.style.musicAssetId)}
                disabled={savingMusic}
                onPick={(picked) => void applyMusicId(picked.assetId)}
            />
            <p className="text-xs text-muted-foreground">{t("cloud.stories.music.hint")}</p>
        </div>
        <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">{t("cloud.stories.render.quality")}</span>
            <div className="flex gap-2">
                {RENDER_RESOLUTIONS.map((value) => <Chip key={value} selected={resolution === value} disabled={Boolean(active) || running} onClick={() => setResolution(value)}>{t(`cloud.stories.render.quality_${value}`)}</Chip>)}
            </div>
        </div>
        {plan ? <>
            {stills ? <p className="text-sm text-muted-foreground">{t("cloud.stories.render.stills", { count: stills })}</p> : null}
            {plan.skipped ? <p className="text-sm text-muted-foreground">{t("cloud.stories.skipped", { count: plan.skipped })}</p> : null}
            {plan.hidden ? <p className="text-sm text-muted-foreground">{t("cloud.stories.timeline.hiddenCount", { count: plan.hidden })}</p> : null}
            {busy && !running && !active ? <p className="text-sm text-muted-foreground">{t("cloud.stories.render.wait")}</p> : null}
        </> : <p className="text-sm text-muted-foreground">{t("cloud.stories.noKeyframes")}</p>}
        {supported === false ? <p role="alert" className="text-sm text-destructive">{t("cloud.stories.render.unsupportedBrowser")}</p> : null}
        {plan && tooLong ? <p role="alert" className="text-sm text-destructive">{t("cloud.stories.render.tooLong", { length: formatDuration(plan.durationSec), max: formatDuration(STORY_LIMITS.maxTargetSec) })}</p> : null}
        {short ? <p className="text-sm text-destructive">{t("errors:INSUFFICIENT_CREDITS")}</p> : null}
        <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={supported === false || !plan || tooLong || busy || running || Boolean(active) || starting || short} onClick={make}>
                {starting ? t("cloud.stories.starting") : !ownKey && plan ? `${label} · ${amount(plan.credits)}` : label}
            </Button>
            {short ? <Button type="button" size="sm" variant="outline" onClick={() => openBuyCredits("buy")}>{t("common:credits.buyAction")}</Button> : null}
        </div>
        {!ownKey && story.spentCredits > 0 ? <p className="text-sm text-muted-foreground">
            {perMinute === null ? t("cloud.stories.costSoFar", { credits: amount(story.spentCredits) })
                : t("cloud.stories.costPerMinute", { credits: amount(story.spentCredits), perMinute: amount(perMinute) })}
        </p> : null}
    </Card>;
}
