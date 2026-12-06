import { useLayoutEffect, useRef, useState } from "react";
import type { PluginSyncProgress, PluginSyncTransport } from "@infinite-canvas/plugin-sdk";
import type { RegisteredContribution } from "@infinite-canvas/plugin-sdk/runtime";
import { PluginScope } from "@infinite-canvas/plugin-sdk/scope";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { useTranslation } from "react-i18next";
import { formatDate, formatList } from "@fantasmai/i18n";
import type { SyncConnectionConfig } from "@infinite-canvas/shared/workspace-config";
import { openSyncSettings, syncStatusMessage } from "@workbench/lib/plugins/sync-transport";

export function SyncConnectionSettings({ entry, scope }: { entry: RegisteredContribution<PluginSyncTransport>; scope: PluginScope }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const active = useRef<ReturnType<typeof openSyncSettings> | null>(null);
    const pending = useRef<ReturnType<typeof openSyncSettings> | null>(null);
    const [config, setConfig] = useState<SyncConnectionConfig>();
    const [status, setStatus] = useState("");
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState<Record<string, PluginSyncProgress>>({});
    useLayoutEffect(() => {
        if (scope.signal.aborted || entry.signal.aborted) return;
        const view = new PluginScope();
        const api = openSyncSettings(entry, view);
        setConfig(undefined); setStatus(""); setBusy(false); setProgress({});
        active.current = api;
        const release = scope.add(() => view.close());
        const signal = AbortSignal.any([scope.signal, entry.signal]);
        const close = () => {
            if (active.current === api) active.current = null;
            view.cancel();
            void release().catch((error) => console.error("[sync] settings close", error));
        };
        if (signal.aborted) close();
        else {
            signal.addEventListener("abort", close, { once: true });
            void api.load().then((value) => { if (active.current === api) setConfig(value); }, () => {
                if (active.current === api) setStatus(t("syncSettings.readFailed"));
            });
        }
        return () => { signal.removeEventListener("abort", close); close(); };
    }, [entry, scope]);

    async function run(action: "save" | "test" | "sync") {
        const api = active.current;
        if (!api || !config || pending.current === api) return;
        pending.current = api;
        setBusy(true); setStatus(""); setProgress({});
        try {
            const result = await api.run(action, config, (event) => {
                if (active.current !== api) return;
                setStatus(event.stage);
                if (event.domain) setProgress((previous) => ({ ...previous, [event.domain!]: event }));
            });
            if (active.current !== api) return;
            setConfig(result.connection);
            setStatus(result.domains ? t("syncSettings.synced", { details: formatList(i18n.language, result.domains.map(({ title, count }) => t("syncSettings.domainCount", { title, count }))) }) : action === "test" ? t("syncSettings.connectionOk") : t("syncSettings.saved"));
        } catch (error) { if (active.current === api) setStatus(syncStatusMessage(error)); }
        finally {
            if (pending.current === api) pending.current = null;
            if (active.current === api) setBusy(false);
        }
    }
    return <section className="space-y-3" aria-label={entry.value.title}>
        {config && <>
            <label className="block">{t("syncSettings.url")}<Input disabled={busy} value={config.url} onChange={(event) => setConfig({ ...config, url: event.target.value })} /></label>
            <label className="block">{t("syncSettings.directory")}<Input disabled={busy} value={config.directory} onChange={(event) => setConfig({ ...config, directory: event.target.value })} /></label>
            {entry.value.fields.map(({ key, title, secret }) =>
                <label key={key} className="block">{title}<Input type={secret ? "password" : "text"} disabled={busy} value={config.values[key]} onChange={(event) => setConfig({ ...config, values: { ...config.values, [key]: event.target.value } })} /></label>)}
            <div className="flex flex-wrap gap-2">
                <Button disabled={busy} variant="outline" onClick={() => void run("save")}>{t("syncSettings.save")}</Button>
                <Button disabled={busy || !config.url} variant="outline" onClick={() => void run("test")}>{t("syncSettings.test")}</Button>
                <Button disabled={busy || !config.url} onClick={() => void run("sync")}>{t("syncSettings.syncNow")}</Button>
            </div>
            {config.lastSyncedAt && <p>{t("syncSettings.lastSynced", { date: formatDate(i18n.language, config.lastSyncedAt, { dateStyle: "medium", timeStyle: "short" }) })}</p>}
        </>}
        {Object.values(progress).map((item) => <p key={item.domain}>{item.label} · {item.stage} {item.total ? `${item.current}/${item.total}` : ""}</p>)}
        <p role="status">{status || (!config ? t("syncSettings.loading") : "")}</p>
    </section>;
}
