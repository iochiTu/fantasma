import { useState } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { RadioGroup, RadioGroupItem } from "@infinite-canvas/plugin-sdk/ui/radio-group";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import type { PluginContext, PluginSettings } from "@infinite-canvas/plugin-sdk";
import { Overview } from "../components/overview";
import { saveStatisticsSettings, type StatisticsSettings } from "../lib/statistics";
import { statistics } from "../setup";
import { t, useT } from "../i18n";

function StatisticsPreferences({ ctx }: { ctx: PluginContext }) {
    const t = useT();
    const [value, setValue] = useState<StatisticsSettings>(() => statistics.getSnapshot().settings);
    const [saving, setSaving] = useState(false);
    const [result, setResult] = useState<"saved" | "failed">();
    return <form className="api-stats-settings" onSubmit={(event) => {
        event.preventDefault();
        setSaving(true);
        setResult(undefined);
        void saveStatisticsSettings(ctx, value).then(() => setResult("saved")).catch((error) => {
            console.error("[api-stats] settings save failed", error);
            setResult("failed");
        }).finally(() => setSaving(false));
    }}>
        <fieldset disabled={saving || ctx.signal.aborted}>
            <legend id="stats-period-label">{t("settings.defaultPeriod")}</legend>
            <RadioGroup aria-labelledby="stats-period-label" value={value.defaultPeriod} disabled={saving || ctx.signal.aborted} className="api-stats-period-options" onValueChange={(period) => { setValue({ ...value, defaultPeriod: period as StatisticsSettings["defaultPeriod"] }); setResult(undefined); }}>
                {(["today", "week", "month", "all"] as const).map((period) => <Label key={period} htmlFor={`stats-period-${period}`} className="api-stats-period"><RadioGroupItem id={`stats-period-${period}`} value={period} />{t(`periods.${period}`)}</Label>)}
            </RadioGroup>
        </fieldset>
        <div className="api-stats-recording">
            <div className="api-stats-recording-label">
                <Label htmlFor="stats-recording">{t("settings.recording")}</Label>
                <p id="stats-recording-description" className="api-stats-description">{t("settings.recordingDescription")}</p>
            </div>
            <Switch id="stats-recording" aria-describedby="stats-recording-description" checked={value.recordingEnabled} disabled={saving || ctx.signal.aborted} onCheckedChange={(checked) => { setValue({ ...value, recordingEnabled: checked }); setResult(undefined); }} />
        </div>
        <div className="api-stats-recording">
            <div className="api-stats-recording-label">
                <Label htmlFor="stats-payloads">{t("settings.payloads")}</Label>
                <p id="stats-payloads-description" className="api-stats-description">{t("settings.payloadsDescription")}</p>
            </div>
            <Switch id="stats-payloads" aria-describedby="stats-payloads-description" checked={value.capturePayloads !== false} disabled={saving || ctx.signal.aborted} onCheckedChange={(checked) => { setValue({ ...value, capturePayloads: checked }); setResult(undefined); }} />
        </div>
        <div className="api-stats-recording">
            <div className="api-stats-recording-label">
                <Label htmlFor="stats-sidebar">{t("settings.sidebar")}</Label>
                <p id="stats-sidebar-description" className="api-stats-description">{t("settings.sidebarDescription")}</p>
            </div>
            <Switch id="stats-sidebar" aria-describedby="stats-sidebar-description" checked={value.showInSidebar} disabled={saving || ctx.signal.aborted} onCheckedChange={(checked) => { setValue({ ...value, showInSidebar: checked }); setResult(undefined); }} />
        </div>
        <div className="api-stats-settings-actions"><Button type="submit" disabled={saving || ctx.signal.aborted}>{saving ? t("settings.saving") : t("settings.save")}</Button>{result ? <span role={result === "failed" ? "alert" : "status"} className="api-stats-caption">{result === "saved" ? t("settings.saved") : t("settings.saveFailed")}</span> : null}</div>
    </form>;
}

export const settings: PluginSettings = { id: "api-stats:settings", get title() { return t("settings.title"); }, Content: StatisticsPreferences };
export const overview: PluginSettings = { id: "api-stats:overview", get title() { return t("title"); }, Content: ({ ctx }) => <Overview ctx={ctx} embedded /> };
