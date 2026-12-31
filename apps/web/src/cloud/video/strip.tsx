import type { AspectRatio, Video, VideoShot } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { Check, Image, Mic } from "lucide-react";
import { useTranslation } from "react-i18next";

export const shapeOf = (aspect: AspectRatio): "upright" | "wide" | "square" => {
    const [width = 1, height = 1] = aspect.split(":").map(Number);
    return width === height ? "square" : width > height ? "wide" : "upright";
};

export type ShotPart = "shows" | "line";

/**
 * The video as a strip of film: numbered frames with their plain facts on the edge. It is the plan (words in empty frames), the progress
 * (pictures arrive in them) and the result. `onEdit`: the words can be pressed, to change them. `onPick`: the frames can be pressed, to say
 * what should change in them; `picked` are ringed. `todo`: says what is made anew in each.
 */
export function Strip({ video, readable, onEdit, onPick, picked, todo, onBroken }: { video: Pick<Video, "shots" | "aspectRatio" | "status">; readable?: boolean; onEdit?: (shot: VideoShot, part: ShotPart, button: HTMLButtonElement) => void; onPick?: (shot: VideoShot) => void; picked?: ReadonlySet<string>; todo?: boolean; onBroken?: () => void }) {
    const { t, i18n } = useTranslation(["workbench"]);
    const seconds = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "narrow", maximumFractionDigits: 1 });
    if (readable && onEdit) return <ol className="fm-script" aria-label={t("cloud.video.shot.of")}>
        {video.shots.map((shot, index) => {
            const number = index + 1;
            return <li key={shot.id}>
                <div className="fm-shot-time">
                    <strong>{t("cloud.video.shot.number", { number })}</strong>
                    <span>{seconds(shot.seconds)}</span>
                </div>
                {shot.picture ? <div className="flex items-start gap-3 p-2">
                    <img src={shot.picture.thumbnailUrl ?? shot.picture.url} className="w-16 rounded" alt="" onError={onBroken} />
                    {shot.shows}
                </div> : <button type="button" aria-haspopup="dialog" aria-label={`${t("cloud.video.editShows", { number })} · ${shot.shows}`}
                    onClick={(event) => onEdit(shot, "shows", event.currentTarget)}>
                    <span><Image aria-hidden />{t("cloud.video.visual")}</span>
                    {shot.shows || t("cloud.video.addVisual")}
                </button>}
                {shot.as !== "card" && <button type="button" aria-haspopup="dialog" aria-label={`${t("cloud.video.editLine", { number })} · ${shot.line ?? t("cloud.video.addLine")}`}
                    onClick={(event) => onEdit(shot, "line", event.currentTarget)}>
                    <span><Mic aria-hidden />{t("cloud.video.spoken")}</span>
                    {shot.line || t("cloud.video.addLine")}
                </button>}
            </li>;
        })}
    </ol>;
    return <ol className="fm-film" data-big data-shape={shapeOf(video.aspectRatio)} aria-label={t("cloud.video.shot.of")} tabIndex={0}>
        {video.shots.map((shot, index) => {
            const number = index + 1, name = t("cloud.video.shot.number", { number });
            // Going to be made again, or refused: said in the frame, over whatever stands in for it.
            const failed = shot.failed ? t(`cloud.video.shot.${shot.failed}`) : undefined;
            const inside = shot.picture ? <img src={shot.picture.thumbnailUrl ?? shot.picture.url} alt="" draggable={false} onError={onBroken} />
                : <span className="fm-words"><span className={failed ? "fm-failed" : undefined}>{failed ?? shot.shows}</span></span>;
            return <li key={shot.id} className="fm-shot">
                {onPick ? <button id={`pick-${shot.id}`} type="button" className="fm-frame" data-empty={shot.picture ? undefined : true} aria-pressed={picked?.has(shot.id) ?? false} aria-label={`${name}: ${shot.shows}`} onClick={() => onPick(shot)}>
                    {inside}{picked?.has(shot.id) ? <span className="fm-ring"><span className="inline-flex items-center gap-1"><Check className="size-4" aria-hidden />{t("cloud.video.change.selected")}</span></span> : null}
                </button> : shot.picture ? <span className="fm-frame"><img src={shot.picture.thumbnailUrl ?? shot.picture.url} alt={`${name}: ${shot.shows}`} draggable={false} onError={onBroken} /></span>
                    : onEdit ? <button type="button" className="fm-frame" data-empty aria-haspopup="dialog" aria-label={`${t("cloud.video.editShows", { number })}: ${shot.shows}`} onClick={(event) => onEdit(shot, "shows", event.currentTarget)}><span className="fm-words"><span>{shot.shows}</span></span></button>
                        : <span className="fm-frame" data-empty><span className="fm-words"><span className={failed ? "fm-failed" : undefined}>{failed ?? shot.shows}</span></span></span>}
                <span className="fm-edge"><span>{number} · {seconds(shot.seconds)}</span><span>{t(`cloud.video.shot.${shot.as}`)}</span></span>
                {todo && shot.todo?.length ? <span className="fm-new">{shot.todo.map((part) => t(`cloud.video.change.todo.${part}`)).join(" · ")}</span> : null}
                {onEdit && shot.as !== "card" ? <button type="button" className="fm-says" aria-haspopup="dialog" aria-label={`${t("cloud.video.editLine", { number })}: ${shot.line ?? ""}`} onClick={(event) => onEdit(shot, "line", event.currentTarget)}>{shot.line || t("cloud.video.addLine")}</button>
                    : shot.line || (failed && shot.picture) ? <span className="fm-says">{shot.line}{failed && shot.picture ? <span className="fm-failed"> {failed}</span> : null}</span> : null}
            </li>;
        })}
    </ol>;
}

/** Before there are shots: empty frames, with the scenes in them as soon as they are thought of. */
export function EmptyStrip({ writing }: { writing?: Video["writing"] }) {
    const { t } = useTranslation(["workbench"]);
    const scenes = writing?.scenes ?? [];
    if (!scenes.length) return <img src="/studio/storyboard.webp" alt="" width={420} height={280} className="mx-auto w-52 sm:w-64" />;
    return <ol className="fm-film" data-big data-shape="upright" aria-label={t("cloud.video.shot.of")} tabIndex={0}>
        {scenes.map((scene, index) => <li key={index} className="fm-shot"><span className="fm-frame" data-empty><span className="fm-words"><span>{scene}</span></span></span><span className="fm-edge"><span>{index + 1}</span></span></li>)}
    </ol>;
}
