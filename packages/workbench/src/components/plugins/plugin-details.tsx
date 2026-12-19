import { lazy, Suspense, useEffect, useState } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { useTranslation } from "react-i18next";
import { pluginDisplayText, pluginDisplayVersion, type InstalledPlugin } from "@infinite-canvas/shared/plugins";
import { readPluginAsset } from "@workbench/lib/plugins/manager";
import { Skeleton } from "@workbench/components/ui/react-bits";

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
            : content === undefined ? <ReadmeSkeleton />
            : <Suspense fallback={<ReadmeSkeleton />}><Streamdown mode="static" skipHtml className="plugin-readme" controls={false} lineNumbers={false}>{content}</Streamdown></Suspense>}
    </div>;
}

function ReadmeSkeleton() {
    const { t } = useTranslation("workbench");
    return <div role="status" aria-label={t("pluginView.readmeLoading")} className="space-y-3 py-4">
        <Skeleton className="h-5 w-1/3 rounded" />
        <Skeleton className="h-4 w-full rounded" />
        <Skeleton className="h-4 w-11/12 rounded" />
        <Skeleton className="h-4 w-4/5 rounded" />
        <Skeleton className="mt-4 h-24 w-full rounded-xl" />
    </div>;
}
