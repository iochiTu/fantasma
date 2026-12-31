import { BRAND_LIMITS, DEFAULT_BRAND_COLORS, SPEECH_VOICES, looksResponseSchema, savedLookSchema, type SavedLookView } from "@fantasmai/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { z } from "zod";
import { CloudApiError, cloudFetch, cloudJson } from "../api";
import { isOwnKeyMode } from "../mode";
import { VOICE_KEYS } from "../shorts/components/voice-profiles";
import { uploadPhoto } from "../stories/cloud-sync";
import { lookAtVideos } from "../video/api";
import "../video/fm.css";
import { Ask } from "../video/parts";
import { changedLook, draftOf, type LookDraft } from "./draft";

/** `/looks`: what every new video wears without being asked again; one for each channel or shop. Assistants save the same ones (save_brand). */
export function LooksRoute() {
    return isOwnKeyMode() ? <Navigate to="/" replace /> : <Looks />;
}

const at = (id?: string) => `/v1/looks${id ? `/${encodeURIComponent(id)}` : ""}`;
const CAPTIONS = ["viral", "karaoke", "drama", "minimal"] as const;

function Looks() {
    const { t } = useTranslation(["workbench", "errors"]);
    const [looks, setLooks] = useState<SavedLookView[]>(), [open, setOpen] = useState<string>(), [problem, setProblem] = useState<string>();
    const read = useCallback(async () => {
        try { setLooks((await cloudJson(at(), looksResponseSchema)).looks); setProblem(undefined); } catch (error) { setProblem(error instanceof Error && error.message ? error.message : t("errors:INTERNAL")); }
    }, [t]);
    useEffect(() => { void read(); }, [read]);
    const done = async () => { setOpen(undefined); await read(); lookAtVideos(); };
    return <div className="h-full overflow-y-auto"><div className="fm fm-page"><div>
        <header><h1>{t("cloud.looks.title")}</h1><p className="fm-quiet">{t("cloud.looks.intro")}</p></header>
        {problem ? <div role="alert" className="fm-row"><p className="fm-bad">{problem}</p><button type="button" className="fm-b" onClick={() => void read()}>{t("cloud.video.tryAgain")}</button></div> : null}
        {looks?.length ? <ul className="fm-list">{looks.map((look) => <li key={look.id}>
            {open === look.id ? <LookForm look={look} onDone={done} onCancel={() => setOpen(undefined)} /> : <div className="fm-row" style={{ padding: "12px 0" }}>
                {look.logo ? <img src={look.logo.url} alt="" className="fm-logo" draggable={false} /> : <span className="fm-logo" aria-hidden style={{ background: look.brand.colors?.accent ?? DEFAULT_BRAND_COLORS.accent }} />}
                <span className="min-w-0 flex-1"><strong className="block">{look.name || t("cloud.looks.unnamed")}</strong><span className="fm-quiet fm-small">{[look.brand.handle, look.usual ? t("cloud.looks.usual") : undefined].filter(Boolean).join(" · ")}</span></span>
                <button type="button" className="fm-b" disabled={open !== undefined} onClick={() => setOpen(look.id)}>{t("cloud.looks.change")}</button>
            </div>}
        </li>)}</ul> : null}
        {open === "new" ? <LookForm onDone={done} onCancel={() => setOpen(undefined)} /> : looks && looks.length < BRAND_LIMITS.looks ? <div><button type="button" className="fm-b" data-main={looks.length ? undefined : true} disabled={open !== undefined} onClick={() => setOpen("new")}>{t("cloud.looks.add")}</button></div> : null}
    </div></div></div>;
}

function LookForm({ look, onDone, onCancel }: { look?: SavedLookView; onDone: () => Promise<void>; onCancel: () => void }) {
    const { t } = useTranslation(["workbench", "common", "errors"]);
    const picker = useRef<HTMLInputElement>(null), [draft, setDraft] = useState(() => draftOf(look)), [logo, setLogo] = useState<{ url: string; file?: File } | undefined>(look?.logo);
    const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string>();
    useEffect(() => () => { if (logo?.file) URL.revokeObjectURL(logo.url); }, [logo]);
    const set = <K extends keyof LookDraft>(key: K, value: LookDraft[K]) => setDraft((now) => ({ ...now, [key]: value }));
    const act = async (work: () => Promise<unknown>) => {
        setBusy(true);
        setProblem(undefined);
        try { await work(); await onDone(); } catch (error) {
            setProblem(error instanceof CloudApiError && error.fields?.name?.includes("look_name_taken") ? t("cloud.looks.taken") : error instanceof Error && error.message ? error.message : t("errors:INTERNAL"));
            setBusy(false);
        }
    };
    const save = () => act(async () => {
        const logoAssetId = logo?.file ? await uploadPhoto(logo.file) : logo ? undefined : look?.brand.logoAssetId ? null : undefined;
        await cloudJson(at(look?.id), z.object({ look: savedLookSchema }), { method: look ? "PATCH" : "POST", body: JSON.stringify({ ...changedLook(draftOf(look), draft), ...(logoAssetId === undefined ? {} : { logoAssetId }) }), headers: { "Content-Type": "application/json" } });
    });
    const words = (key: "name" | "handle" | "closingText" | "closingLine", max: number, example?: string) => <label className="fm-label">{t(`cloud.looks.${key}`)}
        <input className="fm-field" maxLength={max} value={draft[key]} placeholder={example} disabled={busy} onChange={({ target }) => set(key, target.value)} /></label>;
    const color = (key: "accentColor" | "backgroundColor", usual: string) => <label className="fm-label">{t(`cloud.looks.${key}`)}<input type="color" className="fm-color" value={draft[key] || usual} disabled={busy} onChange={({ target }) => set(key, target.value)} /></label>;
    return <form className="fm-panel" style={{ margin: "12px 0" }} onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {words("name", BRAND_LIMITS.nameChars, t("cloud.looks.nameExample"))}
        {words("handle", BRAND_LIMITS.handleChars, "@maries_bakery")}
        <div className="fm-row">{logo ? <img src={logo.url} alt="" className="fm-logo" draggable={false} /> : null}
            <input ref={picker} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={({ target }) => { const [file] = target.files ?? []; if (file) setLogo({ url: URL.createObjectURL(file), file }); target.value = ""; }} />
            <button type="button" className="fm-b" disabled={busy} onClick={() => picker.current?.click()}>{t(logo ? "cloud.looks.otherLogo" : "cloud.looks.logo")}</button>
            {logo ? <button type="button" className="fm-b" data-plain disabled={busy} onClick={() => setLogo(undefined)}>{t("cloud.looks.noLogo")}</button> : null}
        </div>
        <div className="fm-picking">
            {color("accentColor", DEFAULT_BRAND_COLORS.accent)}{color("backgroundColor", DEFAULT_BRAND_COLORS.background)}
            <label className="fm-label">{t("cloud.video.change.voice.label")}<select className="fm-pick" value={draft.voice} disabled={busy} onChange={({ target }) => set("voice", target.value)}><option value="">{t("cloud.looks.any")}</option>{SPEECH_VOICES.map((voice) => <option key={voice} value={voice}>{t(VOICE_KEYS[voice])}</option>)}</select></label>
            <label className="fm-label">{t("cloud.video.change.captions.label")}<select className="fm-pick" value={draft.captions} disabled={busy} onChange={({ target }) => set("captions", target.value)}><option value="">{t("cloud.looks.any")}</option>{CAPTIONS.map((one) => <option key={one} value={one}>{t(`cloud.video.change.captions.${one}`)}</option>)}</select></label>
        </div>
        {words("closingText", BRAND_LIMITS.closingChars, t("cloud.looks.closingExample"))}
        {draft.closingText.trim() ? words("closingLine", BRAND_LIMITS.closingLineChars) : null}
        {look?.usual ? null : <label className="fm-tick"><input type="checkbox" checked={draft.usual} disabled={busy} onChange={({ target }) => set("usual", target.checked)} />{t("cloud.looks.makeUsual")}</label>}
        {problem ? <p role="alert" className="fm-bad">{problem}</p> : null}
        <div className="fm-row">
            <button type="submit" className="fm-b" data-main disabled={busy || !draft.name.trim() && !look}>{t("common:actions.save")}</button>
            <button type="button" className="fm-b" data-plain disabled={busy} onClick={onCancel}>{t("common:actions.cancel")}</button>
            {look ? <Ask label={t("cloud.video.more.delete")} question={t("cloud.looks.deleteAsk", { name: look.name || t("cloud.looks.unnamed") })} yes={t("cloud.video.more.delete")} no={t("cloud.video.keep")} disabled={busy} onYes={() => void act(() => cloudFetch(at(look.id), { method: "DELETE" }))} /> : null}
        </div>
    </form>;
}
