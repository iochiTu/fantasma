import { lazy, Suspense, useEffect, useState } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { useTranslation } from "react-i18next";
import { pluginDisplayText, pluginDisplayVersion, type InstalledPlugin } from "@infinite-canvas/shared/plugins";
import { readPluginAsset } from "@workbench/lib/plugins/manager";

import "./plugin-readme.css";

const Streamdown = lazy(() => import("streamdown").then(({ Streamdown }) => ({ default: Streamdown })));

export function PluginDetails({ record }: { record: InstalledPlugin }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const [content, setContent] = useState<string>();
    const [failed, setFailed] = useState(false);
    const [retry, setRetry] = useState(0);
    const pkg = record.package;
    const locale = i18n.language;
    const { description } = pluginDisplayText(pkg, locale);
    useEffect(() => {
        let active = true;
        setContent(undefined);
        setFailed(false);
        if (pkg.infiniteCanvas.readme) {
            void readPluginAsset(record, "readme", locale).then((value) => { if (active) setContent(value); }).catch((error) => {
                console.error("[plugins] readme unavailable", error);
                if (active) setFailed(true);
            });
        }
        return () => { active = false; };
    }, [record, pkg.infiniteCanvas.readme, retry, locale]);
    return <div className="space-y-6">
        {description ? <p className="m-0 text-sm leading-6">{description}</p> : null}
        <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
            {pluginDisplayVersion(pkg) ? <div><dt className="opacity-50">{t("pluginView.version")}</dt><dd className="mt-1">{pluginDisplayVersion(pkg)}</dd></div> : null}
            {pkg.author ? <div><dt className="opacity-50">{t("pluginView.author")}</dt><dd className="mt-1">{pkg.author}</dd></div> : null}
        </dl>
        {failed ? <div role="alert" className="flex items-center gap-3 text-sm"><span>{t("pluginView.readmeFailed")}</span><Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>{t("common:actions.retry")}</Button></div>
            : !pkg.infiniteCanvas.readme ? null
            : content === undefined ? <p role="status" className="py-8 text-sm text-muted-foreground">{t("pluginView.readmeLoading")}</p>
            : <Suspense fallback={<p role="status" className="py-8 text-sm text-muted-foreground">{t("pluginView.readmeLoading")}</p>}><Streamdown mode="static" skipHtml className="plugin-readme" controls={false} lineNumbers={false}>{content}</Streamdown></Suspense>}
    </div>;
}
