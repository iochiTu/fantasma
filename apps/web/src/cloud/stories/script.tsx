import {
    ASPECT_RATIO_KEYS, RENDER_LIMITS, SHOT_TRANSITIONS, STORY_LIMITS, STORY_TARGETS_SEC,
    type AspectRatio, type Scene, type Shot, type ShotTransition, type StoryRecord,
} from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { Dialog } from "radix-ui";
import { ArrowDown, ArrowUp, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { storiesApi } from "./api";
import { isOwnKeyMode } from "../mode";
import { Card, ModelSelect } from "./cards";
import { openChannelSettings, type StoryModelOption } from "./own-key";
import type { ShotActions } from "./shot";

type DraftShot = {
    id?: string;
    key: string;
    description: string;
    camera: string;
    durationSec: number;
    characterIds: string[];
    dialogue: string;
    voiceover: string;
    transition: ShotTransition;
};

type DraftScene = {
    id?: string;
    key: string;
    title: string;
    summary: string;
    targetSec?: number;
    locationId?: string;
    shots: DraftShot[];
};

const ASPECTS: readonly AspectRatio[] = ["16:9", "9:16", "1:1"];
const TARGETS = STORY_TARGETS_SEC.filter((sec) => sec <= RENDER_LIMITS.maxDurationSec);
const SHOT_SECONDS = [3, 4, 5, 6, 8, 10] as const;

let localSeq = 0;
const nextKey = (prefix: string) => `${prefix}_${++localSeq}`;

function toDraftScenes(scenes: Scene[]): DraftScene[] {
    return [...scenes]
        .sort((a, b) => a.order - b.order)
        .map((scene) => ({
            id: scene.id,
            key: scene.id,
            title: scene.title,
            summary: scene.summary,
            targetSec: scene.targetSec,
            locationId: scene.locationId,
            shots: [...scene.shots]
                .sort((a, b) => a.order - b.order)
                .map((shot: Shot) => ({
                    id: shot.id,
                    key: shot.id,
                    description: shot.description,
                    camera: shot.camera,
                    durationSec: shot.durationSec,
                    characterIds: [...shot.characterIds],
                    dialogue: shot.dialogue ?? "",
                    voiceover: shot.voiceover ?? "",
                    transition: shot.transition,
                })),
        }));
}

function moveItem<T>(items: T[], index: number, delta: -1 | 1): T[] {
    const target = index + delta;
    if (target < 0 || target >= items.length) return items;
    const next = [...items];
    const [picked] = next.splice(index, 1);
    next.splice(target, 0, picked!);
    return next;
}

/**
 * Full Web Script & Shot Editor: edit story metadata, draft outline/scene shots with the text model,
 * and manually add, edit, reorder or remove scenes and shots.
 */
export function ScriptEditor({ story, videoModelId, textModels = [], textModel, onTextModelChange, actions }: {
    story: StoryRecord;
    videoModelId?: string;
    textModels?: StoryModelOption[];
    textModel?: StoryModelOption;
    onTextModelChange?: (id: string) => void;
    actions: ShotActions;
}) {
    const { t } = useTranslation(["workbench", "common", "story"]);
    const ownKey = isOwnKeyMode();
    const missingTextModel = ownKey && !textModel;
    const [title, setTitle] = useState(story.title);
    const [logline, setLogline] = useState(story.logline);
    const [idea, setIdea] = useState(story.idea);
    const [aspect, setAspect] = useState<AspectRatio>(story.aspect);
    const [targetSec, setTargetSec] = useState(story.targetSec);
    const [metaDirty, setMetaDirty] = useState(false);
    const [savingMeta, setSavingMeta] = useState(false);

    const [scenes, setScenes] = useState<DraftScene[]>(() => toDraftScenes(story.scenes));
    const [scriptDirty, setScriptDirty] = useState(false);
    const [savingScript, setSavingScript] = useState(false);

    const [draftingOutline, setDraftingOutline] = useState(false);
    const [confirmRedraft, setConfirmRedraft] = useState(false);
    const [draftingSceneId, setDraftingSceneId] = useState<string | null>(null);
    const [sceneNotes, setSceneNotes] = useState<Record<string, string>>({});

    // Re-sync local editors when the story version changes externally (unless actively editing that section).
    useEffect(() => {
        if (!metaDirty) {
            setTitle(story.title);
            setLogline(story.logline);
            setIdea(story.idea);
            setAspect(story.aspect);
            setTargetSec(story.targetSec);
        }
    }, [story.version, story.title, story.logline, story.idea, story.aspect, story.targetSec, metaDirty]);

    useEffect(() => {
        if (!scriptDirty) setScenes(toDraftScenes(story.scenes));
    }, [story.version, story.scenes, scriptDirty]);

    const saveMeta = async () => {
        if (!idea.trim() || savingMeta) return;
        actions.onFailure(undefined);
        setSavingMeta(true);
        try {
            const { story: updated } = await storiesApi.update(story.id, {
                version: story.version,
                title: title.trim(),
                logline: logline.trim(),
                idea: idea.trim(),
                aspect,
                targetSec,
            });
            setMetaDirty(false);
            actions.onStory(updated);
        } catch (error) {
            actions.onFailure(error);
        } finally {
            setSavingMeta(false);
        }
    };

    const runDraftOutline = async () => {
        actions.onFailure(undefined);
        setConfirmRedraft(false);
        setDraftingOutline(true);
        try {
            const result = await storiesApi.draftScript(story.id, story.version, textModel?.id);
            setScriptDirty(false);
            setMetaDirty(false);
            actions.onStory(result.story, { charged: result.credits > 0 });
        } catch (error) {
            actions.onFailure(error);
        } finally {
            setDraftingOutline(false);
        }
    };

    const runDraftSceneShots = async (sceneId: string) => {
        actions.onFailure(undefined);
        setDraftingSceneId(sceneId);
        try {
            const note = sceneNotes[sceneId]?.trim() || undefined;
            const result = await storiesApi.draftSceneShots(story.id, sceneId, {
                version: story.version,
                ...(note ? { note } : {}),
                ...(videoModelId ? { videoModelId } : {}),
                ...(textModel ? { textModelId: textModel.id } : {}),
            });
            setScriptDirty(false);
            setSceneNotes((current) => ({ ...current, [sceneId]: "" }));
            actions.onStory(result.story, { charged: result.credits > 0 });
        } catch (error) {
            actions.onFailure(error);
        } finally {
            setDraftingSceneId(null);
        }
    };

    const saveScript = async () => {
        if (savingScript) return;
        actions.onFailure(undefined);
        setSavingScript(true);
        try {
            const payload = scenes.map((scene, index) => ({
                ...(scene.id ? { id: scene.id } : {}),
                title: scene.title.trim() || t("story:scene.label", { number: index + 1 }),
                summary: scene.summary.trim(),
                ...(scene.targetSec ? { targetSec: scene.targetSec } : {}),
                ...(scene.locationId ? { locationId: scene.locationId } : {}),
                shots: scene.shots
                    .filter((shot) => shot.description.trim().length > 0)
                    .map((shot) => ({
                        ...(shot.id ? { id: shot.id } : {}),
                        description: shot.description.trim(),
                        camera: shot.camera.trim(),
                        durationSec: Math.min(30, Math.max(1, Number(shot.durationSec) || 4)),
                        characterIds: shot.characterIds,
                        ...(shot.dialogue.trim() ? { dialogue: shot.dialogue.trim() } : {}),
                        ...(shot.voiceover.trim() ? { voiceover: shot.voiceover.trim() } : {}),
                        transition: shot.transition,
                    })),
            }));
            const { story: updated } = await storiesApi.saveScript(story.id, { version: story.version, scenes: payload });
            setScriptDirty(false);
            actions.onStory(updated);
        } catch (error) {
            actions.onFailure(error);
        } finally {
            setSavingScript(false);
        }
    };

    const updateScenes = (updater: (current: DraftScene[]) => DraftScene[]) => {
        setScenes(updater);
        setScriptDirty(true);
    };

    const addScene = () => updateScenes((current) => [
        ...current,
        { key: nextKey("sc"), title: t("story:scene.label", { number: current.length + 1 }), summary: "", shots: [] },
    ]);

    const addShot = (sceneIndex: number) => updateScenes((current) => current.map((scene, idx) => idx !== sceneIndex ? scene : {
        ...scene,
        shots: [...scene.shots, { key: nextKey("sh"), description: "", camera: "", durationSec: 4, characterIds: [], dialogue: "", voiceover: "", transition: "cut" }],
    }));

    const patchShot = (sceneIndex: number, shotIndex: number, patch: Partial<DraftShot>) =>
        updateScenes((current) => current.map((scene, sIdx) => sIdx !== sceneIndex ? scene : {
            ...scene,
            shots: scene.shots.map((shot, shIdx) => shIdx !== shotIndex ? shot : { ...shot, ...patch }),
        }));

    const toggleCharacter = (sceneIndex: number, shotIndex: number, characterId: string) => {
        const current = scenes[sceneIndex]?.shots[shotIndex]?.characterIds ?? [];
        const next = current.includes(characterId) ? current.filter((id) => id !== characterId) : [...current, characterId];
        patchShot(sceneIndex, shotIndex, { characterIds: next });
    };

    const busy = savingMeta || savingScript || draftingOutline || Boolean(draftingSceneId);

    return <div className="flex flex-col gap-6">
        <Card title={t("cloud.stories.author.detailsTitle")} hint={t("cloud.stories.author.detailsHint")}>
            <div className="grid gap-4 md:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-sm">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.stories.author.titleLabel")}</span>
                    <Input value={title} maxLength={STORY_LIMITS.titleChars} placeholder={t("cloud.stories.author.titlePlaceholder")}
                        onChange={(event) => { setTitle(event.target.value); setMetaDirty(true); }} />
                </label>
                <label className="flex flex-col gap-1.5 text-sm">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.stories.author.loglineLabel")}</span>
                    <Input value={logline} maxLength={STORY_LIMITS.loglineChars} placeholder={t("cloud.stories.author.loglinePlaceholder")}
                        onChange={(event) => { setLogline(event.target.value); setMetaDirty(true); }} />
                </label>
            </div>
            <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-xs font-medium text-muted-foreground">{t("cloud.stories.author.ideaLabel")}</span>
                <Textarea rows={3} value={idea} maxLength={STORY_LIMITS.ideaChars} placeholder={t("cloud.stories.author.ideaPlaceholder")}
                    onChange={(event) => { setIdea(event.target.value); setMetaDirty(true); }} />
            </label>
            <div className="flex flex-wrap items-center gap-6">
                <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.stories.author.aspectLabel")}</span>
                    <div className="flex flex-wrap gap-1.5">
                        {ASPECTS.map((value) => <Button key={value} type="button" size="xs" variant={aspect === value ? "default" : "outline"}
                            onClick={() => { setAspect(value); setMetaDirty(true); }}>{t(`story:aspect.${ASPECT_RATIO_KEYS[value]}`)}</Button>)}
                    </div>
                </div>
                <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t("cloud.stories.author.lengthLabel")}</span>
                    <div className="flex flex-wrap gap-1.5">
                        {TARGETS.map((sec) => <Button key={sec} type="button" size="xs" variant={targetSec === sec ? "default" : "outline"}
                            onClick={() => { setTargetSec(sec); setMetaDirty(true); }}>{formatDuration(sec)}</Button>)}
                    </div>
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {metaDirty ? <>
                    <Button type="button" size="sm" disabled={busy || !idea.trim()} onClick={() => void saveMeta()}>
                        {savingMeta ? <Loader2 className="animate-spin" aria-hidden /> : null}{t("common:actions.save")}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setMetaDirty(false)}>{t("common:actions.cancel")}</Button>
                </> : null}
                <Button type="button" size="sm" variant="secondary" disabled={busy || metaDirty || missingTextModel}
                    onClick={() => scenes.length ? setConfirmRedraft(true) : void runDraftOutline()}>
                    {draftingOutline ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
                    {t(scenes.length ? "cloud.stories.author.redraftOutline" : "cloud.stories.author.draftOutline")}
                </Button>
            </div>
            {ownKey && textModels.length > 1 && onTextModelChange ? (
                <ModelSelect label={t("cloud.stories.modelLabel")} models={textModels} selected={textModel?.id} disabled={busy} onChange={onTextModelChange} />
            ) : null}
            {missingTextModel ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 px-3 py-2 text-xs">
                    <span className="text-muted-foreground">{t("cloud.ownKey.needTextModel")}</span>
                    <Button type="button" size="xs" variant="outline" onClick={openChannelSettings}>{t("cloud.ownKey.configureKeys")}</Button>
                </div>
            ) : null}
        </Card>

        <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
                <h2 className="text-lg font-semibold">{t("cloud.stories.author.scenesHeading")}</h2>
                <p className="text-xs text-muted-foreground">{t("cloud.stories.author.scenesHint")}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" disabled={busy || scenes.length >= STORY_LIMITS.maxScenes} onClick={addScene}>
                    <Plus aria-hidden />{t("cloud.stories.author.addScene")}
                </Button>
                {scriptDirty ? <>
                    <Button type="button" size="sm" disabled={busy} onClick={() => void saveScript()}>
                        {savingScript ? <Loader2 className="animate-spin" aria-hidden /> : null}{t("cloud.stories.author.saveScript")}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setScenes(toDraftScenes(story.scenes)); setScriptDirty(false); }}>
                        {t("common:actions.cancel")}
                    </Button>
                </> : null}
            </div>
        </div>

        {!scenes.length ? <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
            <p>{t("cloud.stories.author.noScenes")}</p>
            <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={busy || metaDirty || missingTextModel} onClick={() => void runDraftOutline()}>
                    {draftingOutline ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
                    {t("cloud.stories.author.draftOutline")}
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={addScene}>
                    <Plus aria-hidden />{t("cloud.stories.author.addScene")}
                </Button>
            </div>
        </div> : <div className="flex flex-col gap-5">
            {scenes.map((scene, sceneIndex) => <section key={scene.key} className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="grid min-w-0 flex-1 gap-3 md:grid-cols-2">
                        <label className="flex flex-col gap-1 text-xs">
                            <span className="font-medium text-muted-foreground">{t("story:scene.label", { number: sceneIndex + 1 })}</span>
                            <Input value={scene.title} maxLength={STORY_LIMITS.titleChars}
                                onChange={(event) => updateScenes((cur) => cur.map((s, i) => i === sceneIndex ? { ...s, title: event.target.value } : s))} />
                        </label>
                        {story.locations.length ? <label className="flex flex-col gap-1 text-xs">
                            <span className="font-medium text-muted-foreground">{t("cloud.stories.author.locationLabel")}</span>
                            <select value={scene.locationId ?? ""} onChange={(event) => updateScenes((cur) => cur.map((s, i) => i === sceneIndex ? { ...s, locationId: event.target.value || undefined } : s))}
                                className="h-9 rounded-md border border-input bg-background px-3 text-sm">
                                <option value="">{t("cloud.stories.author.locationNone")}</option>
                                {story.locations.map((loc) => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
                            </select>
                        </label> : null}
                    </div>
                    <div className="flex items-center gap-1 pt-5">
                        <Button type="button" size="icon-xs" variant="ghost" disabled={sceneIndex === 0} aria-label={t("cloud.stories.author.moveUp")}
                            onClick={() => updateScenes((cur) => moveItem(cur, sceneIndex, -1))}><ArrowUp aria-hidden /></Button>
                        <Button type="button" size="icon-xs" variant="ghost" disabled={sceneIndex === scenes.length - 1} aria-label={t("cloud.stories.author.moveDown")}
                            onClick={() => updateScenes((cur) => moveItem(cur, sceneIndex, 1))}><ArrowDown aria-hidden /></Button>
                        <Button type="button" size="icon-xs" variant="ghost" aria-label={t("common:actions.delete")}
                            onClick={() => updateScenes((cur) => cur.filter((_, i) => i !== sceneIndex))}><Trash2 className="text-destructive" aria-hidden /></Button>
                    </div>
                </div>
                <Textarea rows={2} value={scene.summary} maxLength={2000} placeholder={t("cloud.stories.author.sceneSummaryPlaceholder")}
                    onChange={(event) => updateScenes((cur) => cur.map((s, i) => i === sceneIndex ? { ...s, summary: event.target.value } : s))} />

                {scene.id && !scriptDirty ? <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/60 p-2.5">
                    <Input className="min-w-48 flex-1 bg-background" value={sceneNotes[scene.id] ?? ""} maxLength={STORY_LIMITS.noteChars}
                        placeholder={t("cloud.stories.author.draftShotsNote")}
                        onChange={(event) => setSceneNotes((cur) => ({ ...cur, [scene.id!]: event.target.value }))} />
                    <Button type="button" size="sm" variant="secondary" disabled={busy || missingTextModel} onClick={() => void runDraftSceneShots(scene.id!)}>
                        {draftingSceneId === scene.id ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
                        {t(scene.shots.length ? "cloud.stories.author.redraftShots" : "cloud.stories.author.draftShots")}
                    </Button>
                </div> : null}

                <div className="flex flex-col gap-3">
                    {scene.shots.map((shot, shotIndex) => <div key={shot.key} className="flex flex-col gap-3 rounded-md border border-border/80 bg-background p-3">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-muted-foreground">{t("story:shot.label", { number: shotIndex + 1 })}</span>
                            <div className="flex items-center gap-1">
                                <Button type="button" size="icon-xs" variant="ghost" disabled={shotIndex === 0} aria-label={t("cloud.stories.author.moveUp")}
                                    onClick={() => updateScenes((cur) => cur.map((s, i) => i === sceneIndex ? { ...s, shots: moveItem(s.shots, shotIndex, -1) } : s))}><ArrowUp aria-hidden /></Button>
                                <Button type="button" size="icon-xs" variant="ghost" disabled={shotIndex === scene.shots.length - 1} aria-label={t("cloud.stories.author.moveDown")}
                                    onClick={() => updateScenes((cur) => cur.map((s, i) => i === sceneIndex ? { ...s, shots: moveItem(s.shots, shotIndex, 1) } : s))}><ArrowDown aria-hidden /></Button>
                                <Button type="button" size="icon-xs" variant="ghost" aria-label={t("common:actions.delete")}
                                    onClick={() => updateScenes((cur) => cur.map((s, i) => i === sceneIndex ? { ...s, shots: s.shots.filter((_, j) => j !== shotIndex) } : s))}><Trash2 className="text-destructive" aria-hidden /></Button>
                            </div>
                        </div>
                        <Textarea rows={2} value={shot.description} maxLength={1000} placeholder={t("cloud.stories.author.shotDescriptionPlaceholder")}
                            onChange={(event) => patchShot(sceneIndex, shotIndex, { description: event.target.value })} />
                        <div className="grid gap-3 md:grid-cols-3">
                            <label className="flex flex-col gap-1 text-xs">
                                <span className="text-muted-foreground">{t("cloud.stories.author.cameraLabel")}</span>
                                <Input value={shot.camera} maxLength={200} placeholder={t("cloud.stories.author.cameraPlaceholder")}
                                    onChange={(event) => patchShot(sceneIndex, shotIndex, { camera: event.target.value })} />
                            </label>
                            <div className="flex flex-col gap-1 text-xs">
                                <span className="text-muted-foreground">{t("cloud.stories.author.durationLabel")}</span>
                                <div className="flex flex-wrap gap-1">
                                    {SHOT_SECONDS.map((sec) => <Button key={sec} type="button" size="xs" variant={shot.durationSec === sec ? "default" : "outline"}
                                        onClick={() => patchShot(sceneIndex, shotIndex, { durationSec: sec })}>{sec}s</Button>)}
                                </div>
                            </div>
                            <div className="flex flex-col gap-1 text-xs">
                                <span className="text-muted-foreground">{t("cloud.stories.timeline.transition")}</span>
                                <div className="flex flex-wrap gap-1">
                                    {SHOT_TRANSITIONS.map((value) => <Button key={value} type="button" size="xs" variant={shot.transition === value ? "default" : "outline"}
                                        onClick={() => patchShot(sceneIndex, shotIndex, { transition: value })}>{t(`story:transition.${value}`)}</Button>)}
                                </div>
                            </div>
                        </div>
                        {story.cast.length ? <div className="flex flex-col gap-1 text-xs">
                            <span className="text-muted-foreground">{t("cloud.stories.author.castInShot")}</span>
                            <div className="flex flex-wrap gap-1.5">
                                {story.cast.map((member) => {
                                    const active = shot.characterIds.includes(member.id);
                                    return <Button key={member.id} type="button" size="xs" variant={active ? "default" : "outline"} aria-pressed={active}
                                        onClick={() => toggleCharacter(sceneIndex, shotIndex, member.id)}>{member.name}</Button>;
                                })}
                            </div>
                        </div> : null}
                        <div className="grid gap-3 md:grid-cols-2">
                            <label className="flex flex-col gap-1 text-xs">
                                <span className="text-muted-foreground">{t("cloud.stories.author.dialogueLabel")}</span>
                                <Input value={shot.dialogue} maxLength={1000} placeholder={t("cloud.stories.author.dialoguePlaceholder")}
                                    onChange={(event) => patchShot(sceneIndex, shotIndex, { dialogue: event.target.value })} />
                            </label>
                            <label className="flex flex-col gap-1 text-xs">
                                <span className="text-muted-foreground">{t("cloud.stories.author.voiceoverLabel")}</span>
                                <Input value={shot.voiceover} maxLength={1000} placeholder={t("cloud.stories.author.voiceoverPlaceholder")}
                                    onChange={(event) => patchShot(sceneIndex, shotIndex, { voiceover: event.target.value })} />
                            </label>
                        </div>
                    </div>)}
                    <div>
                        <Button type="button" size="sm" variant="outline" disabled={busy || scene.shots.length >= STORY_LIMITS.maxShotsPerScene} onClick={() => addShot(sceneIndex)}>
                            <Plus aria-hidden />{t("cloud.stories.author.addShot")}
                        </Button>
                    </div>
                </div>
            </section>)}
        </div>}

        <Dialog.Root open={confirmRedraft} onOpenChange={setConfirmRedraft}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[1100] bg-black/45" />
                <Dialog.Content className="fixed left-1/2 top-1/2 z-[1100] w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none">
                    <Dialog.Title className="text-base font-semibold">{t("cloud.stories.author.redraftConfirmTitle")}</Dialog.Title>
                    <Dialog.Description className="mt-2 text-sm text-muted-foreground">{t("cloud.stories.author.redraftConfirmBody")}</Dialog.Description>
                    <footer className="mt-5 flex justify-end gap-2">
                        <Button type="button" variant="outline" onClick={() => setConfirmRedraft(false)}>{t("common:actions.cancel")}</Button>
                        <Button type="button" variant="destructive" onClick={() => void runDraftOutline()}>{t("cloud.stories.author.redraftOutline")}</Button>
                    </footer>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    </div>;
}
