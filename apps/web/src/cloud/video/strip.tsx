import type { AspectRatio, Video, VideoShot } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { useTranslation } from "react-i18next";

export const shapeOf = (aspect: AspectRatio): "upright" | "wide" | "square" => {
    const [width = 1, height = 1] = aspect.split(":").map(Number);
    return width === height ? "square" : width > height ? "wide" : "upright";
};

export type ShotPart = "shows" | "line";

/**
 * The video as a strip of film: numbered frames with their plain facts on the edge. It is the plan (words in empty frames), the progress
 * (pictures arrive in them) and the result. `onEdit`: the words can be pressed, to change them.
 */
export function Strip({ video, onEdit, onBroken }: { video: Pick<Video, "shots" | "aspectRatio" | "status">; onEdit?: (shot: VideoShot, part: ShotPart) => void; onBroken?: () => void }) {
    const { t, i18n } = useTranslation(["workbench"]);
    const seconds = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "narrow", maximumFractionDigits: 1 });
    return <ol className="fm-film" data-big data-shape={shapeOf(video.aspectRatio)} aria-label={t("cloud.video.shot.of")} tabIndex={0}>
        {video.shots.map((shot, index) => {
            const number = index + 1, name = t("cloud.video.shot.number", { number });
            // Going to be made again, or refused: said in the frame, over whatever stands in for it.
            const failed = shot.failed ? t(`cloud.video.shot.${shot.failed}`) : undefined;
            return <li key={shot.id} className="fm-shot">
                {shot.picture ? <span className="fm-frame"><img src={shot.picture.thumbnailUrl ?? shot.picture.url} alt={`${name}: ${shot.shows}`} draggable={false} onError={onBroken} /></span>
                    : onEdit ? <button type="button" className="fm-frame" data-empty aria-label={`${t("cloud.video.editShows", { number })}: ${shot.shows}`} onClick={() => onEdit(shot, "shows")}><span className="fm-words"><span>{shot.shows}</span></span></button>
                        : <span className="fm-frame" data-empty><span className="fm-words"><span className={failed ? "fm-failed" : undefined}>{failed ?? shot.shows}</span></span></span>}
                <span className="fm-edge"><span>{number} · {seconds(shot.seconds)}</span><span>{t(`cloud.video.shot.${shot.as}`)}</span></span>
                {onEdit && shot.as !== "card" ? <button type="button" className="fm-says" aria-label={`${t("cloud.video.editLine", { number })}: ${shot.line ?? ""}`} onClick={() => onEdit(shot, "line")}>{shot.line || t("cloud.video.addLine")}</button>
                    : shot.line || (failed && shot.picture) ? <span className="fm-says">{shot.line}{failed && shot.picture ? <span className="fm-failed"> {failed}</span> : null}</span> : null}
            </li>;
        })}
    </ol>;
}

/** Before there are shots: empty frames, with the scenes in them as soon as they are thought of. */
export function EmptyStrip({ writing }: { writing?: Video["writing"] }) {
    const { t } = useTranslation(["workbench"]);
    const scenes = writing?.scenes.length ? writing.scenes : ["", "", "", ""];
    return <ol className="fm-film" data-big data-shape="upright" aria-label={t("cloud.video.shot.of")} tabIndex={0}>
        {scenes.map((scene, index) => <li key={index} className="fm-shot"><span className="fm-frame" data-empty><span className="fm-words"><span>{scene}</span></span></span><span className="fm-edge"><span>{index + 1}</span></span></li>)}
    </ol>;
}
