import type { AspectRatio } from "@fantasmai/contracts";
import { sentenceInClip, type TranscriptSentence } from "@fantasmai/transcribe";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { AssetPickerModal } from "@workbench/components/canvas/asset-picker-modal";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { FolderOpen, ImagePlus, Loader2, Square, Trash2, WandSparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { openBuyCredits } from "../billing";
import { useCredits } from "../credits";
import { isShortsOwnKey, resolvePickedAsset } from "../shorts/pipeline";
import { useFile } from "../stories/files";
import { patchClips, type Clip, type Cutaway, type Transcript } from "../transcripts/store";
import { tellProblem } from "./auto-run";
import { coverLine, cutawayCredits, cutawayOrder, cutawayOver, lineKey, makeCutaway, stopMaking, suggestShot, useMaking } from "./cutaways";
import { clipModel } from "./find";
import { Choice } from "./look";

/** A sentence of a clip, by its place in the transcript. */
export type Line = { clipId: string; index: number };

/** Beside a sentence: what is shown over it, or a way to add that. */
export function LineCover({ clip, sentence, onOpen }: { clip: Clip; sentence: TranscriptSentence; onOpen: () => void }) {
    const { t } = useTranslation("workbench");
    const cutaway = cutawayOver(clip, sentence), file = useFile(cutaway?.assetId), busy = useMaking().includes(lineKey(clip.id, sentenceInClip(sentence, clip)));
    const label = t(busy ? "cloud.clipping.cutaway.making" : cutaway ? "cloud.clipping.cutaway.change" : "cloud.clipping.cutaway.add"), picture = file?.thumbnailUrl ?? (file?.kind === "image" ? file.url : undefined);
    return <button type="button" className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={label} title={label} onClick={(event) => { event.stopPropagation(); onOpen(); }}>
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : cutaway && picture ? <img src={picture} alt="" className="size-full object-cover" /> : <ImagePlus className={cutaway ? "size-4 text-foreground" : "size-4"} aria-hidden />}
    </button>;
}

const KINDS = ["video", "image"] as const;

/** Chooses what a clip shows while a sentence is said: made by AI from a description, or from the Library. */
export function CutawayDialog({ video, line, aspectRatio, onClose, onFailed }: { video: Transcript; line: Line | undefined; aspectRatio: AspectRatio; onClose: () => void; onFailed: (error: unknown) => void }) {
    const clip = video.clips?.find(({ id }) => id === line?.clipId), sentence = line && video.sentences[line.index], [picking, setPicking] = useState(false);
    const { t } = useTranslation("workbench");
    const range = clip && sentence ? sentenceInClip(sentence, clip) : undefined;
    return <>
        <Dialog open={Boolean(range) && !picking} onOpenChange={(open) => { if (!open) onClose(); }}>
            {clip && sentence && range ? <DialogContent className="workbench-dialog max-h-[92dvh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t("cloud.clipping.cutaway.title")}</DialogTitle>
                    <DialogDescription>{t("cloud.clipping.cutaway.hint")}</DialogDescription>
                </DialogHeader>
                <Fields key={lineKey(clip.id, range)} video={video} clip={clip} index={line.index} range={range} aspectRatio={aspectRatio} onPick={() => setPicking(true)} onClose={onClose} onFailed={onFailed} />
            </DialogContent> : null}
        </Dialog>
        <AssetPickerModal open={picking} onClose={() => setPicking(false)} onInsert={async (payload) => {
            const asset = payload.kind === "video" || payload.kind === "image" ? resolvePickedAsset(payload) : undefined;
            if (!clip || !range || !asset || (asset.kind !== "video" && asset.kind !== "image")) {
                toast.warning(t("cloud.clipping.cutaway.pictureOnly"), workbenchMessageOptions.warning);
                return false;
            }
            const { durationSec, hasAiMedia } = (asset.metadata ?? {}) as { durationSec?: number; hasAiMedia?: boolean };
            // Files in Assets are mostly generated ones: it is taken for one until the user says otherwise.
            await coverLine(video.id, clip.id, range, { assetId: asset.id, kind: asset.kind, ai: hasAiMedia ?? true, durationSec }).catch(onFailed);
            return true;
        }} />
    </>;
}

function Fields({ video, clip, index, range, aspectRatio, onPick, onClose, onFailed }: { video: Transcript; clip: Clip; index: number; range: { startSec: number; endSec: number }; aspectRatio: AspectRatio; onPick: () => void; onClose: () => void; onFailed: (error: unknown) => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [kind, setKind] = useState<Cutaway["kind"]>("video"), [prompt, setPrompt] = useState(""), [thinking, setThinking] = useState(false);
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), []);
    const config = useConfigStore((state) => state.config), model = clipModel(config), balance = useCredits();
    const sentence = video.sentences[index]!, key = lineKey(clip.id, range), busy = useMaking().includes(key), cutaway = cutawayOver(clip, sentence);
    const costs = Object.fromEntries(KINDS.map((value) => [value, cutawayCredits(cutawayOrder(value, prompt.trim() || "-", range, aspectRatio))])) as Record<Cutaway["kind"], number | null>;
    const credits = costs[kind], poor = Boolean(credits) && balance !== undefined && balance.available < credits!;
    const change = (next: (cutaways: Cutaway[]) => Cutaway[]) => void patchClips(video.id, (all) => all.map((item) => (item.id === clip.id ? { ...item, suggested: undefined, assetId: undefined, cutaways: next(item.cutaways ?? []) } : item))).catch(onFailed);

    const suggest = async () => {
        if (!model) return;
        const { signal } = controller.current = new AbortController();
        setThinking(true);
        try {
            const text = await suggestShot(video.sentences, index, kind, model.id, signal);
            if (text) setPrompt(text);
        } catch (error) {
            if (!signal.aborted) tellProblem(error, "findFailed");
        } finally {
            setThinking(false);
        }
    };
    const make = () => {
        void makeCutaway(video, clip.id, range, cutawayOrder(kind, prompt.trim(), range, aspectRatio));
        onClose();
    };

    return <div className="flex flex-col gap-4">
        <blockquote className="border-l-2 border-border pl-3 text-sm">{sentence.text}</blockquote>
        {cutaway ? <Current cutaway={cutaway} onChange={(ai) => change((all) => all.map((item) => (item.id === cutaway.id ? { ...item, ai } : item)))} onRemove={() => change((all) => all.filter(({ id }) => id !== cutaway.id))} /> : null}
        {busy ? <div className="flex items-center gap-3 rounded-lg border border-border p-3 text-sm" aria-live="polite">
            <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /><p className="min-w-0 flex-1">{t("cloud.clipping.cutaway.makingHint")}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => stopMaking(key)}><Square className="size-3.5" aria-hidden />{t("cloud.transcripts.stop")}</Button>
        </div> : <>
            <Choice id="cutaway-kind" label={t("cloud.clipping.cutaway.kind")} value={kind} onChange={(value) => setKind(value as Cutaway["kind"])} options={KINDS.map((value) => [value, t(`cloud.clipping.cutaway.kinds.${value}`)])} />
            <div className="flex flex-col gap-1.5">
                <div className="flex items-end justify-between gap-2">
                    <Label htmlFor="cutaway-prompt">{t("cloud.clipping.cutaway.prompt")}</Label>
                    <Button type="button" variant="ghost" size="sm" disabled={!model || thinking} onClick={() => void suggest()}>{thinking ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <WandSparkles className="size-4" aria-hidden />}{t("cloud.clipping.cutaway.suggest")}{model?.ask ? ` (${t("common:credits.amount", { count: model.ask })})` : ""}</Button>
                </div>
                <Textarea id="cutaway-prompt" rows={4} maxLength={1000} value={prompt} placeholder={t("cloud.clipping.cutaway.placeholder")} onChange={(event) => setPrompt(event.target.value)} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <Button type="button" disabled={!prompt.trim() || credits === null || poor} onClick={make}><WandSparkles className="size-4" aria-hidden />{t(`cloud.clipping.cutaway.make.${kind}`)}</Button>
                <Button type="button" variant="outline" onClick={onPick}><FolderOpen className="size-4" aria-hidden />{t("cloud.transcripts.fromAssets")}</Button>
                {poor ? <Button type="button" variant="outline" size="sm" onClick={() => openBuyCredits()}>{t("cloud.clipping.buyCredits")}</Button> : null}
            </div>
            <p className="text-xs text-muted-foreground">{credits === null ? t("cloud.clipping.cutaway.noModel") : credits > 0 && !isShortsOwnKey() ? t("cloud.clipping.cutaway.cost", { credits: t("common:credits.amount", { count: credits }) }) : t("cloud.clipping.cutaway.sends")}</p>
        </>}
    </div>;
}

function Current({ cutaway, onChange, onRemove }: { cutaway: Cutaway; onChange: (ai: boolean) => void; onRemove: () => void }) {
    const { t } = useTranslation("workbench");
    const file = useFile(cutaway.assetId);
    return <div className="flex items-center gap-3 rounded-lg border border-border p-3">
        {file ? cutaway.kind === "video" ? <video src={file.url} poster={file.thumbnailUrl} controls muted playsInline preload="metadata" className="max-h-40 w-28 shrink-0 rounded object-contain" /> : <img src={file.thumbnailUrl ?? file.url} alt="" className="max-h-40 w-28 shrink-0 rounded object-contain" /> : null}
        <div className="flex min-w-0 flex-1 flex-col items-start gap-2 text-sm">
            <p>{t("cloud.clipping.cutaway.current")}</p>
            <label className="flex items-center gap-2 text-xs"><Switch size="sm" checked={cutaway.ai} onCheckedChange={onChange} />{t("cloud.clipping.cutaway.ai")}</label>
            <Button type="button" variant="outline" size="sm" onClick={onRemove}><Trash2 className="size-4" aria-hidden />{t("cloud.clipping.cutaway.remove")}</Button>
        </div>
    </div>;
}
