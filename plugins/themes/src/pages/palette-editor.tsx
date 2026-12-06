import { useState } from "react";
import type { PluginAppearance } from "@infinite-canvas/plugin-sdk";
import { useT } from "../i18n";

const labels = ["background", "panel", "surface", "text", "muted", "border", "accent", "accentText"] as const;
const canvasFields = [
    ["canvas", "background", "canvasBackground", "background"], ["canvas", "dot", "gridDot", "border"],
    ["canvas", "line", "gridLine", "border"], ["node", "panel", "nodePanel", "panel"], ["node", "activeStroke", "selectedStroke", "accent"],
    ["toolbar", "panel", "toolbarBackground", "panel"],
] as const;

export function PaletteEditor({ appearance, customized, saving, onSave }: { appearance: PluginAppearance; customized: boolean; saving: boolean; onSave: (palette: PluginAppearance | null) => void }) {
    const t = useT();
    const [draft, setDraft] = useState(appearance);
    return <fieldset className="theme-editor" disabled={saving}>
        <legend>{t("palette.title")}</legend>
        <div className="theme-color-grid">{labels.map((key) => <label key={key}>
            {t(`palette.colors.${key}`)}<input type="color" value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />
        </label>)}</div>
        <h2>{t("palette.canvasDetails")}</h2>
        <div className="theme-color-grid">{canvasFields.map(([section, token, title, base]) => {
            const colors: Record<string, string> = draft.canvasTheme?.[section] ?? {};
            return <label key={section + token}>{t(`palette.canvas.${title}`)}<input type="color" value={colors[token] ?? draft[base]} onChange={(event) => setDraft({
                ...draft, canvasTheme: { ...draft.canvasTheme, [section]: { ...colors, [token]: event.target.value } },
            })} /></label>;
        })}</div>
        <div className="theme-color-preview" style={{ background: draft.canvasTheme?.canvas?.background ?? draft.background, color: draft.text }}>
            <div style={{ background: draft.canvasTheme?.node?.panel ?? draft.panel, borderColor: draft.canvasTheme?.node?.activeStroke ?? draft.accent }}>
                <strong>{t("palette.preview")}</strong><span style={{ color: draft.muted }}>{t("palette.previewText")}</span>
                <i style={{ background: draft.accent, color: draft.accentText }}>{t("palette.selected")}</i>
            </div>
        </div>
        <div className="theme-editor-buttons">
            <button className="theme-editor-action" disabled={draft === appearance} onClick={() => onSave({ ...draft, useDefaultColors: false })}>{t("palette.apply")}</button>
            <button className="theme-editor-action" disabled={!customized && draft === appearance} onClick={() => { setDraft(appearance); onSave(null); }}>{t("palette.reset")}</button>
        </div>
    </fieldset>;
}
