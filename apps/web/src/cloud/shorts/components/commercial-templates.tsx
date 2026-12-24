import { SHORT_LIMITS, SPEECH_VOICES, type BuiltinBgmId, type SpeechVoice } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { BookOpen, Clapperboard, House, LayoutTemplate, Mic, Newspaper, Presentation, ShoppingBag, WandSparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { estimateShortCredits, isShortsOwnKey, plannedSeconds } from "../pipeline";
import { useShortRenderSupport } from "../render-price";
import { SHOT_PROMPT_CHARS } from "../script";
import { saveShortProject, makeShortProject, type ShortCharacter, type ShortProject } from "../store";
import { composeTemplate, createTemplateProject, QUICK_TEMPLATE_IDS, templateDraft, templates, visibleRole, type TemplateId, type TemplateText } from "../templates";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ensureBuiltinAudioAsset, recommendedBgmForTemplate, stopAudioPreview } from "../audio-library";
import { bgmLabelKey } from "./builtin-audio-picker";
import { readReferenceLibrary } from "./reference-library";
import { TemplatePreviewCard } from "./template-preview";
import { VOICE_KEYS, VoiceProfileSelect } from "./voice-profiles";

const icons = {
    ad: ShoppingBag, faceless: Mic, drama: Clapperboard, news: Newspaper,
    animation: WandSparkles, explainer: BookOpen, realEstate: House, presenter: Presentation,
};
const templateIds = Object.keys(templates) as TemplateId[];

async function attachRecommendedBgm(built: ShortProject, bgmId: BuiltinBgmId, title: string): Promise<ShortProject> {
    if (built.bgm) return built;
    try {
        const { assetId } = await ensureBuiltinAudioAsset(bgmId, title);
        return { ...built, bgm: { assetId, title, volume: 0.22, duck: true } };
    } catch {
        return built;
    }
}

export function CommercialTemplates({ project, busy, onCreated }: {
    project: ShortProject;
    busy: boolean;
    onCreated: (id: string) => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [library, setLibrary] = useState<ShortCharacter[]>([]);
    const [id, setId] = useState<TemplateId>("ad");
    const [drafts, setDrafts] = useState<Partial<Record<TemplateId, ReturnType<typeof templateDraft>>>>({});
    const draft = drafts[id];
    const hostVoice = id === "presenter" ? draft?.roles[0]?.reference?.voiceProfile : undefined;
    const updateProject = (fields: Partial<ShortProject>) => {
        if (draft) setDrafts({ ...drafts, [id]: { ...draft, project: { ...draft.project, ...fields } } });
    };
    const text = (key: TemplateText) => t(`cloud.shorts.templates.${key}`, { lng: project.contentLocale });
    const choose = (key: TemplateId) => {
        setId(key);
        if (!drafts[key]) setDrafts({ ...drafts, [key]: templateDraft(project, key, text) });
    };
    useEffect(() => {
        if (!open) return;
        let active = true;
        readReferenceLibrary().then((items) => {
            if (active) setLibrary(items);
        }).catch(() => { if (active) setError(t("cloud.shorts.templates.loadFailed")); });
        return () => { active = false; };
    }, [open, t]);

    const result = draft && composeTemplate(id, draft);
    useShortRenderSupport();
    const estimate = result && estimateShortCredits(result);
    const references = [...(project.cast ?? []), ...library];
    const tooLong = result?.shots.findIndex((shot) => shot.prompt.length > SHOT_PROMPT_CHARS) ?? -1;
    const valid = result && result.title && tooLong < 0
        && draft?.project.shots.every((shot) => shot.prompt.trim()) && draft.roles.every((role) => role.reference || role.name.trim());
    async function create() {
        if (!result || !valid || saving || busy) return;
        setSaving(true);
        try {
            const bgmId = recommendedBgmForTemplate(id);
            const built = await attachRecommendedBgm(result, bgmId, t(bgmLabelKey(bgmId)));
            await saveShortProject(built);
            setOpen(false);
            onCreated(built.id);
        } catch {
            setError(t("cloud.stories.saveFailed"));
        } finally {
            setSaving(false);
        }
    }

    return <Dialog open={open} onOpenChange={(show) => {
        if (saving) return;
        if (show) {
            setError("");
            setLibrary([]);
            setDrafts({ [id]: templateDraft(project, id, text) });
        } else setDrafts({});
        setOpen(show);
    }}>
        <DialogTrigger asChild><Button type="button" disabled={busy} variant="outline">
            <LayoutTemplate aria-hidden />{t("cloud.shorts.templates.title")}
        </Button></DialogTrigger>
        <DialogContent className="workbench-dialog flex max-h-[92dvh] flex-col gap-3 overflow-y-auto p-4 sm:max-w-3xl sm:p-6">
            <DialogHeader>
                <DialogTitle>{t("cloud.shorts.templates.title")}</DialogTitle>
                <DialogDescription>{t("cloud.shorts.templates.hint")}</DialogDescription>
            </DialogHeader>
            <div className="sm:hidden">
                <Select value={id} disabled={saving} onValueChange={(key) => choose(key as TemplateId)}>
                    <SelectTrigger className="w-full" aria-label={t("cloud.shorts.templates.title")}><SelectValue /></SelectTrigger>
                    <SelectContent>{templateIds.map((key) =>
                        <SelectItem key={key} value={key}>{t(`cloud.shorts.templates.${key}`)}</SelectItem>)}</SelectContent>
                </Select>
            </div>
            <div role="group" aria-label={t("cloud.shorts.templates.title")} className="hidden grid-cols-4 gap-2 sm:grid">
                {templateIds.map((key) => {
                    const Icon = icons[key];
                    return <button type="button" key={key} disabled={saving} aria-pressed={id === key}
                        className="flex items-center gap-2 rounded-lg border border-border px-2.5 py-2 text-left text-sm font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-primary/10"
                        onClick={() => choose(key)}>
                        <Icon className="size-4 shrink-0" aria-hidden />{t(`cloud.shorts.templates.${key}`)}
                    </button>;
                })}
            </div>
            {draft && result && <fieldset key={id} disabled={saving} className="min-h-32 min-w-0 space-y-4 overflow-y-auto px-1 pb-2">
                {(id === "news" || id === "realEstate" || id === "presenter") &&
                    <p className="text-xs leading-relaxed text-muted-foreground">{t(`cloud.shorts.templates.${id}Note`)}</p>}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Input className="min-w-0 flex-1 basis-48 font-semibold" maxLength={120} value={draft.project.title}
                        aria-label={t("cloud.shorts.shots.videoTitleLabel")}
                        onChange={(event) => updateProject({ title: event.target.value })} />
                    <div className="flex gap-1">{(["9:16", "1:1", "16:9"] as const).map((aspectRatio) =>
                        <Button key={aspectRatio} size="sm" type="button" aria-pressed={result.aspectRatio === aspectRatio}
                            variant={result.aspectRatio === aspectRatio ? "secondary" : "ghost"}
                            onClick={() => updateProject({ aspectRatio })}>
                            {aspectRatio}
                        </Button>)}</div>
                </div>
                {templates[id].roles.map((role, index) => {
                    const slot = draft.roles[index]!;
                    const kind = role === "product" ? "product" : role === "property" ? "location" : "character";
                    const choices = references.filter((item) => (item.kind ?? "character") === kind)
                        .filter((item, i, items) => items.findIndex((entry) => entry.name.toLowerCase() === item.name.toLowerCase()) === i);
                    const update = (value: typeof slot) => setDrafts({ ...drafts, [id]: {
                        ...draft, roles: draft.roles.map((entry, i) => i === index ? value : entry),
                    } });
                    return <div key={role} className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-medium">{t(`cloud.shorts.templates.${role}`)}</span>
                        {choices.length > 0 && <Select value={slot.reference ? "ref:" + slot.reference.name : "custom"} disabled={saving} onValueChange={(name) => {
                            const member = choices.find((item) => "ref:" + item.name === name);
                            update({ ...slot, reference: member && { ...member, id: crypto.randomUUID(), allShots: false } });
                        }}>
                            <SelectTrigger className="min-w-0 max-w-full" aria-label={t(`cloud.shorts.templates.${role}`)}><SelectValue placeholder={t("cloud.shorts.templates.custom")} /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="custom">{t("cloud.shorts.templates.custom")}</SelectItem>
                                {choices.map((member) => <SelectItem key={member.id} value={"ref:" + member.name}
                                    disabled={draft.roles.some((other, i) => i !== index && other.reference?.name === member.name)}>{member.name}</SelectItem>)}
                            </SelectContent>
                        </Select>}
                        {!slot.reference && <Input className="min-w-0 flex-1 basis-48" value={slot.name}
                            aria-label={t(`cloud.shorts.templates.${role}`)} onChange={(event) => update({ name: event.target.value })} />}
                    </div>;
                })}
                {id !== "drama" && <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-medium">{t("cloud.stories.voice.label")}</span>
                    {hostVoice ? <span className="truncate">{[hostVoice.name, t(VOICE_KEYS[hostVoice.voice]), hostVoice.language].join(" · ")}</span> : <>
                        <Select value={result.voice} disabled={saving} onValueChange={(voice) => updateProject({ voice: voice as SpeechVoice, voiceProfile: undefined })}>
                            <SelectTrigger className="h-8 text-xs" aria-label={t("cloud.stories.voice.label")}><SelectValue /></SelectTrigger>
                            <SelectContent>{SPEECH_VOICES.map((voice) =>
                                <SelectItem key={voice} value={voice}>{t(VOICE_KEYS[voice])}</SelectItem>)}</SelectContent>
                        </Select>
                        <div className="min-w-0 flex-1 basis-48">
                            <VoiceProfileSelect value={result.voiceProfile} disabled={saving}
                                onChange={(voiceProfile) => updateProject({ voiceProfile, voice: voiceProfile?.voice ?? result.voice })} />
                        </div>
                    </>}
                </div>}
                {draft.project.shots.map((shot, i) => {
                    const edit = (field: "caption" | "prompt", value: string) => updateProject({
                        shots: draft.project.shots.map((entry, n) => n === i ? { ...entry, [field]: value } : entry),
                    });
                    const slot = visibleRole(id, i);
                    const role = slot === undefined ? undefined : draft.roles[slot];
                    return <div key={shot.id} className="space-y-2 border-t border-border pt-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <strong className="text-foreground">{t("cloud.shorts.shots.shotNumber", { number: i + 1 })}</strong>
                            {role?.reference?.name ?? role?.name ?? (id === "presenter" && t("cloud.shorts.templates.cutaway"))}
                            <span className="ml-auto">{t(`cloud.shorts.shots.kind_${shot.visualKind}`)} · {formatNumber(i18n.language, shot.durationSec, { style: "unit", unit: "second", unitDisplay: "short" })}</span>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                            <label className="space-y-1 text-xs">{t("cloud.shorts.shots.promptLabel")}
                                <Textarea value={shot.prompt} maxLength={SHOT_PROMPT_CHARS} rows={2} className="text-xs md:text-xs"
                                    aria-invalid={result.shots[i]!.prompt.length > SHOT_PROMPT_CHARS}
                                    onChange={(event) => edit("prompt", event.target.value.replace(/\n/g, " "))} />
                            </label>
                            <label className="space-y-1 text-xs">{t("cloud.shorts.shots.captionLabel")}
                                <Textarea value={shot.caption} maxLength={SHORT_LIMITS.captionChars} rows={2} className="text-xs md:text-xs"
                                    onChange={(event) => edit("caption", event.target.value.replace(/\n/g, " "))} />
                            </label>
                        </div>
                    </div>;
                })}
            </fieldset>}
            {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
            {tooLong >= 0 && <p role="alert" className="text-xs text-destructive">{t("cloud.shorts.cast.invalid", { number: tooLong + 1 })}</p>}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                {result && <span>{t(`cloud.shorts.styles.${result.stylePreset}`)} · {t("cloud.shorts.script.splitSummary", {
                    count: result.shots.length, duration: formatNumber(i18n.language, plannedSeconds(result), { style: "unit", unit: "second", unitDisplay: "short" }),
                })}</span>}
                {!isShortsOwnKey() && <span>{estimate ? t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: estimate.total }) }) : t("cloud.shorts.board.unpriced")}</span>}
                <Button type="button" disabled={busy || saving || !valid} onClick={() => void create()}>
                    {t(saving ? "common:actions.saving" : "cloud.shorts.templates.create")}
                </Button>
            </div>
        </DialogContent>
    </Dialog>;
}

/** One-click starter template buttons used by Home and Easy Studio. */
export function QuickTemplateChips({ project, disabled, onCreated, className, variant = "cards" }: {
    project?: ShortProject;
    disabled?: boolean;
    onCreated: (id: string) => void;
    className?: string;
    variant?: "compact" | "cards";
}) {
    const { t, i18n } = useTranslation("workbench");
    const [savingId, setSavingId] = useState<TemplateId | null>(null);
    const pick = async (key: TemplateId) => {
        if (disabled || savingId) return;
        stopAudioPreview();
        setSavingId(key);
        try {
            const source = project ?? makeShortProject(i18n.language);
            const bgmId = recommendedBgmForTemplate(key);
            const composed = createTemplateProject(source, key, (textKey) => t(`cloud.shorts.templates.${textKey}`, { lng: source.contentLocale }));
            const built = await attachRecommendedBgm(composed, bgmId, t(bgmLabelKey(bgmId)));
            const saved = await saveShortProject(built);
            onCreated(saved.id);
        } catch {
            toast.error(t("cloud.stories.saveFailed"), workbenchMessageOptions.error);
        } finally {
            setSavingId(null);
        }
    };
    if (variant === "compact") {
        return <div className={className ?? "flex flex-wrap gap-2"}>
            {QUICK_TEMPLATE_IDS.map((key) => {
                const Icon = icons[key];
                return <button key={key} type="button" disabled={disabled || Boolean(savingId)}
                    onClick={() => void pick(key)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent disabled:opacity-50">
                    <Icon className="size-3.5 shrink-0 text-primary" aria-hidden />
                    {t(`cloud.shorts.templates.${key}`)}
                </button>;
            })}
        </div>;
    }
    return <div className={className ?? "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"}>
        {QUICK_TEMPLATE_IDS.map((key) => {
            const Icon = icons[key];
            const sec = key === "ad" ? 15 : 30;
            const secText = formatNumber(i18n.language, sec, { style: "unit", unit: "second", unitDisplay: "short" });
            return <TemplatePreviewCard
                key={key}
                templateId={key}
                icon={Icon}
                title={t(`cloud.shorts.templates.${key}`)}
                description={t(`cloud.shorts.home.templateDesc_${key}`)}
                durationLabel={secText}
                disabled={disabled || Boolean(savingId)}
                saving={savingId === key}
                onSelect={() => void pick(key)}
            />;
        })}
    </div>;
}
