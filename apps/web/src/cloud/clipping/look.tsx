import { RENDER_RESOLUTIONS, type AspectRatio, type CaptionStyle, type RenderResolution } from "@fantasmai/contracts";
import { CLIP_LENGTHS, TWO_PEOPLE, type ClipLength, type TwoPeople } from "@fantasmai/transcribe";
import { HOOK_TITLE_SEC } from "@fantasmai/story-render/title";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { CAPTION_PRESETS } from "../shorts/components/easy-studio";
import type { ExportOptions } from "./exports";
import { FIND_BY, type FindBy } from "./find";
import { FRAMINGS, HOOK_TITLES, type FramingChoice, type HookTitleChoice } from "./framing";

/** How clips look, and which ones to look for: chosen before a video is added, and changed beside its preview. */

const PRESETS = Object.keys(CAPTION_PRESETS) as (keyof typeof CAPTION_PRESETS)[];
const ASPECT_RATIOS: readonly AspectRatio[] = ["9:16", "1:1", "16:9"];
const COUNTS: readonly number[] = [3, 5, 10, 20];
const LENGTHS = Object.keys(CLIP_LENGTHS) as ClipLength[];
const OPTIONS_KEY = "fantasmai:clipping-options";

export type Look = { aspectRatio: AspectRatio; framing: FramingChoice; /** When a frame that follows the speaker shows two people. */ twoPeople: TwoPeople; resolution: RenderResolution; preset: keyof typeof CAPTION_PRESETS; hookTitle: HookTitleChoice; removePauses: boolean };
export type Wish = { by: FindBy; /** Reactions: whether a model may see small pictures of them. */ pictures: boolean; count: number; length: ClipLength; /** What to look for; asked anew for each video. */ focus: string };
const DEFAULT_LOOK: Look = { aspectRatio: "9:16", framing: "follow", twoPeople: "turns", resolution: "1080p", preset: "viral", hookTitle: "auto", removePauses: false };

/** What was chosen last time in this browser. */
type Saved = Partial<Look & Pick<Wish, "by" | "pictures" | "count" | "length">> & { frameMode?: string };
function saved(): Saved {
    try { return (JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "null") as Saved | null) ?? {}; } catch { return {}; }
}
const remember = (change: Saved) => localStorage.setItem(OPTIONS_KEY, JSON.stringify({ ...saved(), ...change }));
const known = <T,>(list: readonly T[], value: unknown, fallback: T) => (list.includes(value as T) ? value as T : fallback);

function readLook(): Look {
    const last = saved();
    return {
        aspectRatio: known(ASPECT_RATIOS, last.aspectRatio, DEFAULT_LOOK.aspectRatio),
        // Saved before there was more to choose: only the black bars were surely chosen.
        framing: known(FRAMINGS, last.framing ?? (last.frameMode === "fit" ? "fit" : undefined), DEFAULT_LOOK.framing),
        twoPeople: known(TWO_PEOPLE, last.twoPeople, DEFAULT_LOOK.twoPeople),
        resolution: known(RENDER_RESOLUTIONS, last.resolution, DEFAULT_LOOK.resolution), preset: known(PRESETS, last.preset, DEFAULT_LOOK.preset), hookTitle: known(HOOK_TITLES, last.hookTitle, DEFAULT_LOOK.hookTitle), removePauses: last.removePauses === true,
    };
}
/** The looks of the Shorts studio, but always under the speaker: their face is in the middle. */
export const styleOf = (preset: Look["preset"]): CaptionStyle | null => { const entry = CAPTION_PRESETS[preset]; return entry.enabled ? { ...entry.style, position: "bottom" } : null; };

/** The page's look and an assistant's changes of it (app-link/clips.ts) are the same one. */
let look: Look | undefined;
const looking = new Set<() => void>();
export const lookNow = () => (look ??= readLook());
export function changeLook(change: Partial<Look>) {
    remember(change);
    look = { ...lookNow(), ...change };
    for (const listener of looking) listener();
}
export const useLook = (): [Look, (change: Partial<Look>) => void] =>
    [useSyncExternalStore((listener) => { looking.add(listener); return () => { looking.delete(listener); }; }, lookNow), changeLook];
export function useWish(): [Wish, (wish: Wish) => void] {
    const [wish, setWish] = useState<Wish>(() => ({ by: known(FIND_BY, saved().by, "speech"), pictures: saved().pictures === true, count: known(COUNTS, saved().count, 5), length: known(LENGTHS, saved().length, "medium"), focus: "" }));
    return [wish, (next) => { remember({ by: next.by, pictures: next.pictures, count: next.count, length: next.length }); setWish(next); }];
}

export const exportOptions = (look: Look, hasAiMedia: boolean): ExportOptions =>
    ({ aspectRatio: look.aspectRatio, framing: look.framing, twoPeople: look.twoPeople, resolution: look.resolution, captionStyle: styleOf(look.preset), hookTitle: look.hookTitle, removePauses: look.removePauses, hasAiMedia });

export function WishFields({ wish, onChange }: { wish: Wish; onChange: (wish: Wish) => void }) {
    const { t } = useTranslation("workbench");
    return <>
        <Choice id="clip-by" label={t("cloud.clipping.findBy")} value={wish.by} onChange={(value) => onChange({ ...wish, by: value as FindBy })} options={FIND_BY.map((value) => [value, t(`cloud.clipping.by.${value}`)])} />
        {wish.by === "reactions" ? <div className="flex flex-col gap-1">
            <p className="text-xs text-muted-foreground">{t("cloud.clipping.reactionsHint")}</p>
            <label className="mt-1 flex items-center gap-2 text-sm font-medium"><Switch size="sm" checked={wish.pictures} aria-describedby="clip-pictures-hint" onCheckedChange={(pictures) => onChange({ ...wish, pictures })} />{t("cloud.clipping.pictures")}</label>
            <p id="clip-pictures-hint" className="text-xs text-muted-foreground">{t("cloud.clipping.picturesHint")}</p>
        </div> : null}
        <div className="grid gap-3 sm:grid-cols-2">
            <Choice id="clip-count" label={t("cloud.clipping.count")} value={String(wish.count)} onChange={(value) => onChange({ ...wish, count: Number(value) })} options={COUNTS.map((value) => [String(value), t("cloud.clipping.upTo", { count: value })])} />
            <Choice id="clip-length" label={t("cloud.clipping.length")} value={wish.length} onChange={(value) => onChange({ ...wish, length: value as ClipLength })}
                options={LENGTHS.map((value) => [value, t("cloud.clipping.seconds", { ...CLIP_LENGTHS[value] })])} />
        </div>
        {/* The sound alone can't follow it. */}
        {wish.by === "reactions" && !wish.pictures ? null : <div className="flex flex-col gap-1.5">
            <Label htmlFor="clip-focus">{t("cloud.clipping.focus")}</Label>
            <Input id="clip-focus" value={wish.focus} maxLength={300} placeholder={t("cloud.clipping.focusHint")} onChange={(event) => onChange({ ...wish, focus: event.target.value })} />
        </div>}
    </>;
}

export function Choice({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: [string, string][]; onChange: (value: string) => void }) {
    return <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        <Select value={value} onValueChange={onChange}>
            <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{options.map(([key, text]) => <SelectItem key={key} value={key}>{text}</SelectItem>)}</SelectContent>
        </Select>
    </div>;
}

export function LookFields({ look, knowsPauses, onChange }: { look: Look; knowsPauses: boolean; onChange: (change: Partial<Look>) => void }) {
    const { t } = useTranslation("workbench");
    return <div className="grid grid-cols-2 gap-3">
        <Choice id="clip-shape" label={t("cloud.clipping.shape")} value={look.aspectRatio} onChange={(value) => onChange({ aspectRatio: value as AspectRatio })} options={ASPECT_RATIOS.map((ratio) => [ratio, ratio])} />
        <Choice id="clip-frame" label={t("cloud.shorts.export.framingLabel")} value={look.framing} onChange={(value) => onChange({ framing: value as FramingChoice })} options={FRAMINGS.map((framing) => [framing, t(`cloud.clipping.framing.${framing}`)])} />
        <Choice id="clip-captions" label={t("cloud.clipping.captions")} value={look.preset} onChange={(value) => onChange({ preset: value as Look["preset"] })} options={PRESETS.map((preset) => [preset, t(`cloud.shorts.easy.caption_${preset}`)])} />
        <Choice id="clip-resolution" label={t("cloud.clipping.resolution")} value={look.resolution} onChange={(value) => onChange({ resolution: value as RenderResolution })} options={RENDER_RESOLUTIONS.map((value) => [value, value])} />
        {look.framing === "follow" && look.aspectRatio !== "16:9" ? <div className="col-span-2 flex flex-col gap-3">
            <p className="text-xs text-muted-foreground">{t("cloud.clipping.followHint")}</p>
            <Choice id="clip-two-people" label={t("cloud.clipping.twoPeople")} value={look.twoPeople} onChange={(value) => onChange({ twoPeople: value as TwoPeople })} options={TWO_PEOPLE.map((value) => [value, t(`cloud.clipping.bothPeople.${value}`)])} />
        </div> : null}
        <div className="col-span-2 flex flex-col gap-1.5">
            <Choice id="clip-hook" label={t("cloud.clipping.hookTitle")} value={look.hookTitle} onChange={(value) => onChange({ hookTitle: value as HookTitleChoice })} options={HOOK_TITLES.map((value) => [value, t(`cloud.clipping.hookPlace.${value}`)])} />
            {look.hookTitle === "off" ? null : <p className="text-xs text-muted-foreground">{t("cloud.clipping.hookTitleHint", { seconds: HOOK_TITLE_SEC })}</p>}
        </div>
        <div className="col-span-2 flex flex-col gap-1">
            <label className="flex items-center gap-2 text-sm font-medium"><Switch size="sm" checked={look.removePauses && knowsPauses} disabled={!knowsPauses} aria-describedby="clip-pauses-hint" onCheckedChange={(removePauses) => onChange({ removePauses })} />{t("cloud.clipping.removePauses")}</label>
            <p id="clip-pauses-hint" className="text-xs text-muted-foreground">{t(knowsPauses ? "cloud.clipping.removePausesHint" : "cloud.clipping.pausesUnknown")}</p>
        </div>
    </div>;
}
