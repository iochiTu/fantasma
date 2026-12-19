import { SPEECH_VOICES, type SpeechVoice } from "@fantasmai/contracts";
import type { CanvasAssetInput } from "@infinite-canvas/plugin-sdk";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { AssetPickerModal } from "@workbench/components/canvas/asset-picker-modal";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { Check, FolderOpen, ImageOff, Loader2, Mic, Pencil, Plus, Sparkles, Trash2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Card } from "../../stories/cards";
import { useCredits } from "../../credits";
import { openBuyCredits } from "../../billing";
import { AssetImage } from "../../stories/media";
import { planCharacterSheet, problemMessage, resolvePickedAsset, saveUploadedShortAsset } from "../pipeline";
import { inShot, mentionable, resolveMentions, visualScriptLine } from "../script";
import { REFERENCE_KINDS, type ShortCharacter, type ShortProject, type ShortProjectShot } from "../store";
import { ReferenceLibrary } from "./reference-library";
import { VoiceProfileSelect } from "./voice-profiles";
import type { Question } from "./ask-dialog";

function Portrait({ id, size }: { id: string; size: string }) {
    const missing = useAssetStore((state) => state.hydrated && !state.assets.some((asset) => asset.id === id));
    const { t } = useTranslation("workbench");
    if (missing) return <span role="img" aria-label={t("cloud.shorts.errors.assetUnavailable")}
        className={`flex shrink-0 items-center justify-center rounded-md bg-muted text-destructive ${size}`}>
        <ImageOff className="size-4" aria-hidden />
    </span>;
    return <AssetImage assetId={id} aspect="1:1" alt="" thumb className={`${size} shrink-0`} />;
}

export function ShortCast({ project, busy, onUpdate, onAsk }: {
    project: ShortProject;
    busy: boolean;
    onUpdate: (updater: (current: ShortProject) => ShortProject) => void;
    onAsk: (question: Question) => void;
}) {
    const { t } = useTranslation(["workbench", "common", "errors"]);
    const [draft, setDraft] = useState<ShortCharacter>();
    const [sheet, setSheet] = useState<string>();
    const [generating, setGenerating] = useState<AbortController>();
    const credits = useCredits();
    useEffect(() => () => generating?.abort(), [generating]);
    const [picking, setPicking] = useState(false);
    const [uploading, setUploading] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const cast = project.cast ?? [];
    const unlocked = project.shots.filter((shot) => !shot.approvedFrame)
        .map((shot) => ({ shot, mentions: resolveMentions(shot.prompt, cast).ids }));
    const editing = cast.find((item) => item.id === draft?.id);
    const disabled = busy || uploading || Boolean(generating);
    const characters = cast.filter((member) => (member.kind ?? "character") === "character");

    function assignVoices() {
        const assignedIds = new Set(characters.map((member) => member.id));
        const allSameOrMissing = characters.every((member) => !member.voiceProfile)
            || new Set(characters.map((member) => member.voiceProfile?.voice).filter(Boolean)).size <= 1;
        const usedVoices = new Set<SpeechVoice>(
            allSameOrMissing ? [] : characters.map((member) => member.voiceProfile?.voice).filter((voice): voice is SpeechVoice => Boolean(voice)),
        );
        let cursor = 0;
        const nextVoice = (): SpeechVoice => {
            const unused = SPEECH_VOICES.find((voice) => !usedVoices.has(voice));
            const picked = unused ?? SPEECH_VOICES[cursor % SPEECH_VOICES.length]!;
            cursor += 1;
            usedVoices.add(picked);
            return picked;
        };
        onUpdate((current) => ({
            ...current,
            cast: (current.cast ?? []).map((member) => {
                if (!assignedIds.has(member.id)) return member;
                if (!allSameOrMissing && member.voiceProfile) return member;
                return {
                    ...member,
                    voiceProfile: { name: member.name, voice: nextVoice(), language: current.contentLocale },
                };
            }),
        }));
        toast.success(t("cloud.shorts.cast.voicesAssigned"), workbenchMessageOptions.success);
    }

    const duplicate = draft && cast.some((item) => item.id !== draft.id && item.name.toLowerCase() === draft.name.trim().toLowerCase());

    function reviewSheet(member: ShortCharacter) {
        try {
            const plan = planCharacterSheet(project, member);
            const insufficient = plan.cost !== null && credits && plan.cost > credits.available;
            const label = t("cloud.stories.cast.makeSheet");
            const generate = async () => {
                const controller = new AbortController();
                setGenerating(controller);
                try {
                    setSheet(await plan.generate(controller.signal));
                } catch (error) {
                    if (!controller.signal.aborted) toast.error(problemMessage(error, t("common:status.error")), workbenchMessageOptions.error);
                } finally {
                    setGenerating(undefined);
                }
            };
            onAsk({
                title: label,
                body: [
                    t("cloud.shorts.sheet.hint"), plan.model,
                    plan.cost === null ? t("cloud.shorts.board.channelCost")
                        : t("cloud.shorts.estimatedCost", { credits: t("common:credits.amount", { count: plan.cost }) }),
                    insufficient && t("errors:INSUFFICIENT_CREDITS"),
                ].filter(Boolean).join(" · "),
                actions: [insufficient ? { label: t("common:credits.buyAction"), run: () => openBuyCredits("buy") }
                    : { label, run: () => void generate() }],
            });
        } catch (error) {
            toast.error(problemMessage(error, t("common:status.error")), workbenchMessageOptions.error);
        }
    }

    function commit(character: ShortCharacter, remove = false) {
        onUpdate((current) => {
            const members = current.cast ?? [];
            const previous = members.find((item) => item.id === character.id);
            const next = remove ? members.filter((item) => item.id !== character.id)
                : previous ? members.map((item) => item.id === character.id ? character : item)
                : [...members, character];
            const reset = remove || previous?.allShots !== character.allShots;
            const drop = remove || !mentionable(character);
            const rewrite = previous && mentionable(previous) && (drop || previous.name !== character.name);
            const rename = (text: string) => resolveMentions(text, members, {
                id: character.id, replacement: drop ? character.name : `[@${character.name}]`,
            }).text;
            const scriptText = rewrite ? current.scriptText?.split("\n").map((line) => visualScriptLine(line) ? rename(line) : line).join("\n")
                : current.scriptText;
            const shots = current.shots.map((shot) => {
                const prompt = rewrite ? rename(shot.prompt) : shot.prompt;
                const speakerId = shot.speakerId === character.id && (remove || !character.voiceProfile) ? undefined : shot.speakerId;
                const castOverrides = { ...shot.castOverrides };
                if (reset) delete castOverrides[character.id];
                return { ...shot, prompt, castOverrides, speakerId };
            });
            return { ...current, cast: next, shots, scriptText };
        });
        setDraft(undefined);
        setSheet(undefined);
    }

    const addReference = (id: string) => setDraft((current) => current && ({
        ...current, refAssetIds: [...new Set([...current.refAssetIds, id])],
    }));
    const pick = async (payload: CanvasAssetInput) => {
        const asset = resolvePickedAsset(payload);
        if (asset?.kind !== "image") {
            toast.warning(t("cloud.shorts.cast.imageOnly"), workbenchMessageOptions.warning);
            return false;
        }
        addReference(asset.id);
        return true;
    };
    const upload = async (files: File[]) => {
        setUploading(true);
        try {
            for (const file of files) addReference((await saveUploadedShortAsset(file, ["image"])).assetId);
        } catch (error) {
            toast.error(problemMessage(error, t("common:status.error")), workbenchMessageOptions.error);
        } finally {
            setUploading(false);
        }
    };

    return <Card title={t("cloud.shorts.library.project")} hint={t("cloud.shorts.cast.hint")}>
        {cast.map((member) => <div key={member.id} className="flex items-center gap-2">
            <Portrait id={member.refAssetIds[0]!} size="size-11" />
            <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{member.name} · {t(`cloud.shorts.library.${member.kind ?? "character"}`)}{member.voiceProfile && ` · ${member.voiceProfile.name}`}</p>
                <p className="text-xs text-muted-foreground">{t("cloud.shorts.cast.summary", {
                    images: member.refAssetIds.length, shots: unlocked.filter(({ shot, mentions }) => inShot(shot, member, mentions)).length,
                })}</p>
            </div>
            <Button type="button" variant="ghost" size="icon-sm" disabled={busy || Boolean(draft)}
                aria-label={t("cloud.shorts.cast.edit", { name: member.name })} onClick={() => setDraft(member)}>
                <Pencil aria-hidden />
            </Button>
            <Button type="button" variant="ghost" size="icon-sm" disabled={busy || Boolean(draft)}
                aria-label={t("cloud.shorts.cast.remove", { name: member.name })} onClick={() => onAsk({
                    title: t("cloud.shorts.cast.remove", { name: member.name }),
                    body: t("cloud.shorts.cast.removeHint"),
                    actions: [{ label: t("common:actions.delete"), run: () => commit(member, true) }],
                })}>
                <Trash2 aria-hidden />
            </Button>
        </div>)}
        {!draft ? <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy}
                onClick={() => setDraft({ id: crypto.randomUUID(), name: "", description: "", refAssetIds: [], allShots: false })}>
                <Plus aria-hidden />{t("cloud.shorts.library.new")}
            </Button>
            <ReferenceLibrary cast={cast} disabled={busy} onCopy={setDraft} onAsk={onAsk} />
            {characters.length >= 2 && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={assignVoices}>
                <Mic aria-hidden />{t("cloud.shorts.cast.autoAssignVoices")}
            </Button>}
        </div> : <form className="flex flex-col gap-2" onSubmit={(event) => {
            event.preventDefault();
            if (disabled || duplicate || !draft.name.trim() || !draft.refAssetIds.length) return;
            commit({ ...draft, name: draft.name.trim(), description: draft.description.trim(),
                voiceProfile: (draft.kind ?? "character") === "character" ? draft.voiceProfile : undefined });
        }}>
            <Select value={draft.kind ?? "character"} disabled={disabled}
                onValueChange={(kind) => setDraft({ ...draft, kind: kind as ShortCharacter["kind"] })}>
                <SelectTrigger aria-label={t("cloud.shorts.library.project")}><SelectValue /></SelectTrigger>
                <SelectContent>{REFERENCE_KINDS.map((kind) =>
                    <SelectItem key={kind} value={kind}>{t(`cloud.shorts.library.${kind}`)}</SelectItem>)}</SelectContent>
            </Select>
            {(draft.kind ?? "character") === "character" && <>
                <span className="text-xs text-muted-foreground">{t("cloud.shorts.voiceProfiles.character")}</span>
                <VoiceProfileSelect value={draft.voiceProfile} disabled={disabled}
                    onChange={(voiceProfile) => setDraft({ ...draft, voiceProfile })} />
            </>}
            <Input autoFocus value={draft.name} disabled={disabled} aria-label={t("cloud.shorts.library.name")}
                placeholder={t("cloud.shorts.library.name")} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            {duplicate && <p role="alert" className="text-xs text-destructive">{t("cloud.shorts.cast.duplicate")}</p>}
            <Textarea rows={2} value={draft.description} disabled={disabled} aria-label={t("cloud.shorts.library.look")}
                placeholder={t("cloud.shorts.library.look")} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
            <div className="flex flex-wrap gap-2">
                {draft.refAssetIds.map((id, index) => <div key={id} className="relative">
                    <Portrait id={id} size="size-16" />
                    <Button type="button" size="icon-sm" variant="secondary" className="absolute right-0 top-0 size-6" disabled={disabled}
                        aria-label={t("cloud.shorts.cast.removeImage", { number: index + 1 })}
                        onClick={() => setDraft({ ...draft, refAssetIds: draft.refAssetIds.filter((ref) => ref !== id) })}>
                        <X aria-hidden />
                    </Button>
                </div>)}
            </div>
            <div className="flex flex-wrap gap-2">
                <input ref={input} type="file" accept="image/*" multiple hidden onChange={(event) => {
                    const files = Array.from(event.target.files ?? []);
                    event.target.value = "";
                    void upload(files);
                }} />
                <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => input.current?.click()}>
                    <Upload aria-hidden />{t("cloud.stories.cast.uploadRef")}
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setPicking(true)}>
                    <FolderOpen aria-hidden />{t("cloud.shorts.shots.pickLibrary")}
                </Button>
            </div>
            {(draft.kind ?? "character") === "character" && <div className="space-y-2 border-y border-border py-2">
                <p className="text-xs text-muted-foreground">{t("cloud.shorts.sheet.hint")}</p>
                {sheet && <AssetImage assetId={sheet} aspect="16:9" alt={draft.name} className="w-full" />}
                <div className="flex flex-wrap gap-2">
                    {generating ? <Button type="button" size="sm" variant="outline" onClick={() => generating.abort()}>
                        <Loader2 aria-hidden className="animate-spin" />{t("cloud.shorts.stopPipeline")}
                    </Button> : <Button type="button" size="sm" variant="outline"
                        disabled={disabled || duplicate || !draft.name.trim() || (!draft.description.trim() && !draft.refAssetIds.length)}
                        onClick={() => reviewSheet(draft)}>
                        <Sparkles aria-hidden />{t("cloud.stories.cast.makeSheet")}
                    </Button>}
                    {sheet && !draft.refAssetIds.includes(sheet) && <Button type="button" size="sm" disabled={disabled}
                        onClick={() => addReference(sheet)}>
                        <Plus aria-hidden />{t("cloud.shorts.sheet.use")}
                    </Button>}
                </div>
            </div>}
            <label className="flex items-center gap-2 py-1 text-sm">
                <Switch checked={draft.allShots} disabled={disabled} onCheckedChange={(allShots) => setDraft({ ...draft, allShots })} />
                {t("cloud.shorts.cast.allShots")}
            </label>
            {editing && editing.allShots !== draft.allShots && <p className="text-xs text-muted-foreground">{t("cloud.shorts.cast.reset")}</p>}
            <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => { setDraft(undefined); setSheet(undefined); }}>{t("common:actions.cancel")}</Button>
                <Button type="submit" size="sm" disabled={disabled || Boolean(duplicate) || !draft.name.trim() || !draft.refAssetIds.length}>
                    {t("common:actions.save")}
                </Button>
            </div>
        </form>}
        <AssetPickerModal open={picking} onInsert={pick} onClose={() => setPicking(false)} />
    </Card>;
}

export function ShotCast({ cast, shot, busy, onToggle }: {
    cast: ShortCharacter[];
    shot: ShortProjectShot;
    busy: boolean;
    onToggle: (id: string, selected: boolean) => void;
}) {
    const { t } = useTranslation("workbench");
    if (shot.approvedFrame) return <p className="text-xs text-muted-foreground">{t("cloud.shorts.cast.locked")}</p>;
    const { ids } = resolveMentions(shot.prompt, cast);
    return <div role="group" aria-label={t("cloud.shorts.library.project")} className="flex flex-wrap gap-1.5">
        {cast.map((member) => {
            const selected = inShot(shot, member, ids);
            const mentioned = ids.has(member.id);
            return <button key={member.id} type="button" disabled={busy || mentioned} aria-pressed={selected}
                title={mentioned ? t("cloud.shorts.mentions.linked") : undefined}
                onClick={() => onToggle(member.id, !selected)}
                className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border py-1 pl-1 pr-2 text-xs hover:bg-accent aria-pressed:border-primary aria-pressed:bg-primary/10 disabled:opacity-60">
                <Portrait id={member.refAssetIds[0]!} size="size-6" />
                <span className="truncate">{mentioned ? "@" : ""}{member.name}</span>
                {selected && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
            </button>;
        })}
        {ids.size > 0 && <p className="w-full text-[11px] text-muted-foreground">{t("cloud.shorts.mentions.linked")}</p>}
    </div>;
}
