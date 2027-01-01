import { MAX_CLIP_SEC, UPLOAD_VIDEO_MAX_BYTES, assetResponseSchema, type UsableFormat, type VideosResponse } from "@fantasmai/contracts";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cloudFetch, cloudJson } from "../api";
import { refreshCredits } from "../credits";
import { lookAtVideos, videosApi } from "../video/api";

/** The way of telling a video follows (contracts videos.ts, `usableFormatSchema`), and what it asks to be told. */
export function useFormats(known: VideosResponse | undefined, first: string) {
    const [id, setId] = useState(first), [told, setTold] = useState<Record<string, string>>({}), [made, setMade] = useState<UsableFormat[]>([]);
    const list = [...(known?.formats ?? []), ...made.filter((one) => !known?.formats.some((other) => other.id === one.id))], chosen = list.find((format) => format.id === id);
    const inputs = Object.fromEntries((chosen?.inputs ?? []).flatMap(({ name }) => (told[name]?.trim() ? [[name, told[name].trim()]] : [])));
    return {
        list, chosen, told, choose: setId, tell: (name: string, value: string) => setTold((now) => ({ ...now, [name]: value })),
        add: (format: UsableFormat) => { setMade((now) => [...now, format]); setId(format.id); },
        missing: (chosen?.inputs ?? []).filter(({ name, optional }) => !optional && !inputs[name]).map(({ name }) => name),
        sent: chosen ? { format: { id: chosen.id, from: chosen.from, ...(Object.keys(inputs).length ? { inputs } : {}) } } : {},
    };
}
export type Formats = ReturnType<typeof useFormats>;

export function FormatPick({ formats, disabled }: { formats: Formats; disabled: boolean }) {
    const { t } = useTranslation(["workbench"]);
    if (!formats.list.length) return null;
    return <label><span>{t("cloud.formats.label")}</span><select aria-label={t("cloud.formats.label")} value={formats.chosen?.id ?? ""} disabled={disabled} onChange={({ target }) => formats.choose(target.value)}>
        <option value="">{t("cloud.formats.none")}</option>
        {formats.list.map(({ id, title }) => <option key={id} value={id}>{t("cloud.formats.like", { title })}</option>)}
    </select></label>;
}

export function FormatInputs({ formats, disabled, asked }: { formats: Formats; disabled: boolean; asked: boolean }) {
    const { t } = useTranslation(["workbench"]);
    if (!formats.chosen) return null;
    return <div className="fm-stack">
        <p className="fm-quiet">{formats.chosen.description && formats.chosen.from === "recipe" ? `${formats.chosen.description} ` : ""}{t("cloud.formats.sets")}</p>
        {formats.chosen.inputs.map(({ name, optional, help }) => <label key={name} className="fm-label">{optional ? t("cloud.formats.optional", { name }) : name}
            <input className="fm-field" maxLength={500} value={formats.told[name] ?? ""} placeholder={help} disabled={disabled} aria-invalid={asked && formats.missing.includes(name) || undefined} onChange={({ target }) => formats.tell(name, target.value)} />
        </label>)}
        {asked && formats.missing.length ? <p role="alert"><strong>{t("cloud.formats.missing")}</strong></p> : null}
    </div>;
}

const LOOK_MS = 4_000, LOOKS = 90;

/** "Make one like this": how a video is built becomes a format. The file is only looked at: it leaves the account again. */
export function LikeThis({ price, agree, onAgree, onMade, onBack }: { price?: string; /** It says where the video goes first. */ agree?: string; onAgree: () => void; onMade: (format: UsableFormat) => void; onBack: () => void }) {
    const { t } = useTranslation(["workbench", "errors"]);
    const picker = useRef<HTMLInputElement>(null), title = useRef<HTMLHeadingElement>(null), here = useRef<AbortController>(undefined);
    const [file, setFile] = useState<File>(), [whose, setWhose] = useState<"mine" | "someone_else">(), [busy, setBusy] = useState<"uploading" | "looking">(), [problem, setProblem] = useState<string>();
    useEffect(() => { title.current?.focus({ preventScroll: true }); title.current?.scrollIntoView({ block: "center" }); return () => here.current?.abort(); }, []);
    const tooLarge = Boolean(file && file.size > UPLOAD_VIDEO_MAX_BYTES);
    const look = async () => {
        if (!file || !whose) return;
        onAgree();
        const controller = here.current = new AbortController(), { signal } = controller;
        setProblem(undefined);
        setBusy("uploading");
        let assetId: string | undefined;
        try {
            assetId = (await cloudJson("/v1/assets/video", assetResponseSchema, { method: "POST", body: file, headers: { "Content-Type": "video/mp4", "X-File-Name": encodeURIComponent(file.name) }, signal })).asset.id;
            setBusy("looking");
            for (let round = 0; round < LOOKS; round++) {
                const { format } = await videosApi.like({ assetId, whose }, signal);
                if (format) { lookAtVideos(); return onMade(format); }
                await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
                signal.throwIfAborted();
            }
            setProblem(t("cloud.formats.tooSlow"));
        } catch (error) {
            if (!signal.aborted) setProblem(error instanceof Error && error.message ? error.message : t("errors:INTERNAL"));
        } finally {
            if (assetId) void cloudFetch(`/v1/assets/${encodeURIComponent(assetId)}`, { method: "DELETE" }).catch((error: unknown) => console.warn("[formats]", error));
            void refreshCredits();
            setBusy(undefined);
        }
    };
    return <section className="fm fm-create">
        <div><h2 ref={title} tabIndex={-1} className="fm-ask outline-none">{t("cloud.formats.title")}</h2><p className="fm-quiet">{t("cloud.formats.intro")}</p></div>
        <input ref={picker} hidden type="file" accept="video/mp4,.mp4" onChange={({ target }) => { const [chosen] = target.files ?? []; if (chosen) { setFile(chosen); setProblem(undefined); } target.value = ""; }} />
        <div className="fm-row"><button type="button" className="fm-b" disabled={Boolean(busy)} onClick={() => picker.current?.click()}>{t("cloud.formats.choose")}</button><span className="break-all">{file?.name ?? t("cloud.formats.limits", { minutes: MAX_CLIP_SEC / 60, mb: UPLOAD_VIDEO_MAX_BYTES / 1024 ** 2 })}</span></div>
        {tooLarge ? <p role="alert" className="fm-bad">{t("cloud.made.tooLarge")}</p> : null}
        <fieldset className="fm-options" disabled={Boolean(busy)}><legend className="sr-only">{t("cloud.formats.whose")}</legend>{(["mine", "someone_else"] as const).map((one) => <label key={one}><input type="radio" name="whose" checked={whose === one} onChange={() => setWhose(one)} />{t(`cloud.formats.${one}`)}</label>)}</fieldset>
        {whose === "someone_else" ? <p>{t("cloud.formats.onlyHow")}</p> : null}
        <p className="fm-quiet fm-small">{t("cloud.formats.silent")}{agree ? ` ${agree}` : ""}</p>
        {problem ? <p role="alert" className="fm-bad">{problem}</p> : null}
        <div className="fm-row">
            <button type="button" className="fm-b" data-main disabled={Boolean(busy) || !file || tooLarge || !whose || !price} onClick={() => void look()}>{busy ? t(`cloud.formats.${busy}`) : t(agree ? "cloud.formats.agreeLook" : "cloud.formats.look", { credits: price ?? "" })}</button>
            <button type="button" className="fm-b" data-plain onClick={onBack}>{t("cloud.box.paste.back")}</button>
        </div>
    </section>;
}
