import { SERVER_RENDER_LIMITS } from "@fantasmai/contracts";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { Clapperboard, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ownFootage, withFootage } from "../footage";
import { problemMessage, saveUploadedShortAsset } from "../pipeline";
import { newShortShot, type ShortProject, type ShortProjectShot } from "../store";

type FootageProps = {
    project: ShortProject;
    busy: boolean;
    onUpdate: (updater: (current: ShortProject) => ShortProject) => void;
};

/** Adds the user's own videos as scenes of their own, before or after the ones there are. */
export function AddFootageButton({ project, busy, onUpdate, at }: FootageProps & { at: "start" | "end" }) {
    const { t } = useTranslation(["workbench", "common"]);
    const input = useRef<HTMLInputElement>(null);
    const [adding, setAdding] = useState(false);

    const add = async (files: File[]) => {
        setAdding(true);
        const added: ShortProjectShot[] = [];
        for (const file of files) {
            try {
                const saved = await saveUploadedShortAsset(file, ["video"]);
                added.push(withFootage(project, newShortShot("video"), saved));
            } catch (error) {
                toast.error(problemMessage(error, t("common:status.error")), workbenchMessageOptions.error);
            }
        }
        if (added.length) {
            onUpdate((current) => ({ ...current, shots: at === "start" ? [...added, ...current.shots] : [...current.shots, ...added] }));
        }
        setAdding(false);
    };

    return <>
        <input ref={input} type="file" accept="video/*" multiple className="hidden" onChange={(event) => {
            const files = [...event.target.files ?? []].slice(0, SERVER_RENDER_LIMITS.clips - project.shots.length);
            event.target.value = "";
            if (files.length) void add(files);
        }} />
        <Button type="button" variant="outline" size="sm" disabled={busy || adding || project.shots.length >= SERVER_RENDER_LIMITS.clips}
            onClick={() => input.current?.click()}>
            {adding ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Clapperboard className="size-4" aria-hidden />}
            {t(adding ? "cloud.shorts.footage.adding"
                : !project.shots.length ? "cloud.shorts.footage.add"
                    : at === "start" ? "cloud.shorts.footage.addStart" : "cloud.shorts.footage.addEnd")}
        </Button>
    </>;
}

/** Whether the user's own video keeps the sound it was filmed with. Nothing for other clips. */
export function KeepSoundSwitch({ shot, busy, onChange }: {
    shot: ShortProjectShot;
    busy: boolean;
    onChange: (updater: (shot: ShortProjectShot) => ShortProjectShot) => void;
}) {
    const { t } = useTranslation("workbench");
    const footage = ownFootage(shot);
    if (!footage) return null;
    return <div className="flex flex-col gap-1">
        <label className="flex w-fit items-center gap-2 text-xs font-medium">
            <Switch size="sm" checked={footage.sound} disabled={busy}
                onCheckedChange={(sound) => onChange((current) => (current.footage ? { ...current, footage: { ...current.footage, sound } } : current))} />
            {t("cloud.shorts.footage.keepSound")}
        </label>
        <span className="text-[11px] text-muted-foreground">{t(footage.sound ? "cloud.shorts.footage.soundOn" : "cloud.shorts.footage.soundOff")}</span>
    </div>;
}
