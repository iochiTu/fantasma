import {
    SPEECH_VOICES, STORY_LIMITS, takeIsRunning,
    type Character, type Location, type SpeechVoice, type StoryRecord, type Take,
} from "@fantasmai/contracts";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { Check, Loader2, Lock, Plus, Sparkles, Trash2, Unlock, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isOwnKeyMode } from "../mode";
import { storiesApi } from "./api";
import { Card } from "./cards";
import { AssetImage } from "./media";
import { openChannelSettings, type StoryModelOption } from "./own-key";
import type { ShotActions } from "./shot";

export const STYLE_PRESETS = [
    { value: "cinematic", key: "cinematic" },
    { value: "3d animation", key: "animation3d" },
    { value: "anime", key: "anime" },
    { value: "watercolor", key: "watercolor" },
    { value: "documentary", key: "documentary" },
    { value: "film noir", key: "noir" },
] as const;

const VOICE_KEYS = {
    "calm-woman": "cloud.stories.voices.calmWoman",
    "wise-woman": "cloud.stories.voices.wiseWoman",
    "friendly-man": "cloud.stories.voices.friendlyMan",
    "deep-man": "cloud.stories.voices.deepMan",
    "patient-man": "cloud.stories.voices.patientMan",
} as const satisfies Record<SpeechVoice, string>;

type DraftMember = {
    id?: string;
    key: string;
    name: string;
    description: string;
    voiceId?: string;
    refAssetIds: string[];
    locked: boolean;
    takes: Take[];
};

let castSeq = 0;
const nextKey = (prefix: string) => `${prefix}_${++castSeq}`;

const toDraftCast = (items: Character[]): DraftMember[] => items.map((c) => ({
    id: c.id, key: c.id, name: c.name, description: c.description, voiceId: c.voiceId, refAssetIds: [...c.refAssetIds], locked: c.locked, takes: c.takes,
}));

const toDraftLocations = (items: Location[]): DraftMember[] => items.map((l) => ({
    id: l.id, key: l.id, name: l.name, description: l.description, refAssetIds: [...l.refAssetIds], locked: l.locked, takes: l.takes,
}));

/**
 * Full Web Cast, Locations & Style Bible editor: manage style presets/palette/lighting/lens/negative/refs,
 * edit characters (with per-character voiceId) & locations, upload refs, generate reference sheets, and lock looks.
 */
export function CastAndLookEditor({ story, imageModel, actions }: {
    story: StoryRecord;
    imageModel?: StoryModelOption;
    actions: ShotActions;
}) {
    const { t } = useTranslation(["workbench", "common", "story"]);
    const [preset, setPreset] = useState(story.style.preset || "cinematic");
    const [palette, setPalette] = useState(story.style.palette || "");
    const [lighting, setLighting] = useState(story.style.lighting || "");
    const [lens, setLens] = useState(story.style.lens || "");
    const [negative, setNegative] = useState(story.style.negative || "");
    const [styleRefs, setStyleRefs] = useState<string[]>(story.style.refAssetIds);
    const [styleDirty, setStyleDirty] = useState(false);

    const [cast, setCast] = useState<DraftMember[]>(() => toDraftCast(story.cast));
    const [castDirty, setCastDirty] = useState(false);
    const [locations, setLocations] = useState<DraftMember[]>(() => toDraftLocations(story.locations));
    const [locationsDirty, setLocationsDirty] = useState(false);

    const [saving, setSaving] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [sheetNotes, setSheetNotes] = useState<Record<string, string>>({});
    const [startingSheet, setStartingSheet] = useState<string | null>(null);
    const styleFileRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!styleDirty) {
            setPreset(story.style.preset || "cinematic");
            setPalette(story.style.palette || "");
            setLighting(story.style.lighting || "");
            setLens(story.style.lens || "");
            setNegative(story.style.negative || "");
            setStyleRefs(story.style.refAssetIds);
        }
    }, [story.version, story.style, styleDirty]);

    useEffect(() => {
        if (!castDirty) setCast(toDraftCast(story.cast));
    }, [story.version, story.cast, castDirty]);

    useEffect(() => {
        if (!locationsDirty) setLocations(toDraftLocations(story.locations));
    }, [story.version, story.locations, locationsDirty]);

    const saveStyle = async (overrideRefs?: string[]) => {
        actions.onFailure(undefined);
        setSaving(true);
        try {
            const { story: updated } = await storiesApi.update(story.id, {
                version: story.version,
                style: {
                    ...story.style,
                    preset,
                    palette: palette.trim(),
                    lighting: lighting.trim(),
                    lens: lens.trim(),
                    negative: negative.trim(),
                    refAssetIds: overrideRefs ?? styleRefs,
                },
            });
            setStyleDirty(false);
            actions.onStory(updated);
        } catch (error) {
            actions.onFailure(error);
        } finally {
            setSaving(false);
        }
    };

    const uploadStyleRef = async (file: File) => {
        if (styleRefs.length >= STORY_LIMITS.maxRefAssets) return;
        actions.onFailure(undefined);
        setUploading(true);
        try {
            const { asset } = await storiesApi.upload(file);
            const next = [...styleRefs, asset.id];
            setStyleRefs(next);
            await saveStyle(next);
        } catch (error) {
            actions.onFailure(error);
        } finally {
            setUploading(false);
        }
    };

    const saveCast = async (nextList = cast) => {
        actions.onFailure(undefined);
        setSaving(true);
        try {
            const payload = nextList
                .filter((m) => m.name.trim().length > 0)
                .map((m) => ({
                    ...(m.id ? { id: m.id } : {}),
                    name: m.name.trim(),
                    description: m.description.trim(),
                    ...(m.voiceId ? { voiceId: m.voiceId } : {}),
                    refAssetIds: m.refAssetIds,
                    locked: m.locked,
                }));
            const { story: updated } = await storiesApi.update(story.id, { version: story.version, cast: payload });
            setCastDirty(false);
            actions.onStory(updated);
        } catch (error) {
            actions.onFailure(error);
        } finally {
            setSaving(false);
        }
    };

    const saveLocations = async (nextList = locations) => {
        actions.onFailure(undefined);
        setSaving(true);
        try {
            const payload = nextList
                .filter((m) => m.name.trim().length > 0)
                .map((m) => ({
                    ...(m.id ? { id: m.id } : {}),
                    name: m.name.trim(),
                    description: m.description.trim(),
                    refAssetIds: m.refAssetIds,
                    locked: m.locked,
                }));
            const { story: updated } = await storiesApi.update(story.id, { version: story.version, locations: payload });
            setLocationsDirty(false);
            actions.onStory(updated);
        } catch (error) {
            actions.onFailure(error);
        } finally {
            setSaving(false);
        }
    };

    const generateSheet = async (target: "character" | "location", targetId: string) => {
        actions.onFailure(undefined);
        setStartingSheet(targetId);
        try {
            const note = sheetNotes[targetId]?.trim() || undefined;
            const { story: updated } = await storiesApi.generateSheet(story.id, {
                target,
                targetId,
                ...(imageModel ? { modelId: imageModel.id } : {}),
                ...(note ? { note } : {}),
            });
            setSheetNotes((cur) => ({ ...cur, [targetId]: "" }));
            actions.onStory(updated, { charged: Boolean(imageModel?.catalog) });
        } catch (error) {
            actions.onFailure(error);
        } finally {
            setStartingSheet(null);
        }
    };

    const uploadMemberRef = async (kind: "character" | "location", index: number, file: File) => {
        actions.onFailure(undefined);
        setUploading(true);
        try {
            const { asset } = await storiesApi.upload(file);
            if (kind === "character") {
                const next = cast.map((m, i) => i === index && m.refAssetIds.length < STORY_LIMITS.maxRefAssets
                    ? { ...m, refAssetIds: [...m.refAssetIds, asset.id] } : m);
                setCast(next);
                await saveCast(next);
            } else {
                const next = locations.map((m, i) => i === index && m.refAssetIds.length < STORY_LIMITS.maxRefAssets
                    ? { ...m, refAssetIds: [...m.refAssetIds, asset.id] } : m);
                setLocations(next);
                await saveLocations(next);
            }
        } catch (error) {
            actions.onFailure(error);
        } finally {
            setUploading(false);
        }
    };

    const ownKey = isOwnKeyMode();
    const sheetPrice = imageModel?.catalog?.pricing.unit === "image" ? Math.ceil(imageModel.catalog.pricing.credits) : undefined;
    const busy = saving || uploading || Boolean(startingSheet);

    return <div className="flex flex-col gap-6">
        {ownKey && !imageModel ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm">
            <span className="text-muted-foreground">{t("cloud.ownKey.needModel")}</span>
            <Button type="button" size="sm" variant="outline" onClick={openChannelSettings}>{t("cloud.ownKey.configureKeys")}</Button>
        </div> : null}
        <Card title={t("cloud.stories.cast.styleTitle")} hint={t("cloud.stories.cast.styleHint")}>
            <div className="flex flex-wrap gap-1.5">
                {STYLE_PRESETS.map((item) => <Button key={item.value} type="button" size="xs" variant={preset === item.value ? "default" : "outline"}
                    onClick={() => { setPreset(item.value); setStyleDirty(true); }}>{t(`story:stylePresets.${item.key}`)}</Button>)}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs">
                    <span className="font-medium text-muted-foreground">{t("cloud.stories.cast.paletteLabel")}</span>
                    <Input value={palette} maxLength={300} placeholder={t("cloud.stories.cast.palettePlaceholder")}
                        onChange={(event) => { setPalette(event.target.value); setStyleDirty(true); }} />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                    <span className="font-medium text-muted-foreground">{t("cloud.stories.cast.lightingLabel")}</span>
                    <Input value={lighting} maxLength={300} placeholder={t("cloud.stories.cast.lightingPlaceholder")}
                        onChange={(event) => { setLighting(event.target.value); setStyleDirty(true); }} />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                    <span className="font-medium text-muted-foreground">{t("cloud.stories.cast.lensLabel")}</span>
                    <Input value={lens} maxLength={300} placeholder={t("cloud.stories.cast.lensPlaceholder")}
                        onChange={(event) => { setLens(event.target.value); setStyleDirty(true); }} />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                    <span className="font-medium text-muted-foreground">{t("cloud.stories.cast.negativeLabel")}</span>
                    <Input value={negative} maxLength={300} placeholder={t("cloud.stories.cast.negativePlaceholder")}
                        onChange={(event) => { setNegative(event.target.value); setStyleDirty(true); }} />
                </label>
            </div>
            <div className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">{t("cloud.stories.cast.styleRefs")}</span>
                <div className="flex flex-wrap items-center gap-2">
                    {styleRefs.map((assetId) => <div key={assetId} className="relative w-20">
                        <AssetImage assetId={assetId} aspect="1:1" alt="" className="w-20" />
                        <button type="button" aria-label={t("common:actions.delete")} disabled={busy}
                            onClick={() => { const next = styleRefs.filter((id) => id !== assetId); setStyleRefs(next); void saveStyle(next); }}
                            className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-destructive text-white">
                            <X className="size-3" aria-hidden />
                        </button>
                    </div>)}
                    <input ref={styleFileRef} type="file" accept="image/*" className="hidden" onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void uploadStyleRef(file);
                    }} />
                    {styleRefs.length < STORY_LIMITS.maxRefAssets ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => styleFileRef.current?.click()}>
                        <Upload className="size-3.5" aria-hidden />{t("cloud.stories.cast.uploadRef")}
                    </Button> : null}
                </div>
            </div>
            {styleDirty ? <div className="flex gap-2">
                <Button type="button" size="sm" disabled={busy} onClick={() => void saveStyle()}>{t("common:actions.save")}</Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setStyleDirty(false)}>{t("common:actions.cancel")}</Button>
            </div> : null}
        </Card>

        <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h2 className="text-lg font-semibold">{t("cloud.stories.cast.castTitle")}</h2>
                    <p className="text-xs text-muted-foreground">{t("cloud.stories.cast.castHint")}</p>
                </div>
                <div className="flex gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={busy || cast.length >= STORY_LIMITS.maxCast}
                        onClick={() => { setCast((cur) => [...cur, { key: nextKey("ch"), name: "", description: "", refAssetIds: [], locked: false, takes: [] }]); setCastDirty(true); }}>
                        <Plus aria-hidden />{t("cloud.stories.cast.addCharacter")}
                    </Button>
                    {castDirty ? <>
                        <Button type="button" size="sm" disabled={busy} onClick={() => void saveCast()}>{t("common:actions.save")}</Button>
                        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setCast(toDraftCast(story.cast)); setCastDirty(false); }}>{t("common:actions.cancel")}</Button>
                    </> : null}
                </div>
            </div>
            {!cast.length ? <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">{t("cloud.stories.cast.noCast")}</p>
                : <div className="grid gap-4 lg:grid-cols-2">
                    {cast.map((member, index) => <MemberCard key={member.key} kind="character" member={member} busy={busy} dirty={castDirty}
                        sheetPrice={sheetPrice} note={member.id ? (sheetNotes[member.id] ?? "") : ""} startingSheet={startingSheet === member.id}
                        hasImageModel={Boolean(imageModel)}
                        onChangeNote={(value) => { if (member.id) setSheetNotes((cur) => ({ ...cur, [member.id!]: value })); }}
                        onPatch={(patch) => { setCast((cur) => cur.map((item, i) => i === index ? { ...item, ...patch } : item)); setCastDirty(true); }}
                        onToggleLock={() => {
                            const next = cast.map((item, i) => i === index ? { ...item, locked: !item.locked } : item);
                            setCast(next);
                            if (!castDirty) void saveCast(next);
                        }}
                        onToggleTakeRef={(assetId) => {
                            const has = member.refAssetIds.includes(assetId);
                            const refs = has ? member.refAssetIds.filter((id) => id !== assetId)
                                : member.refAssetIds.length < STORY_LIMITS.maxRefAssets ? [...member.refAssetIds, assetId] : member.refAssetIds;
                            const next = cast.map((item, i) => i === index ? { ...item, refAssetIds: refs } : item);
                            setCast(next);
                            if (!castDirty) void saveCast(next);
                        }}
                        onRemove={() => { setCast((cur) => cur.filter((_, i) => i !== index)); setCastDirty(true); }}
                        onUploadRef={(file) => void uploadMemberRef("character", index, file)}
                        onGenerateSheet={() => { if (member.id) void generateSheet("character", member.id); }}
                    />)}
                </div>}
        </section>

        <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h2 className="text-lg font-semibold">{t("cloud.stories.cast.locationsTitle")}</h2>
                    <p className="text-xs text-muted-foreground">{t("cloud.stories.cast.locationsHint")}</p>
                </div>
                <div className="flex gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={busy || locations.length >= STORY_LIMITS.maxLocations}
                        onClick={() => { setLocations((cur) => [...cur, { key: nextKey("loc"), name: "", description: "", refAssetIds: [], locked: false, takes: [] }]); setLocationsDirty(true); }}>
                        <Plus aria-hidden />{t("cloud.stories.cast.addLocation")}
                    </Button>
                    {locationsDirty ? <>
                        <Button type="button" size="sm" disabled={busy} onClick={() => void saveLocations()}>{t("common:actions.save")}</Button>
                        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setLocations(toDraftLocations(story.locations)); setLocationsDirty(false); }}>{t("common:actions.cancel")}</Button>
                    </> : null}
                </div>
            </div>
            {!locations.length ? <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">{t("cloud.stories.cast.noLocations")}</p>
                : <div className="grid gap-4 lg:grid-cols-2">
                    {locations.map((member, index) => <MemberCard key={member.key} kind="location" member={member} busy={busy} dirty={locationsDirty}
                        sheetPrice={sheetPrice} note={member.id ? (sheetNotes[member.id] ?? "") : ""} startingSheet={startingSheet === member.id}
                        hasImageModel={Boolean(imageModel)}
                        onChangeNote={(value) => { if (member.id) setSheetNotes((cur) => ({ ...cur, [member.id!]: value })); }}
                        onPatch={(patch) => { setLocations((cur) => cur.map((item, i) => i === index ? { ...item, ...patch } : item)); setLocationsDirty(true); }}
                        onToggleLock={() => {
                            const next = locations.map((item, i) => i === index ? { ...item, locked: !item.locked } : item);
                            setLocations(next);
                            if (!locationsDirty) void saveLocations(next);
                        }}
                        onToggleTakeRef={(assetId) => {
                            const has = member.refAssetIds.includes(assetId);
                            const refs = has ? member.refAssetIds.filter((id) => id !== assetId)
                                : member.refAssetIds.length < STORY_LIMITS.maxRefAssets ? [...member.refAssetIds, assetId] : member.refAssetIds;
                            const next = locations.map((item, i) => i === index ? { ...item, refAssetIds: refs } : item);
                            setLocations(next);
                            if (!locationsDirty) void saveLocations(next);
                        }}
                        onRemove={() => { setLocations((cur) => cur.filter((_, i) => i !== index)); setLocationsDirty(true); }}
                        onUploadRef={(file) => void uploadMemberRef("location", index, file)}
                        onGenerateSheet={() => { if (member.id) void generateSheet("location", member.id); }}
                    />)}
                </div>}
        </section>
    </div>;
}

function MemberCard({ kind, member, busy, dirty, sheetPrice, note, startingSheet, hasImageModel, onChangeNote, onPatch, onToggleLock, onToggleTakeRef, onRemove, onUploadRef, onGenerateSheet }: {
    kind: "character" | "location";
    member: DraftMember;
    busy: boolean;
    dirty: boolean;
    sheetPrice?: number;
    note: string;
    startingSheet: boolean;
    hasImageModel: boolean;
    onChangeNote: (value: string) => void;
    onPatch: (patch: Partial<DraftMember>) => void;
    onToggleLock: () => void;
    onToggleTakeRef: (assetId: string) => void;
    onRemove: () => void;
    onUploadRef: (file: File) => void;
    onGenerateSheet: () => void;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const fileRef = useRef<HTMLInputElement>(null);
    const running = member.takes.some(takeIsRunning);
    const price = sheetPrice !== undefined ? t("common:credits.amount", { count: sheetPrice }) : undefined;

    return <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
        <div className="flex items-center gap-2">
            <Input value={member.name} maxLength={60} disabled={member.locked} placeholder={t(kind === "character" ? "cloud.stories.cast.characterName" : "cloud.stories.cast.locationName")}
                onChange={(event) => onPatch({ name: event.target.value })} />
            {member.id ? <Button type="button" size="icon-sm" variant={member.locked ? "default" : "outline"} disabled={busy}
                aria-label={t(member.locked ? "cloud.stories.cast.unlock" : "cloud.stories.cast.lock")}
                title={t(member.locked ? "cloud.stories.cast.unlock" : "cloud.stories.cast.lock")}
                onClick={onToggleLock}>
                {member.locked ? <Lock className="size-4" aria-hidden /> : <Unlock className="size-4" aria-hidden />}
            </Button> : null}
            <Button type="button" size="icon-sm" variant="ghost" disabled={busy || member.locked} aria-label={t("common:actions.delete")} onClick={onRemove}>
                <Trash2 className="size-4 text-destructive" aria-hidden />
            </Button>
        </div>
        <Textarea rows={2} value={member.description} maxLength={1000} disabled={member.locked}
            placeholder={t(kind === "character" ? "cloud.stories.cast.characterDesc" : "cloud.stories.cast.locationDesc")}
            onChange={(event) => onPatch({ description: event.target.value })} />
        {kind === "character" ? <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">{t("cloud.stories.cast.characterVoice")}</span>
            <div className="flex flex-wrap gap-1">
                <Button type="button" size="xs" variant={!member.voiceId ? "default" : "outline"} disabled={member.locked}
                    onClick={() => onPatch({ voiceId: undefined })}>{t("cloud.stories.cast.storyVoiceDefault")}</Button>
                {SPEECH_VOICES.map((id) => <Button key={id} type="button" size="xs" variant={member.voiceId === id ? "default" : "outline"} disabled={member.locked}
                    onClick={() => onPatch({ voiceId: id })}>{t(VOICE_KEYS[id])}</Button>)}
            </div>
        </div> : null}

        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
                {member.refAssetIds.map((assetId) => <div key={assetId} className="relative w-16">
                    <AssetImage assetId={assetId} aspect="1:1" alt="" className="w-16" />
                    {!member.locked ? <button type="button" aria-label={t("common:actions.delete")} disabled={busy}
                        onClick={() => onToggleTakeRef(assetId)}
                        className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-destructive text-white">
                        <X className="size-3" aria-hidden />
                    </button> : null}
                </div>)}
                <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) onUploadRef(file);
                }} />
                {!member.locked && member.refAssetIds.length < STORY_LIMITS.maxRefAssets ? <Button type="button" size="xs" variant="outline" disabled={busy || dirty} onClick={() => fileRef.current?.click()}>
                    <Upload className="size-3" aria-hidden />{t("cloud.stories.cast.uploadRef")}
                </Button> : null}
            </div>

            {member.takes.length ? <div className="flex gap-2 overflow-x-auto pb-1">
                {member.takes.map((take) => {
                    const ready = take.status === "succeeded" && Boolean(take.assetId);
                    const picked = Boolean(take.assetId && member.refAssetIds.includes(take.assetId));
                    return <button key={take.id} type="button" disabled={busy || member.locked || !ready}
                        onClick={() => { if (take.assetId) onToggleTakeRef(take.assetId); }}
                        className={`relative w-20 shrink-0 rounded-md outline-offset-2 ${picked ? "outline-2 outline-primary" : "hover:opacity-85"}`}>
                        <AssetImage assetId={ready ? take.assetId : undefined} aspect="1:1" running={takeIsRunning(take)} alt="" className="w-20" />
                        {picked ? <span className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"><Check className="size-2.5" aria-hidden /></span> : null}
                    </button>;
                })}
            </div> : null}

            {member.id && !member.locked ? <div className="flex flex-wrap gap-2">
                <Input className="min-w-36 flex-1" value={note} maxLength={STORY_LIMITS.noteChars} disabled={busy || dirty}
                    placeholder={t("cloud.stories.cast.sheetNote")} onChange={(event) => onChangeNote(event.target.value)} />
                <Button type="button" size="sm" variant="secondary" disabled={busy || dirty || running || !hasImageModel} onClick={onGenerateSheet}>
                    {startingSheet || running ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
                    {price ? `${t("cloud.stories.cast.makeSheet")} · ${price}` : t("cloud.stories.cast.makeSheet")}
                </Button>
            </div> : null}
        </div>
    </div>;
}
