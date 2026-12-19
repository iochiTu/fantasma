import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { defaultOutroTitle } from "../branding";
import type { ShortBranding, ShortProject } from "../store";

export function BrandingControls({
    project,
    busy,
    onUpdate,
    compact = false,
}: {
    project: ShortProject;
    busy: boolean;
    onUpdate: (updater: (current: ShortProject) => ShortProject) => void;
    compact?: boolean;
}) {
    const { t } = useTranslation("workbench");
    const watermarkId = useId();
    const outroId = useId();
    const outroTitleId = useId();
    const outroSubId = useId();
    const branding = project.branding ?? {};

    const updateBranding = (patch: Partial<ShortBranding>) => {
        onUpdate((current) => ({
            ...current,
            branding: {
                ...current.branding,
                ...patch,
            },
        }));
    };

    const content = (
        <div className={compact ? "grid w-full gap-2.5 text-left sm:grid-cols-2" : "flex flex-col gap-3"}>
            <div className="flex flex-col gap-1.5">
                <Label htmlFor={watermarkId} className="text-xs font-medium text-muted-foreground">
                    {t("cloud.shorts.branding.watermarkLabel")}
                </Label>
                <Input
                    id={watermarkId}
                    disabled={busy}
                    maxLength={60}
                    value={branding.watermark ?? ""}
                    placeholder={t("cloud.shorts.branding.watermarkPlaceholder")}
                    onChange={(event) => updateBranding({ watermark: event.target.value })}
                    className={compact ? "h-8 text-xs" : undefined}
                />
            </div>

            <div className="flex items-center justify-between gap-3">
                <Label htmlFor={outroId} className="text-xs font-medium text-muted-foreground">
                    {t("cloud.shorts.branding.outroToggle")}
                </Label>
                <Switch
                    id={outroId}
                    checked={Boolean(branding.outroEnabled)}
                    disabled={busy}
                    onCheckedChange={(outroEnabled) => updateBranding({ outroEnabled })}
                />
            </div>

            {branding.outroEnabled ? (
                <div className={compact ? "grid gap-2.5 sm:col-span-2 sm:grid-cols-2" : "flex flex-col gap-2.5"}>
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor={outroTitleId} className="text-xs font-medium text-muted-foreground">
                            {t("cloud.shorts.branding.outroTitleLabel")}
                        </Label>
                        <Input
                            id={outroTitleId}
                            disabled={busy}
                            maxLength={80}
                            value={branding.outroTitle ?? ""}
                            placeholder={defaultOutroTitle(project)}
                            onChange={(event) => updateBranding({ outroTitle: event.target.value })}
                            className={compact ? "h-8 text-xs" : undefined}
                        />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor={outroSubId} className="text-xs font-medium text-muted-foreground">
                            {t("cloud.shorts.branding.outroSubtitleLabel")}
                        </Label>
                        <Input
                            id={outroSubId}
                            disabled={busy}
                            maxLength={60}
                            value={branding.outroSubtitle ?? ""}
                            placeholder={branding.watermark?.trim() || t("cloud.shorts.branding.outroSubtitlePlaceholder")}
                            onChange={(event) => updateBranding({ outroSubtitle: event.target.value })}
                            className={compact ? "h-8 text-xs" : undefined}
                        />
                    </div>
                </div>
            ) : null}
        </div>
    );

    if (!compact) return content;

    return (
        <div className="flex w-full flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3">
            <span className="text-xs font-semibold text-foreground">{t("cloud.shorts.branding.title")}</span>
            {content}
        </div>
    );
}
