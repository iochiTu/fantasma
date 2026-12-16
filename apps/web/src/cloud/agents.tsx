import { API_KEY_EXPIRY_DAYS, MCP_PATH, apiKeyListSchema, apiKeySchema, createdApiKeySchema, type ApiKey } from "@fantasmai/contracts";
import { formatDate, formatNumber, formatRelativeTime } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@infinite-canvas/plugin-sdk/ui/tabs";
import { Check, Copy, KeyRound, Plug, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { z } from "zod";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { agentRenderResolution, setAgentRenders, useAgentRendersOn } from "./agent-renders/state";
import { cloudFetch, cloudJson } from "./api";
import { cloudConfig } from "./config";

/**
 * Account menu → Agents & API: personal API keys that let an agent (Claude, ChatGPT, Cursor, a script)
 * make images and videos with this account through MCP or the REST API, apps connected through OAuth (a
 * claude.ai or ChatGPT connector, approved on the consent screen), and how to connect each one.
 */

const problemText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/** How long Renew keeps an expiring or expired key working. */
const RENEW_DAYS = 90;

function CopyButton({ value, label }: { value: string; label: string }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [copied, setCopied] = useState(false);
    useEffect(() => {
        if (!copied) return;
        const timer = setTimeout(() => setCopied(false), 2000);
        return () => clearTimeout(timer);
    }, [copied]);
    return <Button type="button" size="sm" variant="outline" onClick={() => {
        navigator.clipboard.writeText(value).then(() => setCopied(true), () => toast.error(t("common:status.error"), workbenchMessageOptions.error));
    }}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        <span aria-live="polite">{copied ? t("cloud.agents.copied") : label}</span>
    </Button>;
}

function Snippet({ code, label }: { code: string; label: string }) {
    const { t } = useTranslation(["workbench"]);
    return <div className="flex flex-col gap-1.5">
        <pre className="max-h-48 overflow-auto rounded-md bg-muted px-3 py-2 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap select-all" aria-label={label}>{code}</pre>
        <div className="flex justify-end"><CopyButton value={code} label={t("cloud.agents.copy")} /></div>
    </div>;
}

/** Setup for each kind of agent. Commands and config files stay in English; only the steps around them are translated. */
function ConnectGuide({ secret }: { secret?: string }) {
    const { t } = useTranslation(["workbench"]);
    const { apiUrl } = cloudConfig();
    const mcpUrl = `${apiUrl}${MCP_PATH}`;
    const key = secret ?? "fm_YOUR_KEY";
    const claudeCode = `claude mcp add --transport http fantasmai ${mcpUrl} --header "Authorization: Bearer ${key}"`;
    const claudeDesktop = JSON.stringify({
        mcpServers: { fantasmai: { command: "npx", args: ["-y", "mcp-remote", mcpUrl, "--header", "Authorization:${FANTASMAI_AUTH}"], env: { FANTASMAI_AUTH: `Bearer ${key}` } } },
    }, null, 2);
    const cursor = JSON.stringify({ mcpServers: { fantasmai: { url: mcpUrl, headers: { Authorization: `Bearer ${key}` } } } }, null, 2);
    const curl = [
        `curl ${apiUrl}/v1/generations \\`,
        `  -H "Authorization: Bearer ${key}" -H "Content-Type: application/json" \\`,
        `  -H "Idempotency-Key: $(uuidgen)" \\`,
        `  -d '{"kind":"video","modelId":"minimax-h3","prompt":"A fox runs through fresh snow at sunrise","durationSec":6,"resolution":"768p","aspectRatio":"9:16"}'`,
        "",
        `curl "${apiUrl}/v1/generations/JOB_ID?wait=50" -H "Authorization: Bearer ${key}"`,
    ].join("\n");
    const step = "text-xs text-muted-foreground";
    return <Tabs defaultValue="connector" className="gap-3">
        <TabsList className="flex w-full flex-wrap group-data-[orientation=horizontal]/tabs:h-auto [&>button]:h-7 [&>button]:flex-none">
            <TabsTrigger value="connector">{t("cloud.agents.connect.connectorTab")}</TabsTrigger>
            <TabsTrigger value="claude-code">Claude Code</TabsTrigger>
            <TabsTrigger value="claude-desktop">Claude Desktop</TabsTrigger>
            <TabsTrigger value="cursor">Cursor</TabsTrigger>
            <TabsTrigger value="chatgpt">ChatGPT</TabsTrigger>
            <TabsTrigger value="api">{t("cloud.agents.connect.apiTab")}</TabsTrigger>
        </TabsList>
        <TabsContent value="connector" className="flex flex-col gap-2">
            <p className={step}>{t("cloud.agents.connect.connector")}</p>
            <Snippet code={mcpUrl} label="MCP" />
            <p className={step}>{t("cloud.agents.connect.connectorAuth")}</p>
        </TabsContent>
        <TabsContent value="claude-code" className="flex flex-col gap-2">
            <p className={step}>{t("cloud.agents.connect.claudeCode")}</p>
            <Snippet code={claudeCode} label="Claude Code" />
        </TabsContent>
        <TabsContent value="claude-desktop" className="flex flex-col gap-2">
            <p className={step}>{t("cloud.agents.connect.claudeDesktop")}</p>
            <Snippet code={claudeDesktop} label="Claude Desktop" />
        </TabsContent>
        <TabsContent value="cursor" className="flex flex-col gap-2">
            <p className={step}>{t("cloud.agents.connect.cursor")}</p>
            <Snippet code={cursor} label="Cursor" />
        </TabsContent>
        <TabsContent value="chatgpt" className="flex flex-col gap-2">
            <p className={step}>{t("cloud.agents.connect.chatgpt")}</p>
            <Snippet code={`${apiUrl}/v1/openapi.json`} label="OpenAPI" />
            <p className={step}>{t("cloud.agents.connect.chatgptAuth")}</p>
        </TabsContent>
        <TabsContent value="api" className="flex flex-col gap-2">
            <p className={step}>{t("cloud.agents.connect.api")}</p>
            <Snippet code={curl} label="curl" />
        </TabsContent>
    </Tabs>;
}

function KeyRow({ apiKey, onRevoked, onChanged }: { apiKey: ApiKey; onRevoked: () => void; onChanged: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "errors"]);
    const app = apiKey.kind === "app";
    const expired = apiKey.expiresAt !== undefined && Date.parse(apiKey.expiresAt) <= Date.now();
    const name = apiKey.name || t("cloud.consent.unnamedApp");
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const used = formatNumber(i18n.language, apiKey.creditsUsed);
    const usage = apiKey.creditLimit === null ? t("cloud.agents.usedNoCap", { used })
        : t("cloud.agents.usedOfCap", { used, cap: formatNumber(i18n.language, apiKey.creditLimit) });
    const revoke = async () => {
        setBusy(true);
        try {
            // An app also loses its grant at Supabase Auth, so it can't refresh its tokens. The API refuses the
            // tokens it already holds either way, so a failure here doesn't stop the disconnect.
            if (app && apiKey.clientId) {
                const { supabase } = await import("./auth");
                await supabase.auth.oauth.revokeGrant({ clientId: apiKey.clientId }).catch(() => undefined);
            }
            await cloudFetch(`/v1/api-keys/${encodeURIComponent(apiKey.id)}`, { method: "DELETE" });
            onRevoked();
        } catch (error) {
            toast.error(problemText(error, t("errors:INTERNAL")), workbenchMessageOptions.error);
        } finally {
            setBusy(false);
            setConfirming(false);
        }
    };
    const renew = async () => {
        setBusy(true);
        try {
            await cloudJson(`/v1/api-keys/${encodeURIComponent(apiKey.id)}`, z.object({ key: apiKeySchema }), {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ expiresInDays: RENEW_DAYS }),
            });
            onChanged();
        } catch (error) {
            toast.error(problemText(error, t("errors:INTERNAL")), workbenchMessageOptions.error);
        } finally {
            setBusy(false);
        }
    };
    const expiry = apiKey.expiresAt === undefined ? null
        : expired ? <span className="font-medium text-destructive">{t("cloud.agents.expiredOn", { date: formatDate(i18n.language, apiKey.expiresAt) })}</span>
            : t("cloud.agents.expiresOn", { date: formatDate(i18n.language, apiKey.expiresAt) });
    return <li className="flex items-center gap-3 py-2">
        {app ? <Plug className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : <KeyRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
        <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{name} {app ? null : <span className="font-mono text-xs font-normal text-muted-foreground">{apiKey.hint}…</span>}</p>
            <p className="text-xs text-muted-foreground">
                {usage} · {apiKey.lastUsedAt ? t("cloud.agents.lastUsed", { time: formatRelativeTime(i18n.language, apiKey.lastUsedAt) }) : t("cloud.agents.neverUsed")}
                {expiry ? <> · {expiry}</> : null}
            </p>
        </div>
        {!app && apiKey.expiresAt !== undefined && !confirming
            ? <Button type="button" size="sm" variant={expired ? "outline" : "ghost"} disabled={busy} aria-label={t("cloud.agents.renewNamed", { name, count: RENEW_DAYS })}
                onClick={() => void renew()}>{t("cloud.agents.renew", { count: RENEW_DAYS })}</Button>
            : null}
        {confirming
            ? <div className="flex gap-1">
                <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void revoke()}>{app ? t("cloud.agents.confirmDisconnect") : t("cloud.agents.confirmRevoke")}</Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>{t("cloud.agents.cancel")}</Button>
            </div>
            : <Button type="button" size="sm" variant="ghost" aria-label={app ? t("cloud.agents.disconnectNamed", { name }) : t("cloud.agents.revokeNamed", { name })}
                title={app ? t("cloud.agents.disconnect") : t("cloud.agents.revoke")} onClick={() => setConfirming(true)}>
                <Trash2 aria-hidden />
            </Button>}
    </li>;
}

function CreateKeyForm({ onCreated }: { onCreated: (key: ApiKey, secret: string) => void }) {
    const { t } = useTranslation(["workbench", "errors"]);
    const [name, setName] = useState("");
    const [cap, setCap] = useState("");
    const [expiry, setExpiry] = useState<string>(String(RENEW_DAYS));
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();
    const capValue = cap.trim() ? Number(cap) : null;
    const capInvalid = capValue !== null && !(Number.isInteger(capValue) && capValue > 0);
    const submit = async () => {
        if (!name.trim() || capInvalid || busy) return;
        setBusy(true);
        setProblem(undefined);
        try {
            const created = await cloudJson("/v1/api-keys", createdApiKeySchema, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: name.trim(), creditLimit: capValue, expiresInDays: expiry === "never" ? null : Number(expiry) }),
            });
            setName("");
            setCap("");
            onCreated(created.key, created.secret);
        } catch (error) {
            setProblem(problemText(error, t("errors:INTERNAL")));
        } finally {
            setBusy(false);
        }
    };
    return <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <div className="grid grid-cols-[1fr_7rem_8rem] gap-2">
            <div className="flex flex-col gap-1">
                <Label htmlFor="cloud-api-key-name">{t("cloud.agents.name")}</Label>
                <Input id="cloud-api-key-name" autoComplete="off" maxLength={64} value={name} placeholder={t("cloud.agents.namePlaceholder")} onChange={(event) => setName(event.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
                <Label htmlFor="cloud-api-key-cap">{t("cloud.agents.cap")}</Label>
                <Input id="cloud-api-key-cap" inputMode="numeric" autoComplete="off" value={cap} placeholder={t("cloud.agents.capPlaceholder")} aria-invalid={capInvalid}
                    aria-describedby="cloud-api-key-cap-hint" onChange={(event) => setCap(event.target.value.replace(/[^\d]/g, ""))} />
            </div>
            <div className="flex flex-col gap-1">
                <Label htmlFor="cloud-api-key-expiry">{t("cloud.agents.expiry")}</Label>
                <Select value={expiry} onValueChange={setExpiry}>
                    <SelectTrigger id="cloud-api-key-expiry" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                        {API_KEY_EXPIRY_DAYS.map((days) => <SelectItem key={days} value={String(days)}>{days === 365 ? t("cloud.agents.expiryYear") : t("cloud.agents.expiryDays", { count: days })}</SelectItem>)}
                        <SelectItem value="never">{t("cloud.agents.expiryNever")}</SelectItem>
                    </SelectContent>
                </Select>
            </div>
        </div>
        <p id="cloud-api-key-cap-hint" className="text-xs text-muted-foreground">{t("cloud.agents.capHint")}</p>
        <Button type="submit" disabled={busy || !name.trim() || capInvalid}>{busy ? t("cloud.agents.creating") : t("cloud.agents.create")}</Button>
        {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    </form>;
}

/** Whether this browser makes the videos agents join from clips (agent-renders/), or the server. */
function RenderHereSetting() {
    const { t } = useTranslation(["workbench"]);
    const on = useAgentRendersOn();
    const [supported, setSupported] = useState<boolean>();
    useEffect(() => {
        let live = true;
        void agentRenderResolution().then((resolution) => { if (live) setSupported(Boolean(resolution)); });
        return () => { live = false; };
    }, []);
    return <section className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-3">
            <Label htmlFor="cloud-agent-renders">{t("cloud.agents.render.title")}</Label>
            <Switch id="cloud-agent-renders" checked={on && supported !== false} disabled={!supported} aria-describedby="cloud-agent-renders-hint" onCheckedChange={setAgentRenders} />
        </div>
        <p id="cloud-agent-renders-hint" className="text-xs text-muted-foreground">
            {supported === false ? t("cloud.stories.render.unsupportedBrowser") : t("cloud.agents.render.hint")}
        </p>
    </section>;
}

function AgentsContent({ active }: { active: boolean }) {
    const { t } = useTranslation(["workbench", "common", "errors"]);
    const [keys, setKeys] = useState<ApiKey[]>();
    const [problem, setProblem] = useState<string>();
    const [created, setCreated] = useState<{ key: ApiKey; secret: string }>();
    const load = useCallback(() => {
        setProblem(undefined);
        return cloudJson("/v1/api-keys", apiKeyListSchema)
            .then((result) => setKeys(result.keys))
            .catch((error: unknown) => setProblem(problemText(error, t("errors:INTERNAL"))));
    }, [t]);
    const apps = keys?.filter((key) => key.kind === "app");
    const apiKeys = keys?.filter((key) => key.kind !== "app");
    useEffect(() => {
        if (active) void load();
        else setCreated(undefined); // the secret is shown once: closing the panel forgets it
    }, [active, load]);
    return <div className="flex flex-col gap-4">
        {created ? <div role="status" className="flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
            <p className="text-sm font-medium">{t("cloud.agents.createdTitle", { name: created.key.name })}</p>
            <p className="text-xs text-muted-foreground">{t("cloud.agents.createdHint")}</p>
            <Snippet code={created.secret} label={t("cloud.agents.secretLabel")} />
        </div> : null}

        <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">{t("cloud.agents.apps")}</h3>
            {problem ? null
                : !apps ? <p className="text-sm text-muted-foreground">{t("common:status.loading")}</p>
                    : apps.length ? <ul className="divide-y divide-border">{apps.map((app) => <KeyRow key={app.id} apiKey={app} onRevoked={() => void load()} onChanged={() => void load()} />)}</ul>
                        : <p className="text-sm text-muted-foreground">{t("cloud.agents.noApps")}</p>}
        </section>

        <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">{t("cloud.agents.keys")}</h3>
            {problem ? <div role="alert" className="flex items-center justify-between gap-2 text-sm text-destructive">
                <span>{problem}</span>
                <Button type="button" size="xs" variant="outline" onClick={() => void load()}>{t("common:actions.retry")}</Button>
            </div>
                : !apiKeys ? <p className="text-sm text-muted-foreground">{t("common:status.loading")}</p>
                    : apiKeys.length ? <ul className="divide-y divide-border">{apiKeys.map((key) => <KeyRow key={key.id} apiKey={key} onRevoked={() => {
                        if (created?.key.id === key.id) setCreated(undefined);
                        void load();
                    }} onChanged={() => void load()} />)}</ul>
                        : <p className="text-sm text-muted-foreground">{t("cloud.agents.noKeys")}</p>}
            <CreateKeyForm onCreated={(key, secret) => {
                setCreated({ key, secret });
                void load();
            }} />
        </section>

        <div className="border-t border-border pt-4"><RenderHereSetting /></div>

        <section className="flex flex-col gap-2 border-t border-border pt-4">
            <h3 className="text-sm font-medium">{t("cloud.agents.connect.title")}</h3>
            <p className="text-xs text-muted-foreground">{t("cloud.agents.connect.intro")}</p>
            <ConnectGuide secret={created?.secret} />
        </section>
    </div>;
}

/** Embedded Fantasmai Agents & API view for Settings -> External Agent and Canvas Agent Panel -> MCP. */
export function CloudExternalAgentPanel() {
    const { t } = useTranslation(["workbench"]);
    return <div className="flex max-w-2xl flex-col gap-4">
        <p className="text-sm text-muted-foreground">{t("cloud.agents.intro")}</p>
        <AgentsContent active />
    </div>;
}

export function AgentsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
    const { t } = useTranslation(["workbench"]);
    return <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="workbench-dialog max-h-[90vh] overflow-y-auto sm:max-w-xl">
            <DialogHeader>
                <DialogTitle>{t("cloud.agents.title")}</DialogTitle>
                <DialogDescription>{t("cloud.agents.intro")}</DialogDescription>
            </DialogHeader>
            <AgentsContent active={open} />
        </DialogContent>
    </Dialog>;
}
