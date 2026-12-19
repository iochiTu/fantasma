import { SHOT_TRANSITIONS, STORY_LIMITS, STORY_STEPS, storyVideoModel, type Shot, type ShotInput, type StoryRecord } from "@fantasmai/contracts";
import { formatDuration, formatList, formatNumber } from "@fantasmai/i18n";
import { useMutation } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { errorCode, api } from "../../api";
import { useAuth } from "../../auth";
import { AiConsentGate } from "../../components/aiConsent";
import { Failure, IconButton, IdeaFields, StoryFrame, StoryStep, useFieldStyle, type IdeaValues } from "../../components/story";
import { StoryboardStep } from "../../components/storyBoard";
import { ClipsStep } from "../../components/storyClips";
import { CastStep } from "../../components/storyCast";
import { RefCard, RefThumb, type RefDraft } from "../../components/storyRefs";
import { Card, Chip, confirmDestructive, EmptyState, LoadingCards, PrimaryButton, Row, Screen, SectionLabel, TextButton } from "../../components/ui";
import { forgetStory, storyChanged, useModels, useStory } from "../../queries";
import { space, useTheme } from "../../theme";

/** A saved story (PLAN.md §6.3): the five-step stepper: Idea, Script, Cast & look, Storyboard, and Clips & export. */
export default function StoryScreen() {
    return <AiConsentGate><StoryLoader /></AiConsentGate>;
}

function StoryLoader() {
    const { t } = useTranslation(["mobile", "common", "errors"]);
    const router = useRouter();
    const auth = useAuth();
    const { id = "" } = useLocalSearchParams<{ id: string }>();
    const query = useStory(id);
    if (auth.status === "signedOut") return <Screen>
        <EmptyState icon="film-outline" title={t("story.title")} hint={t("story.signInHint")} />
        <PrimaryButton label={t("auth.signInToGenerate")} onPress={() => router.push("/sign-in")} />
    </Screen>;
    if (!query.data) {
        if (!query.error) return <Screen><LoadingCards /></Screen>;
        const code = errorCode(query.error);
        return <Screen>
            <EmptyState icon="film-outline" title={code === "NOT_FOUND" ? t("story.notFound") : t(`errors:${code}`)} hint="" />
            {code === "NOT_FOUND" ? null : <TextButton label={t("common:actions.retry")} onPress={() => void query.refetch()} />}
        </Screen>;
    }
    return <StoryStepper key={id} story={query.data.story} reload={() => void query.refetch()} />;
}

function StoryStepper({ story, reload }: { story: StoryRecord; reload: () => void }) {
    const { t } = useTranslation(["mobile", "common"]);
    const router = useRouter();
    // A saved story already has its idea (the story was made from it), so it opens at its last saved step (at least Script).
    const [step, setStep] = useState(() => Math.max(1, STORY_STEPS.indexOf(story.step)));
    const goStep = (next: number) => {
        setStep(next);
        const stepKey = STORY_STEPS[next];
        if (!stepKey || stepKey === story.step) return;
        void api.updateStory(story.id, { version: story.version, step: stepKey })
            .then(({ story: saved }) => storyChanged(saved))
            .catch(() => undefined);
    };
    const leave = () => {
        if (router.canGoBack()) router.back();
        else router.replace("/projects");
    };
    const remove = useMutation({
        mutationFn: () => api.deleteStory(story.id),
        onSuccess: () => {
            forgetStory(story.id);
            leave();
        },
    });
    const continueNext = useMutation({
        mutationFn: () => api.createStory({
            idea: t("story.nextEpisodeIdea", { title: story.title || story.idea }),
            previousStoryId: story.id,
        }),
        onSuccess: ({ story: saved }) => {
            storyChanged(saved);
            router.push({ pathname: "/story/[id]", params: { id: saved.id } });
        },
    });
    return <StoryFrame.Provider value={{
        title: story.title || story.idea, step, select: goStep,
        problem: remove.error ? <Failure error={remove.error} reload={() => { remove.reset(); reload(); }} />
            : continueNext.error ? <Failure error={continueNext.error} reload={() => { continueNext.reset(); reload(); }} /> : null,
        end: <View style={{ gap: space.sm }}>
            <PrimaryButton
                variant="secondary"
                disabled={continueNext.isPending || remove.isPending}
                loading={continueNext.isPending}
                label={continueNext.isPending ? t("story.creatingNextEpisode") : t("story.nextEpisode")}
                onPress={() => continueNext.mutate()}
            />
            <TextButton tone="danger" disabled={remove.isPending || continueNext.isPending}
                label={remove.isPending ? t("common:actions.deleting") : t("story.delete")}
                onPress={() => confirmDestructive(t("story.delete"), t("story.confirmDelete"), t("story.delete"), () => remove.mutate())} />
        </View>,
    }}>
        {step === 0 ? <IdeaStep story={story} reload={reload} onNext={() => goStep(1)} />
            : step === 1 ? <ScriptStep story={story} reload={reload} onBack={() => goStep(0)} onNext={() => goStep(2)} />
                : step === 2 ? <CastStep story={story} reload={reload} onBack={() => goStep(1)} onNext={() => goStep(3)} />
                : step === 3 ? <StoryboardStep story={story} reload={reload} onBack={() => goStep(2)} onNext={() => goStep(4)} />
                : <ClipsStep story={story} reload={reload} onBack={() => goStep(3)} onDone={leave} />}
    </StoryFrame.Provider>;
}

const ideaOf = (story: StoryRecord): IdeaValues => ({ idea: story.idea, targetSec: story.targetSec, aspect: story.aspect, preset: story.style.preset });

/** The Idea step of a saved story: Next saves what changed. */
function IdeaStep({ story, reload, onNext }: { story: StoryRecord; reload: () => void; onNext: () => void }) {
    const { t } = useTranslation(["mobile", "common"]);
    const theme = useTheme();
    const field = useFieldStyle();
    const [values, setValues] = useState(() => ideaOf(story));
    const [title, setTitle] = useState(story.title);
    const [logline, setLogline] = useState(story.logline);
    const [failure, setFailure] = useState<unknown>();
    // When the story changes (saved here, or reloaded), start again from what the server has.
    const [base, setBase] = useState(story.version);
    if (base !== story.version) {
        setBase(story.version);
        setValues(ideaOf(story));
        setTitle(story.title);
        setLogline(story.logline);
        setFailure(undefined);
    }
    const dirty = JSON.stringify(values) !== JSON.stringify(ideaOf(story)) || title.trim() !== story.title || logline.trim() !== story.logline;
    const save = useMutation({
        mutationFn: () => api.updateStory(story.id, {
            version: story.version, title: title.trim(), idea: values.idea.trim(), logline: logline.trim(), targetSec: values.targetSec, aspect: values.aspect,
            style: { ...story.style, preset: values.preset },
        }),
        onMutate: () => setFailure(undefined),
        onSuccess: ({ story: saved }) => {
            storyChanged(saved);
            onNext();
        },
        onError: setFailure,
    });
    return <StoryStep error={failure} reload={reload} dirty={dirty} loading={save.isPending}
        nextLabel={save.isPending ? t("common:actions.saving") : t("common:actions.next")}
        nextDisabled={!values.idea.trim()} onNext={() => (dirty ? save.mutate() : onNext())}>
        <Card>
            <SectionLabel>{t("story.storyTitle")}</SectionLabel>
            <TextInput value={title} onChangeText={setTitle} editable={!save.isPending} maxLength={STORY_LIMITS.titleChars} placeholder={t("story.titlePlaceholder")}
                placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.storyTitle")} style={field} />
            <SectionLabel>{t("story.ideaLabel")}</SectionLabel>
            <IdeaFields value={values} onChange={setValues} editable={!save.isPending} />
            {story.logline || story.scenes.length ? <>
                <SectionLabel>{t("story.logline")}</SectionLabel>
                <TextInput value={logline} onChangeText={setLogline} editable={!save.isPending} multiline maxLength={STORY_LIMITS.loglineChars}
                    accessibilityLabel={t("story.logline")} style={[field, { minHeight: 60, textAlignVertical: "top" }]} />
            </> : null}
        </Card>
    </StoryStep>;
}

/** `locationKey`: the key of the background (a RefDraft) the scene happens in. */
type SceneDraft = { key: string; id?: string; title: string; summary: string; targetSec?: number; locationKey?: string; shots: Shot[] };

const byOrder = <T extends { order: number }>(a: T, b: T) => a.order - b.order;
const scenesOf = (story: StoryRecord): SceneDraft[] => [...story.scenes].sort(byOrder).map((scene) => ({
    key: scene.id, id: scene.id, title: scene.title, summary: scene.summary, targetSec: scene.targetSec, locationKey: scene.locationId, shots: [...scene.shots].sort(byOrder),
}));
const refsOf = (items: { id: string; name: string; description: string; refAssetIds: string[]; locked: boolean }[]): RefDraft[] =>
    items.map((item) => ({ key: item.id, id: item.id, name: item.name, description: item.description, refAssetIds: item.refAssetIds, locked: item.locked }));
/**
 * What the Script step can change: the scenes' order, titles, summaries and backgrounds, every shot's fields,
 * and the characters and backgrounds themselves.
 */
const scriptEdits = (scenes: SceneDraft[], cast: RefDraft[], places: RefDraft[]) => JSON.stringify([
    scenes.map((scene) => [
        scene.id ?? null, scene.title.trim(), scene.summary.trim(), scene.locationKey ?? null,
        scene.shots.map((shot) => [
            shot.id, shot.description.trim(), shot.camera.trim(), shot.durationSec,
            shot.characterIds, (shot.dialogue ?? "").trim(), (shot.voiceover ?? "").trim(), shot.transition,
        ]),
    ]),
    [cast, places].map((list) => list.map((item) => [item.id ?? null, item.name.trim(), item.description.trim(), item.refAssetIds])),
]);
const refInput = (item: RefDraft) => ({ id: item.key, name: item.name.trim(), description: item.description.trim(), refAssetIds: item.refAssetIds });
const shotInput = (shot: Shot): ShotInput => ({
    ...(shot.id.startsWith("local-shot-") ? {} : { id: shot.id }),
    description: shot.description.trim(),
    camera: shot.camera.trim(),
    durationSec: shot.durationSec,
    characterIds: shot.characterIds,
    ...(shot.dialogue?.trim() ? { dialogue: shot.dialogue.trim() } : {}),
    ...(shot.voiceover?.trim() ? { voiceover: shot.voiceover.trim() } : {}),
    transition: shot.transition,
});
let newScenes = 0;
let newRefs = 0;
let newShots = 0;
const SHOT_SECONDS = [3, 4, 5, 6, 8, 10] as const;

/**
 * The Script step: the AI drafts the outline, the user edits and orders the scenes (saved together), and
 * each saved scene gets its shots drafted, again with an optional note. Characters and backgrounds carry
 * reference images from the library so they look the same in every scene; each scene picks its background,
 * keeping the last one or moving somewhere new.
 */
function ScriptStep({ story, reload, onBack, onNext }: { story: StoryRecord; reload: () => void; onBack: () => void; onNext: () => void }) {
    const { t, i18n } = useTranslation(["mobile", "common", "story"]);
    const theme = useTheme();
    const models = useModels();
    // Shot lengths are snapped to what the clips' model makes.
    const videoModel = storyVideoModel(models.data?.models ?? []);
    const [scenes, setScenes] = useState(() => scenesOf(story));
    const [cast, setCast] = useState(() => refsOf(story.cast));
    const [places, setPlaces] = useState(() => refsOf(story.locations));
    const [open, setOpen] = useState<string[]>([]);
    // A background made from a scene's "New background" is edited in that scene until it is saved.
    const [bornIn, setBornIn] = useState<Record<string, string>>({});
    const [failure, setFailure] = useState<unknown>();
    const reset = () => {
        setScenes(scenesOf(story));
        setCast(refsOf(story.cast));
        setPlaces(refsOf(story.locations));
        setOpen([]);
        setBornIn({});
    };
    const [base, setBase] = useState(story.version);
    if (base !== story.version) {
        setBase(story.version);
        reset();
        setFailure(undefined);
    }
    const [notes, setNotes] = useState<Record<string, string>>({});
    const [spent, setSpent] = useState<number>();
    const drafted = (result: { story: StoryRecord; credits: number }) => {
        storyChanged(result.story, { charged: true });
        setSpent(result.credits);
    };
    const draftScript = useMutation({
        mutationFn: () => api.draftStoryScript(story.id, story.version),
        onMutate: () => setFailure(undefined),
        onSuccess: (result) => drafted(result),
        onError: setFailure,
    });
    const draftShots = useMutation({
        mutationFn: (sceneId: string) => api.draftSceneShots(story.id, sceneId, { version: story.version, note: notes[sceneId]?.trim() || undefined, videoModelId: videoModel?.id }),
        onMutate: () => setFailure(undefined),
        onSuccess: (result, sceneId) => { drafted(result); setNotes((current) => ({ ...current, [sceneId]: "" })); },
        onError: setFailure,
    });
    const save = useMutation({
        mutationFn: () => api.saveStoryScript(story.id, {
            version: story.version,
            cast: cast.map(refInput),
            // New backgrounds go up under their temporary keys, which scenes name until the server gives them ids.
            locations: places.map(refInput),
            scenes: scenes.map((scene) => ({
                id: scene.id, title: scene.title.trim(), summary: scene.summary.trim(), targetSec: scene.targetSec, locationId: scene.locationKey, shots: scene.shots.map(shotInput),
            })),
        }),
        onMutate: () => setFailure(undefined),
        onSuccess: ({ story: saved }) => storyChanged(saved),
        onError: setFailure,
    });
    const busy = draftScript.isPending || draftShots.isPending || save.isPending;
    const dirty = scriptEdits(scenes, cast, places) !== scriptEdits(scenesOf(story), refsOf(story.cast), refsOf(story.locations));
    const missingTitle = scenes.some((scene) => !scene.title.trim());
    const missingName = [...cast, ...places].some((item) => !item.name.trim());
    const missingShot = scenes.some((scene) => scene.shots.some((shot) => !shot.description.trim()));
    const update = (key: string, patch: Partial<SceneDraft>) => setScenes((current) => current.map((scene) => (scene.key === key ? { ...scene, ...patch } : scene)));
    const toggle = (key: string) => setOpen((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
    const patchRef = (set: typeof setCast, key: string, patch: Partial<RefDraft>) => set((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
    const addRef = (set: typeof setCast, openIt = true) => {
        const key = `new-${++newRefs}`;
        set((current) => [...current, { key, name: "", description: "", refAssetIds: [] }]);
        if (openIt) setOpen((current) => [...current, key]);
        return key;
    };
    const newPlaceFor = (sceneKey: string) => {
        const key = addRef(setPlaces, false);
        setBornIn((current) => ({ ...current, [key]: sceneKey }));
        update(sceneKey, { locationKey: key });
    };
    const removePlace = (key: string) => {
        setPlaces((current) => current.filter((item) => item.key !== key));
        setScenes((current) => current.map((scene) => (scene.locationKey === key ? { ...scene, locationKey: undefined } : scene)));
    };
    const scenesAt = (key: string) => scenes.flatMap((scene, index) => (scene.locationKey === key ? [index + 1] : []));
    const move = (index: number, by: number) => setScenes((current) => {
        const next = [...current];
        const [moved] = next.splice(index, 1);
        next.splice(index + by, 0, moved);
        return next;
    });
    // The draft's scenes, so the summary follows removals before they are saved.
    const totalSec = scenes.reduce((sum, scene) => sum + scene.shots.reduce((total, shot) => total + shot.durationSec, 0), 0);
    const credits = (count: number) => t("common:credits.amount", { count });

    return <StoryStep error={failure} reload={reload} onBack={onBack} dirty={dirty} loading={save.isPending}
        nextLabel={save.isPending ? t("common:actions.saving") : dirty ? t("common:actions.save") : t("common:actions.next")}
        nextDisabled={busy || (dirty ? missingTitle || missingName || missingShot : !story.scenes.length)}
        onNext={() => dirty ? save.mutate() : onNext()}>
        {spent ? <Text accessibilityLiveRegion="polite" style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{t("story.spent", { credits: credits(spent) })}</Text> : null}
        {story.logline && story.scenes.length ? <Text style={{ color: theme.text, fontSize: 16, lineHeight: 22, fontStyle: "italic" }}>{story.logline}</Text> : null}
        <SectionLabel>{t("story.cast")}</SectionLabel>
        <Card>
            <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{t("story.castHint")}</Text>
            {cast.map((item) => <RefCard key={item.key} item={item} kind="character" editable={!busy && !item.locked} open={open.includes(item.key)} onToggle={() => toggle(item.key)}
                onChange={(patch) => patchRef(setCast, item.key, patch)} onRemove={() => setCast((current) => current.filter((other) => other.key !== item.key))} />)}
            {cast.length < STORY_LIMITS.maxCast ? <Row><Chip icon="add" label={t("story.addCharacter")} onPress={busy ? undefined : () => addRef(setCast)} /></Row> : null}
        </Card>
        <SectionLabel>{t("story.backgrounds")}</SectionLabel>
        <Card>
            <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{t("story.backgroundsHint")}</Text>
            {places.map((item) => {
                const at = scenesAt(item.key);
                return <RefCard key={item.key} item={item} kind="background" editable={!busy && !item.locked} open={open.includes(item.key)} onToggle={() => toggle(item.key)}
                    onChange={(patch) => patchRef(setPlaces, item.key, patch)} onRemove={() => removePlace(item.key)}
                    footnote={at.length ? t("story.usedInScenes", { count: at.length, scenes: formatList(i18n.language, at.map((number) => formatNumber(i18n.language, number))) }) : t("story.notUsed")} />;
            })}
            {places.length < STORY_LIMITS.maxLocations ? <Row><Chip icon="add" label={t("story.addBackground")} onPress={busy ? undefined : () => addRef(setPlaces)} /></Row> : null}
        </Card>
        {!story.scenes.length ? <Card>
            <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>{t("story.draftScriptHint")}</Text>
            <PrimaryButton label={draftScript.isPending ? t("story.draftingScript") : t("story.draftScript")} disabled={busy || dirty} loading={draftScript.isPending} onPress={() => draftScript.mutate()} />
        </Card> : <>
            <SectionLabel>{t("story.scenes")}</SectionLabel>
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>
                {totalSec ? t("story.scenesSummary", { scenes: t("story.sceneCount", { count: scenes.length }), length: formatDuration(totalSec) }) : t("story.sceneCount", { count: scenes.length })}
            </Text>
            {scenes.map((scene, index) => <SceneCard
                key={scene.key}
                scene={scene}
                index={index}
                count={scenes.length}
                cast={cast}
                places={places}
                onNewPlace={() => newPlaceFor(scene.key)}
                placeEditor={(() => {
                    const place = places.find((item) => item.key === scene.locationKey);
                    return place && !place.id && bornIn[place.key] === scene.key
                        ? <RefCard item={place} kind="background" editable={!busy} open onToggle={() => undefined}
                            onChange={(patch) => patchRef(setPlaces, place.key, patch)} onRemove={() => removePlace(place.key)} />
                        : null;
                })()}
                language={i18n.language}
                editable={!busy}
                onChange={(patch) => update(scene.key, patch)}
                onMove={(by) => move(index, by)}
                onRemove={() => setScenes((current) => current.filter((item) => item.key !== scene.key))}
                note={scene.id ? notes[scene.id] ?? "" : ""}
                onNote={(note) => scene.id && setNotes((current) => ({ ...current, [scene.id!]: note }))}
                drafting={draftShots.isPending && draftShots.variables === scene.id}
                canDraft={Boolean(scene.id) && !dirty && !busy}
                onDraft={() => scene.id && draftShots.mutate(scene.id)}
            />)}
            {scenes.length < STORY_LIMITS.maxScenes ? <Row style={{ justifyContent: "center" }}>
                {/* A new scene stays where the last one is, until it picks another background. */}
                <Chip icon="add" label={t("story.addScene")} onPress={busy ? undefined : () => setScenes((current) => [...current, { key: `scene-${++newScenes}`, title: "", summary: "", locationKey: current.at(-1)?.locationKey, shots: [] }])} />
            </Row> : null}
            {dirty ? null : <TextButton
                label={draftScript.isPending ? t("story.draftingScript") : t("story.redraftScript")}
                disabled={busy}
                onPress={() => confirmDestructive(t("story.redraftScript"), t("story.confirmRedraft"), t("story.redraftScript"), () => draftScript.mutate())}
            />}
        </>}
        {dirty ? <Card>
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>{missingTitle ? t("story.missingTitle") : missingName ? t("story.missingName") : missingShot ? t("story.missingShot") : t("story.unsaved")}</Text>
            <TextButton label={t("story.discardChanges")} disabled={busy} onPress={reset} />
        </Card> : null}
    </StoryStep>;
}

function SceneCard({ scene, index, count, cast, places, onNewPlace, placeEditor, language, editable, onChange, onMove, onRemove, note, onNote, drafting, canDraft, onDraft }: {
    scene: SceneDraft; index: number; count: number; cast: RefDraft[]; places: RefDraft[]; onNewPlace: () => void; placeEditor: ReactNode; language: string; editable: boolean;
    onChange: (patch: Partial<SceneDraft>) => void; onMove: (by: number) => void; onRemove: () => void;
    note: string; onNote: (note: string) => void; drafting: boolean; canDraft: boolean; onDraft: () => void;
}) {
    const { t } = useTranslation(["mobile", "story"]);
    const theme = useTheme();
    const field = useFieldStyle();
    const [editingShotId, setEditingShotId] = useState<string | null>(null);
    const seconds = (value: number) => formatNumber(language, value, { style: "unit", unit: "second", unitDisplay: "short" });
    const names = new Map(cast.map((character) => [character.key, character.name]));
    const place = places.find((item) => item.key === scene.locationKey);
    const updateShot = (shotId: string, patch: Partial<Shot>) =>
        onChange({ shots: scene.shots.map((other) => (other.id === shotId ? { ...other, ...patch } : other)) });
    const moveShot = (shotIndex: number, by: number) => {
        const target = shotIndex + by;
        if (target < 0 || target >= scene.shots.length) return;
        const next = [...scene.shots];
        const [moved] = next.splice(shotIndex, 1);
        next.splice(target, 0, moved!);
        onChange({ shots: next });
    };
    const addShot = () => {
        const id = `local-shot-${++newShots}`;
        const created: Shot = {
            id, order: scene.shots.length, description: "", camera: "", durationSec: 4, characterIds: [],
            transition: "cut", takes: [], voiceTakes: [], clipTakes: [],
        };
        onChange({ shots: [...scene.shots, created] });
        setEditingShotId(id);
    };
    return <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
            <Text style={{ flex: 1, color: theme.text, fontSize: 15, fontWeight: "700" }}>
                {t("story:scene.label", { number: index + 1 })}
                {scene.targetSec ? <Text style={{ color: theme.textMuted, fontWeight: "400" }}>{` · ${t("story.about", { length: seconds(scene.targetSec) })}`}</Text> : null}
            </Text>
            <IconButton icon="chevron-up" label={t("story.moveUp")} disabled={!editable || index === 0} onPress={() => onMove(-1)} />
            <IconButton icon="chevron-down" label={t("story.moveDown")} disabled={!editable || index === count - 1} onPress={() => onMove(1)} />
            <IconButton icon="trash-outline" label={t("story.removeScene")} disabled={!editable} onPress={onRemove} />
        </View>
        <TextInput value={scene.title} onChangeText={(title) => onChange({ title })} editable={editable} maxLength={STORY_LIMITS.titleChars}
            placeholder={t("story.sceneTitle")} placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.sceneTitle")} style={[field, { fontWeight: "600" }]} />
        <TextInput value={scene.summary} onChangeText={(summary) => onChange({ summary })} editable={editable} multiline maxLength={2000}
            placeholder={t("story.sceneSummary")} placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.sceneSummary")}
            style={[field, { minHeight: 72, textAlignVertical: "top" }]} />
        <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600" }}>{t("story.background")}</Text>
        <Row>
            {places.map((item) => <Chip key={item.key} label={item.name.trim() || t("story.unnamedBackground")} selected={item.key === scene.locationKey}
                onPress={editable ? () => onChange({ locationKey: item.key === scene.locationKey ? undefined : item.key }) : undefined} />)}
            <Chip icon="add" label={t("story.newBackground")} onPress={editable ? onNewPlace : undefined} />
        </Row>
        {placeEditor ? <View style={{ borderLeftWidth: 2, borderLeftColor: theme.accentStory, paddingLeft: space.sm }}>{placeEditor}</View>
            : place?.refAssetIds.length ? <View style={{ flexDirection: "row", gap: space.xs }}>
                {place.refAssetIds.slice(0, 5).map((id) => <RefThumb key={id} assetId={id} size={40} />)}
            </View> : null}
        {scene.shots.length ? <View style={{ gap: space.sm, paddingTop: space.xs }}>
            {scene.shots.map((shot, number) => {
                const people = shot.characterIds.map((id) => names.get(id)).filter((name): name is string => Boolean(name));
                const expanded = editingShotId === shot.id;
                return <View key={shot.id} style={{ gap: space.xs, borderLeftWidth: 2, borderLeftColor: theme.accentStory, paddingLeft: space.sm }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                        <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setEditingShotId(expanded ? null : shot.id)}
                            style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.7 : 1 })}>
                            <Text style={{ color: theme.textMuted, fontSize: 12, fontWeight: "600" }}>
                                {[t("story:shot.label", { number: number + 1 }), seconds(shot.durationSec), shot.camera, people.length ? formatList(language, people) : ""].filter(Boolean).join(" · ")}
                            </Text>
                        </Pressable>
                        <IconButton icon={expanded ? "chevron-up" : "create-outline"} label={t("story.editShot")} disabled={!editable}
                            onPress={() => setEditingShotId(expanded ? null : shot.id)} />
                        <IconButton icon="arrow-up" label={t("story.moveUp")} disabled={!editable || number === 0} onPress={() => moveShot(number, -1)} />
                        <IconButton icon="arrow-down" label={t("story.moveDown")} disabled={!editable || number === scene.shots.length - 1} onPress={() => moveShot(number, 1)} />
                        <IconButton icon="trash-outline" label={t("story.removeShot")} disabled={!editable}
                            onPress={() => { if (expanded) setEditingShotId(null); onChange({ shots: scene.shots.filter((other) => other.id !== shot.id) }); }} />
                    </View>
                    {expanded ? <View style={{ gap: space.xs, paddingBottom: space.xs }}>
                        <TextInput value={shot.description} onChangeText={(description) => updateShot(shot.id, { description })} editable={editable} multiline maxLength={1000}
                            placeholder={t("story.shotDescription")} placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.shotDescription")}
                            style={[field, { minHeight: 60, textAlignVertical: "top" }]} />
                        <TextInput value={shot.camera} onChangeText={(camera) => updateShot(shot.id, { camera })} editable={editable} maxLength={200}
                            placeholder={t("story.shotCamera")} placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.shotCamera")} style={field} />
                        <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("story.shotDuration")}</Text>
                        <Row>
                            {SHOT_SECONDS.map((sec) => <Chip key={sec} label={seconds(sec)} selected={shot.durationSec === sec}
                                onPress={editable ? () => updateShot(shot.id, { durationSec: sec }) : undefined} />)}
                        </Row>
                        {cast.length ? <>
                            <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("story.cast")}</Text>
                            <Row>
                                {cast.map((member) => {
                                    const picked = shot.characterIds.includes(member.key);
                                    return <Chip key={member.key} label={member.name.trim() || t("story.unnamedCharacter")} selected={picked}
                                        onPress={editable ? () => updateShot(shot.id, {
                                            characterIds: picked ? shot.characterIds.filter((id) => id !== member.key) : [...shot.characterIds, member.key],
                                        }) : undefined} />;
                                })}
                            </Row>
                        </> : null}
                        <TextInput value={shot.dialogue ?? ""} onChangeText={(dialogue) => updateShot(shot.id, { dialogue: dialogue || undefined })} editable={editable} maxLength={1000}
                            placeholder={t("story.shotDialogue")} placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.shotDialogue")} style={field} />
                        <TextInput value={shot.voiceover ?? ""} onChangeText={(voiceover) => updateShot(shot.id, { voiceover: voiceover || undefined })} editable={editable} maxLength={1000}
                            placeholder={t("story.shotVoiceover")} placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.shotVoiceover")} style={field} />
                        {index > 0 || number > 0 ? <>
                            <Text style={{ color: theme.textMuted, fontSize: 12 }}>{t("story.transitionInto")}</Text>
                            <Row>
                                {SHOT_TRANSITIONS.map((transition) => <Chip key={transition} label={t(`story:transition.${transition}`)} selected={shot.transition === transition}
                                    onPress={editable ? () => updateShot(shot.id, { transition }) : undefined} />)}
                            </Row>
                        </> : null}
                    </View> : <Pressable onPress={editable ? () => setEditingShotId(shot.id) : undefined} style={({ pressed }) => ({ gap: 2, opacity: pressed ? 0.7 : 1 })}>
                        <Text style={{ color: shot.description ? theme.text : theme.textMuted, fontSize: 14, lineHeight: 20 }}>{shot.description || t("story.shotDescription")}</Text>
                        {shot.dialogue ? <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{t("story.dialogueLine", { line: shot.dialogue })}</Text> : null}
                        {shot.voiceover ? <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20, fontStyle: "italic" }}>{t("story.voiceoverLine", { line: shot.voiceover })}</Text> : null}
                    </Pressable>}
                </View>;
            })}
        </View> : <Text style={{ color: theme.textMuted, fontSize: 13 }}>{t("story.noShots")}</Text>}
        {scene.shots.length < STORY_LIMITS.maxShotsPerScene ? <Row>
            <Chip icon="add" label={t("story.addShot")} onPress={editable ? addShot : undefined} />
        </Row> : null}
        {scene.id ? <>
            <TextInput value={note} onChangeText={onNote} editable={editable} maxLength={STORY_LIMITS.noteChars} placeholder={t("story.shotNote")}
                placeholderTextColor={theme.textMuted} accessibilityLabel={t("story.shotNote")} style={field} />
            <TextButton label={drafting ? t("story.draftingShots") : scene.shots.length ? t("story.redraftShots") : t("story.draftShots")} disabled={!canDraft}
                onPress={() => scene.shots.length
                    ? confirmDestructive(t("story.redraftShots"), t("story.confirmRedraftShots"), t("story.redraftShots"), onDraft)
                    : onDraft()} />
        </> : null}
    </Card>;
}
