import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Copy } from "lucide-react";

import { AgentBeam } from "@workbench/components/agent/agent-beam";
import { useHostFeatures } from "@workbench/services/host-features";
import { storage } from "@workbench/services/storage/runtime";
import { useCopyText } from "@workbench/hooks/use-copy-text";
import { useCanvasMcpStore } from "@workbench/stores/use-canvas-mcp-store";
import "./config-network.css";

const agentCommand = "npx -y @basketikun/infinite-canvas@latest serve";
const npxMcp = { command: "npx", args: ["-y", "@basketikun/infinite-canvas@latest", "mcp"] };

export function ConfigExternalAgent() {
    const HostExternalAgent = useHostFeatures().externalAgentComponent;
    if (HostExternalAgent) return <HostExternalAgent />;
    return <LocalExternalAgent />;
}

function LocalExternalAgent() {
    const { t } = useTranslation(["workbench", "common"]);
    const copyText = useCopyText();
    const connected = useCanvasMcpStore((state) => state.connected);
    const enabled = useCanvasMcpStore((state) => state.enabled);
    const error = useCanvasMcpStore((state) => state.error);
    const [mcp, setMcp] = useState(npxMcp);
    useEffect(() => { if (storage.kind === "server") void fetch("/config").then((response) => response.json()).then((config) => { if (config.mcp) setMcp(config.mcp); }); }, []);
    const mcpConfig = JSON.stringify({ mcpServers: { "infinite-canvas": mcp } }, null, 2);
    const status = connected ? t("externalAgent.connected") : enabled && !error ? t("externalAgent.connecting") : t("externalAgent.notConnected");

    if (storage.kind !== "server") return (
        <div className="agent-connection settings-network generation-workspace-controls flex flex-col gap-4">
            <AgentBeam />
            <p className="text-muted-foreground">{t("externalAgent.webIntro", { tab: t("settings.tabs.externalAgent") })}</p>
            <div className="flex min-w-0 items-start gap-1">
                <span className="min-w-0"><code className="break-all">{agentCommand}</code></span>
                <Button type="button" variant="ghost" size="xs" className="settings-command-copy" title={t("externalAgent.copyCommand")} aria-label={t("externalAgent.copyCommand")} onClick={() => void copyText(agentCommand, t("externalAgent.commandCopied"))}><Copy aria-hidden className="size-3.5" /></Button>
            </div>
            <p className="text-muted-foreground">{t("externalAgent.webRequirements")}</p>
        </div>
    );
    return (
        <div className="agent-connection settings-network generation-workspace-controls flex flex-col gap-4">
            <AgentBeam />
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p role="status" className={`flex items-center gap-2 font-medium ${connected ? "text-emerald-600 dark:text-emerald-400" : enabled && !error ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>
                    <span className={`size-2 rounded-full ${connected ? "bg-emerald-500" : enabled && !error ? "animate-pulse bg-amber-500" : "bg-muted-foreground/50"}`} />
                    {status}
                </p>
                <div className="flex gap-1">
                    <Button type="button" variant="ghost" size="sm" onClick={() => copyText(t("externalAgent.instructions", { origin: window.location.origin, config: mcpConfig }), t("externalAgent.instructionsCopied"))}><Copy aria-hidden className="size-4" />{t("externalAgent.copyInstructions")}</Button>
                    <Button type="button" variant="ghost" size="sm" aria-label={connected ? t("externalAgent.disconnect") : t("externalAgent.connect")} onClick={() => connected ? useCanvasMcpStore.getState().disconnect() : useCanvasMcpStore.getState().connect()}>{connected ? t("externalAgent.disconnect") : t("externalAgent.connectSpaced")}</Button>
                </div>
            </div>
            {error && <div role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</div>}
            <p className="text-muted-foreground">{t("externalAgent.addConfigHint")}</p>
            <section className="flex min-w-0 flex-col gap-2" aria-labelledby="local-agent-manual-setup">
                <div className="flex items-center justify-between gap-2">
                    <h3 id="local-agent-manual-setup" className="text-sm font-semibold">{t("externalAgent.manual")}</h3>
                    <Button type="button" variant="ghost" size="xs" onClick={() => void copyText(mcpConfig, t("externalAgent.configCopied"))}><Copy aria-hidden className="size-3.5" />{t("externalAgent.copyJson")}</Button>
                </div>
                <pre className="whitespace-pre-wrap break-all text-xs leading-5">{mcpConfig}</pre>
                <p className="text-muted-foreground">{t("externalAgent.localRequirements")}</p>
            </section>
        </div>
    );
}
