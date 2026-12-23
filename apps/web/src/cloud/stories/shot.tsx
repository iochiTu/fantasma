import {
    STORY_LIMITS, shotClipCredits, shotVoiceLine, speechCredits, takeIsRunning,
    type Shot, type StoryRecord, type Take,
} from "@fantasmai/contracts";
import { formatList, formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { AssetPickerModal } from "@workbench/components/canvas/asset-picker-modal";
import { ChevronDown, ChevronUp, Clapperboard, FolderOpen, ImageIcon, Loader2, Mic, Upload } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { storiesApi } from "./api";
import { ReportContentButton } from "../report";
import { resolvePickedAsset, saveUploadedShortAsset } from "../shorts/pipeline";
import { AssetAudio, AssetImage, AssetVideo, TakeTile } from "./media";
import type { StoryModelOption } from "./own-key";

export type StoryModels = {
    image?: StoryModelOption;
    speech?: StoryModelOption;
    video?: StoryModelOption;
    text?: StoryModelOption;
};
export type ShotActions = {
    /** A change answered with the story; `charged` when it started a paid take. */
    onStory: (story: StoryRecord, options?: { charged?: boolean }) => void;
    onFailure: (error: unknown) => void;
};

/** "12 credits" for a price, or undefined without one. */
function useAmount() {
    const { t } = useTranslation(["common"]);
    return (count: number | null | undefined) => count == null ? undefined : t("common:credits.amount", { count });
}

/**
 * A shot: its keyframe, what it shows, who is in it, and where its keyframe, line and clip stand; opened, the takes
 * of each (click one to use it), a note for the next take, and Make / Read buttons with their price.
 */
export function ShotRow({ story, shot, number, previous, models, open, onToggle, actions }: {
    story: StoryRecord; shot: Shot; number: number; previous?: Shot; models: StoryModels; open: boolean; onToggle: () => void; actions: ShotActions;
}) {
    const { t, i18n } = useTranslation(["workbench", "common", "story"]);
    const label = t("story:shot.label", { number });
    const people = story.cast.filter((character) => shot.characterIds.includes(character.id)).map((character) => character.name);
    const seconds = formatNumber(i18n.language, shot.durationSec, { style: "unit", unit: "second", unitDisplay: "short" });
    const line = shotVoiceLine(shot);
    const keyframeRunning = shot.takes.some(takeIsRunning);
    const voiceRunning = shot.voiceTakes.some(takeIsRunning);
    const clipRunning = shot.clipTakes.some(takeIsRunning);
    const startable = Boolean(shot.keyframeAssetId || previous?.clipAssetId);

    const keyframeStatus = keyframeRunning ? t("cloud.stories.shot.keyframeRunning") : shot.keyframeAssetId ? t("cloud.stories.shot.keyframeReady") : t("cloud.stories.shot.noKeyframe");
    const voiceStatus = voiceRunning ? t("cloud.stories.shot.voiceReading") : shot.voiceAssetId ? t("cloud.stories.shot.voiceReady")
        : shot.voiceTakes.some((take) => take.status === "succeeded") ? t("cloud.stories.shot.voiceChanged") : t("cloud.stories.shot.voiceNotYet");
    const clipStatus = clipRunning ? t("cloud.stories.shot.clipRunning") : shot.clipAssetId ? t("cloud.stories.shot.clipReady")
        : startable ? t("cloud.stories.shot.clipNotYet") : previous ? t("cloud.stories.shot.clipWaits") : t("cloud.stories.shot.clipNeedsKeyframe");

    return <li className="@container rounded-lg border border-border bg-card">
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full items-start gap-4 p-3 text-left hover:bg-accent/40">
            <AssetImage assetId={shot.keyframeAssetId ?? shot.clipAssetId} thumb={!shot.keyframeAssetId} aspect={story.aspect} running={keyframeRunning} alt={label}
                className={story.aspect === "9:16" ? "w-16 shrink-0" : "w-36 shrink-0"} />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-xs font-medium text-muted-foreground">{[label, seconds, shot.camera].filter(Boolean).join(" · ")}</span>
                <span className={`text-sm ${open ? "" : "line-clamp-2"}`}>{shot.description}</span>
                {people.length ? <span className="text-xs text-muted-foreground">{formatList(i18n.language, people)}</span> : null}
                <span className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground">
                    <Status icon={<ImageIcon className="size-3.5" aria-hidden />} running={keyframeRunning} text={keyframeStatus} />
                    {line ? <Status icon={<Mic className="size-3.5" aria-hidden />} running={voiceRunning} text={voiceStatus} /> : null}
                    <Status icon={<Clapperboard className="size-3.5" aria-hidden />} running={clipRunning} text={clipStatus} />
                    {previous ? <span>{t("cloud.stories.shot.continues")}</span> : null}
                </span>
            </span>
            {open ? <ChevronUp className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden /> : <ChevronDown className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden />}
        </button>
        {open ? <div className="grid gap-6 border-t border-border p-4 @2xl:grid-cols-2">
            <KeyframeTakes story={story} shot={shot} model={models.image} actions={actions} />
            <div className="flex flex-col gap-6">
                <ClipTakes story={story} shot={shot} label={label} startable={startable} model={models.video} actions={actions} />
                {line ? <VoiceLine story={story} shot={shot} line={line} model={models.speech} actions={actions} /> : null}
            </div>
        </div> : null}
    </li>;
}

function Status({ icon, running, text }: { icon: ReactNode; running: boolean; text: string }) {
    return <span className="inline-flex items-center gap-1">{running ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : icon}{text}</span>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
    return <section className="flex flex-col gap-2"><h4 className="text-sm font-medium">{title}</h4>{children}</section>;
}

function Takes({ story, takes, kind, onPick }: { story: StoryRecord; takes: Take[]; kind: "keyframe" | "clip"; onPick: (take: Take) => Promise<unknown> }) {
    const [picking, setPicking] = useState(false);
    return <div className="flex gap-2 overflow-x-auto pb-1">
        {takes.map((take) => <TakeTile key={take.id} take={take} kind={kind} aspect={story.aspect} disabled={picking}
            onPick={() => { setPicking(true); void onPick(take).finally(() => setPicking(false)); }} />)}
    </div>;
}

/** Starts a take with an optional note; the button names its price when the model has one. */
function MakeTake({ noteLabel, label, price, disabled, start }: { noteLabel: string; label: string; price?: string; disabled: boolean; start: (note?: string) => Promise<unknown> }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [note, setNote] = useState("");
    const [starting, setStarting] = useState(false);
    const go = () => {
        setStarting(true);
        start(note.trim() || undefined).then(() => setNote(""), () => undefined).finally(() => setStarting(false));
    };
    return <div className="flex flex-wrap gap-2">
        <Input className="min-w-48 flex-1" value={note} onChange={(event) => setNote(event.target.value)} maxLength={STORY_LIMITS.noteChars} placeholder={noteLabel} aria-label={noteLabel} disabled={starting} />
        <Button type="button" variant="secondary" disabled={disabled || starting} onClick={go} className="shrink-0">
            {starting ? t("cloud.stories.starting") : price ? `${label} · ${price}` : label}
        </Button>
    </div>;
}

function KeyframeTakes({ story, shot, model, actions }: { story: StoryRecord; shot: Shot; model?: StoryModelOption; actions: ShotActions }) {
    const { t } = useTranslation(["workbench", "common"]);
    const amount = useAmount();
    const price = model?.catalog?.pricing.unit === "image" ? Math.ceil(model.catalog.pricing.credits) : undefined;
    const pick = (take: Take) => storiesApi.updateShot(story.id, shot.id, { version: story.version, keyframeAssetId: take.assetId! }).then(({ story: next }) => actions.onStory(next), actions.onFailure);
    const start = (note?: string) => {
        actions.onFailure(undefined);
        return storiesApi.keyframe(story.id, shot.id, { modelId: model?.id, note }).then((result) => actions.onStory(result.story, { charged: Boolean(model?.catalog) }), (error: unknown) => { actions.onFailure(error); throw error; });
    };
    return <Section title={t("cloud.stories.shot.keyframes")}>
        {shot.keyframeAssetId ? <div className="flex flex-col items-start gap-1">
            <AssetImage assetId={shot.keyframeAssetId} aspect={story.aspect} alt={shot.description}
                className={story.aspect === "9:16" ? "w-1/2 max-w-56 self-center" : "w-full max-w-md"} />
            <ReportContentButton assetId={shot.keyframeAssetId} />
        </div> : null}
        {shot.takes.length ? <>
            <Takes story={story} takes={shot.takes} kind="keyframe" onPick={pick} />
            <p className="text-xs text-muted-foreground">{t("cloud.stories.shot.takesHint")}</p>
        </> : <p className="text-sm text-muted-foreground">{t("cloud.stories.shot.noKeyframeYet")}</p>}
        <MakeTake noteLabel={t("cloud.stories.shot.keyframeNote")} label={t(shot.takes.length ? "cloud.stories.shot.anotherKeyframe" : "cloud.stories.shot.makeKeyframe")}
            price={amount(price)} disabled={!model} start={start} />
    </Section>;
}

function ClipTakes({ story, shot, label, startable, model, actions }: { story: StoryRecord; shot: Shot; label: string; startable: boolean; model?: StoryModelOption; actions: ShotActions }) {
    const { t } = useTranslation(["workbench", "common"]);
    const amount = useAmount();
    const pick = (take: Take) => storiesApi.updateShot(story.id, shot.id, { version: story.version, clipAssetId: take.assetId! }).then(({ story: next }) => actions.onStory(next), actions.onFailure);
    const start = (note?: string) => {
        actions.onFailure(undefined);
        return storiesApi.clip(story.id, shot.id, { modelId: model?.id, note }).then((result) => actions.onStory(result.story, { charged: Boolean(model?.catalog) }), (error: unknown) => { actions.onFailure(error); throw error; });
    };
    return <Section title={t("cloud.stories.shot.clips")}>
        {shot.clipAssetId ? <div className="flex flex-col items-start gap-1">
            <AssetVideo assetId={shot.clipAssetId} aspect={story.aspect} label={t("cloud.stories.shot.clipLabel", { shot: label })}
                className="max-h-80 w-auto max-w-full self-center" />
            <ReportContentButton assetId={shot.clipAssetId} />
        </div> : null}
        {shot.clipTakes.length ? <>
            <Takes story={story} takes={shot.clipTakes} kind="clip" onPick={pick} />
            <p className="text-xs text-muted-foreground">{t("cloud.stories.shot.takesHint")}</p>
        </> : <p className="text-sm text-muted-foreground">{t("cloud.stories.shot.noClipYet")}</p>}
        {startable ? <MakeTake noteLabel={t("cloud.stories.shot.clipNote")} label={t(shot.clipTakes.length ? "cloud.stories.shot.anotherClip" : "cloud.stories.shot.makeClip")}
            price={amount(model?.catalog ? shotClipCredits(model.catalog, shot) : null)} disabled={!model || shot.clipTakes.some(takeIsRunning)} start={start} /> : null}
        <OwnClip story={story} shot={shot} actions={actions} />
    </Section>;
}

/** Plays the user's own video in the shot: footage, or a clip made with code. It needs no keyframe and costs nothing. */
function OwnClip({ story, shot, actions }: { story: StoryRecord; shot: Shot; actions: ShotActions }) {
    const { t } = useTranslation("workbench");
    const input = useRef<HTMLInputElement>(null);
    const [picking, setPicking] = useState(false);
    const [adding, setAdding] = useState(false);
    const use = async (video: () => Promise<string>) => {
        actions.onFailure(undefined);
        setAdding(true);
        try {
            const clipAssetId = await video();
            // Read again: the story may have changed while the file was being saved.
            const { version } = (await storiesApi.get(story.id)).story;
            actions.onStory((await storiesApi.updateShot(story.id, shot.id, { version, clipAssetId })).story);
        } catch (error) {
            actions.onFailure(error);
        } finally {
            setAdding(false);
        }
    };
    return <div className="flex flex-col gap-2 border-t border-border pt-3">
        <span className="text-xs text-muted-foreground">{t("cloud.stories.shot.ownClipHint")}</span>
        <div className="flex flex-wrap gap-2">
            <input ref={input} type="file" accept="video/*" className="hidden" onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void use(async () => (await saveUploadedShortAsset(file, ["video"], t("cloud.stories.fileSource"))).assetId);
            }} />
            <Button type="button" variant="outline" size="sm" disabled={adding} onClick={() => input.current?.click()}>
                {adding ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />}{t("cloud.stories.shot.ownClip")}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={adding} onClick={() => setPicking(true)}>
                <FolderOpen className="size-4" aria-hidden />{t("cloud.stories.shot.ownClipLibrary")}
            </Button>
        </div>
        <AssetPickerModal open={picking} onClose={() => setPicking(false)} onInsert={async (payload) => {
            const asset = payload.kind === "video" ? resolvePickedAsset(payload) : undefined;
            if (!asset) {
                toast.warning(t("cloud.stories.shot.ownClipVideoOnly"), workbenchMessageOptions.warning);
                return false;
            }
            void use(async () => asset.id);
            return true;
        }} />
    </div>;
}

function VoiceLine({ story, shot, line, model, actions }: { story: StoryRecord; shot: Shot; line: string; model?: StoryModelOption; actions: ShotActions }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [starting, setStarting] = useState(false);
    const running = shot.voiceTakes.some(takeIsRunning);
    const price = useAmount()(model?.catalog ? speechCredits(model.catalog, line) : null);
    const label = t(shot.voiceAssetId ? "cloud.stories.shot.readAgain" : "cloud.stories.shot.readLine");
    const read = () => {
        actions.onFailure(undefined);
        setStarting(true);
        storiesApi.voice(story.id, shot.id, model?.id).then((result) => actions.onStory(result.story, { charged: Boolean(model?.catalog) }), actions.onFailure).finally(() => setStarting(false));
    };
    return <Section title={t("cloud.stories.shot.line")}>
        <p className="text-sm">{line}</p>
        {shot.voiceAssetId ? <AssetAudio assetId={shot.voiceAssetId} label={t("cloud.stories.shot.line")} /> : null}
        <div>
            <Button type="button" variant="outline" size="sm" disabled={starting || running || !model} onClick={read}>
                {starting ? t("cloud.stories.starting") : price ? `${label} · ${price}` : label}
            </Button>
        </div>
    </Section>;
}
