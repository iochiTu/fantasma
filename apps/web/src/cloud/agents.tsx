import { API_KEY_EXPIRY_DAYS, ASSISTANTS_PARAM, MCP_PATH, apiKeyListSchema, apiKeySchema, createdApiKeySchema, type ApiKey } from "@fantasmai/contracts";
import { formatDate, formatNumber, formatRelativeTime } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { ArrowRight, Bot, Check, Copy, KeyRound, Laptop, Plug, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { z } from "zod";
import { t as translateWorkbench } from "@workbench/lib/i18n";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { agentRenderResolution, setAgentRenders, useAgentRendersOn } from "./agent-renders/state";
import { setAppLink, useAppLinkOn } from "./app-link/state";
import { AgentSetup, CopyButton, Snippet } from "./agent-setup";
import { cloudFetch, cloudJson } from "./api";
import { copyText } from "./clipboard";
import { cloudConfig } from "./config";

/**
 * Account menu → Agents & API: how to connect each assistant (agent-setup.tsx), sentences to ask it, personal API keys that
 * let an agent (Claude, ChatGPT, Cursor, a script) make images and videos with this account through MCP or the REST API, and
 * apps connected through OAuth (a claude.ai or ChatGPT connector, approved on the consent screen).
 */

const problemText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/** How long Renew keeps an expiring or expired key working. */
const RENEW_DAYS = 90;

/** Sentences to ask an assistant. The first four need only the online tools; the others use files on the user's computer. */
const ONLINE_EXAMPLES = ["drama", "season", "storytime", "promo", "recipe"] as const;
const COMPUTER_EXAMPLES = ["clips", "remake", "footage"] as const;
type AgentExample = (typeof ONLINE_EXAMPLES)[number] | (typeof COMPUTER_EXAMPLES)[number];

function agentEndpoints() {
    const { apiUrl } = cloudConfig();
    return { mcpUrl: `${apiUrl}${MCP_PATH}`, siteUrl: window.location.origin };
}

/** The sentence with where Fantasmai is, for people who haven't connected their assistant yet. */
async function copyLinkedPrompt(example: AgentExample): Promise<boolean> {
    const copied = await copyText(`${translateWorkbench(`workbench:cloud.agents.promptPresets.${example}.prompt`)}\n\n${translateWorkbench("workbench:cloud.agents.promptLink", agentEndpoints())}`);
    if (copied) toast.success(translateWorkbench("workbench:cloud.agents.promptCopied"), workbenchMessageOptions.success);
    return copied;
}

let agentsDialogOpen = false;
const agentsDialogListeners = new Set<() => void>();
function setAgentsDialogOpen(next: boolean) {
    agentsDialogOpen = next;
    agentsDialogListeners.forEach((listener) => listener());
}
export function openAgentsDialog() {
    setAgentsDialogOpen(true);
}

/** An assistant's link to the switch it needs: `/?assistants=link` opens Agents & API there. */
export function openAgentsFromUrl() {
    const url = new URL(location.href);
    if (!url.searchParams.has(ASSISTANTS_PARAM)) return;
    url.searchParams.delete(ASSISTANTS_PARAM);
    history.replaceState(history.state, "", url);
    showLinkSetting = true;
    openAgentsDialog();
}
let showLinkSetting = false;

function ExampleGallery() {
    const { t } = useTranslation(["workbench"]);
    const [example, setExample] = useState<AgentExample>("drama");
    const prompt = t(`cloud.agents.promptPresets.${example}.prompt`);
    return <section className="flex flex-col gap-2.5 rounded-xl border border-primary/25 bg-primary/5 p-3.5">
        <div className="flex items-start gap-2">
            <Bot className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold">{t("cloud.agents.promptCardTitle")}</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">{t("cloud.agents.promptCardHint")}</p>
            </div>
        </div>
        <div role="group" aria-label={t("cloud.agents.promptCardTitle")} className="flex flex-wrap gap-1.5">
            {[...ONLINE_EXAMPLES, ...COMPUTER_EXAMPLES].map((id) => {
                const active = example === id;
                return <button key={id} type="button" aria-pressed={active} onClick={() => setExample(id)}
                    className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-accent"}`}>
                    {t(`cloud.agents.promptPresets.${id}.label`)}
                </button>;
            })}
        </div>
        <p className="rounded-lg border border-border bg-background px-3 py-2 text-sm leading-relaxed select-all" aria-live="polite">{prompt}</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex min-w-0 flex-1 items-start gap-1.5 text-xs text-muted-foreground">
                {COMPUTER_EXAMPLES.some((id) => id === example) ? <><Laptop className="mt-px size-3.5 shrink-0" aria-hidden />{t("cloud.agents.needsComputer")}</> : null}
            </p>
            <CopyButton variant="default" value={prompt} label={t("cloud.agents.copyPromptAction")} />
        </div>
    </section>;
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

function CreateKeyForm({ defaultName = "", onCreated }: { defaultName?: string; onCreated: (key: ApiKey, secret: string) => void }) {
    const { t } = useTranslation(["workbench", "errors"]);
    const id = useId();
    const [name, setName] = useState(defaultName);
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
            setName(defaultName);
            setCap("");
            onCreated(created.key, created.secret);
        } catch (error) {
            setProblem(problemText(error, t("errors:INTERNAL")));
        } finally {
            setBusy(false);
        }
    };
    return <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_7rem_8rem] [&>:first-child]:max-sm:col-span-2">
            <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-name`}>{t("cloud.agents.name")}</Label>
                <Input id={`${id}-name`} autoComplete="off" maxLength={64} value={name} placeholder={t("cloud.agents.namePlaceholder")} onChange={(event) => setName(event.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-cap`}>{t("cloud.agents.cap")}</Label>
                <Input id={`${id}-cap`} inputMode="numeric" autoComplete="off" value={cap} placeholder={t("cloud.agents.capPlaceholder")} aria-invalid={capInvalid}
                    aria-describedby={`${id}-cap-hint`} onChange={(event) => setCap(event.target.value.replace(/[^\d]/g, ""))} />
            </div>
            <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-expiry`}>{t("cloud.agents.expiry")}</Label>
                <Select value={expiry} onValueChange={setExpiry}>
                    <SelectTrigger id={`${id}-expiry`} className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                        {API_KEY_EXPIRY_DAYS.map((days) => <SelectItem key={days} value={String(days)}>{days === 365 ? t("cloud.agents.expiryYear") : t("cloud.agents.expiryDays", { count: days })}</SelectItem>)}
                        <SelectItem value="never">{t("cloud.agents.expiryNever")}</SelectItem>
                    </SelectContent>
                </Select>
            </div>
        </div>
        <p id={`${id}-cap-hint`} className="text-xs text-muted-foreground">{t("cloud.agents.capHint")}</p>
        <Button type="submit" disabled={busy || !name.trim() || capInvalid}>{busy ? t("cloud.agents.creating") : t("cloud.agents.create")}</Button>
        {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    </form>;
}

/** Whether assistants may work on the canvases in this browser (app-link/). */
function AppLinkSetting() {
    const { t } = useTranslation(["workbench"]);
    const on = useAppLinkOn(), supported = Boolean(navigator.locks);
    const shown = useCallback((section: HTMLElement | null) => {
        if (!section || !showLinkSetting) return;
        showLinkSetting = false;
        // After the dialog has put the focus on its first button.
        setTimeout(() => { section.scrollIntoView({ block: "center" }); section.querySelector<HTMLElement>("[role=switch]")?.focus(); }, 150);
    }, []);
    return <section ref={shown} className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-3">
            <Label htmlFor="cloud-app-link">{t("cloud.assistants.setting.title")}</Label>
            <Switch id="cloud-app-link" checked={on && supported} disabled={!supported} aria-describedby="cloud-app-link-hint" onCheckedChange={setAppLink} />
        </div>
        <p id="cloud-app-link-hint" className="text-xs text-muted-foreground">{t("cloud.assistants.setting.hint")}</p>
    </section>;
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
    const [created, setCreated] = useState<{ key: ApiKey; secret: string; inSetup: boolean }>();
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
    const createdKey = created ? <div role="status" className="flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
        <p className="text-sm font-medium">{t("cloud.agents.createdTitle", { name: created.key.name })}</p>
        <p className="text-xs text-muted-foreground">{t("cloud.agents.createdHint")}</p>
        <Snippet code={created.secret} label={t("cloud.agents.secretLabel")} />
    </div> : null;
    const keep = (inSetup: boolean) => (key: ApiKey, secret: string) => {
        setCreated({ key, secret, inSetup });
        void load();
    };
    return <div className="flex min-w-0 flex-col gap-5">
        <AgentSetup secret={created?.secret} keyForm={(name) => createdKey ?? <CreateKeyForm key={name} defaultName={name} onCreated={keep(true)} />} />

        <ExampleGallery />

        <section className="flex flex-col gap-2 border-t border-border pt-4">
            <h3 className="text-sm font-medium">{t("cloud.agents.apps")}</h3>
            {problem ? null
                : !apps ? <p className="text-sm text-muted-foreground">{t("common:status.loading")}</p>
                    : apps.length ? <ul className="divide-y divide-border">{apps.map((app) => <KeyRow key={app.id} apiKey={app} onRevoked={() => void load()} onChanged={() => void load()} />)}</ul>
                        : <p className="text-sm text-muted-foreground">{t("cloud.agents.noApps")}</p>}
        </section>

        <section className="flex flex-col gap-2 border-t border-border pt-4">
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
            {created && !created.inSetup ? createdKey : null}
            <CreateKeyForm onCreated={keep(false)} />
        </section>

        <div className="flex flex-col gap-4 border-t border-border pt-4"><AppLinkSetting /><RenderHereSetting /></div>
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

export function GlobalAgentsDialog() {
    const open = useSyncExternalStore(
        (listener) => {
            agentsDialogListeners.add(listener);
            return () => agentsDialogListeners.delete(listener);
        },
        () => agentsDialogOpen,
    );
    return <AgentsDialog open={open} onOpenChange={setAgentsDialogOpen} />;
}

const AGENT_CLIENT_TAGS = ["Codex", "Claude", "ChatGPT", "Gemini", "Grok", "Muse", "Cursor"] as const;

/** Eye-catching top hero centerpiece showcasing MCP & AI agent social video automation. */
export function AgentSpotlightCard() {
    const { t } = useTranslation(["workbench"]);
    const [preset, setPreset] = useState<AgentExample>("drama");
    const [copied, setCopied] = useState(false);
    const { mcpUrl } = agentEndpoints();
    const promptText = t(`cloud.agents.promptPresets.${preset}.prompt`);

    useEffect(() => {
        if (!copied) return;
        const timer = setTimeout(() => setCopied(false), 2000);
        return () => clearTimeout(timer);
    }, [copied]);

    return (
        <section
            aria-label={t("cloud.agents.spotlight.title")}
            className="relative overflow-hidden rounded-2xl border border-amber-500/40 bg-[#0d1018] p-4 text-white shadow-xl sm:p-6"
        >
            <div
                aria-hidden
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(249,115,22,0.28),transparent_60%),radial-gradient(ellipse_at_bottom_left,rgba(244,63,94,0.16),transparent_55%)]"
            />
            <div className="relative flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/45 bg-amber-500/20 px-3 py-1 text-[11px] font-bold tracking-wider text-amber-200 uppercase">
                        <span className="size-2 rounded-full bg-emerald-400 animate-pulse" aria-hidden />
                        {t("cloud.agents.spotlight.badge")}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                        {AGENT_CLIENT_TAGS.map((client) => (
                            <span
                                key={client}
                                className="rounded-md border border-white/15 bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white/90"
                            >
                                {client}
                            </span>
                        ))}
                    </div>
                </div>

                <div className="flex flex-col gap-1.5">
                    <h2 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                        {t("cloud.agents.spotlight.title")}
                    </h2>
                    <p className="max-w-3xl text-xs leading-relaxed text-white/75 sm:text-sm">
                        {t("cloud.agents.spotlight.subtitle")}
                    </p>
                </div>

                <div className="flex flex-col gap-2.5 rounded-xl border border-white/15 bg-white/5 p-3 backdrop-blur-sm">
                    <div role="group" aria-label={t("cloud.agents.promptCardTitle")} className="flex flex-wrap gap-1.5">
                        {ONLINE_EXAMPLES.map((id) => {
                            const active = preset === id;
                            return (
                                <button
                                    key={id}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => setPreset(id)}
                                    className={`cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-all ${active
                                        ? "bg-linear-to-r from-amber-500 to-rose-500 text-white shadow-sm"
                                        : "border border-white/15 bg-white/5 text-white/80 hover:bg-white/10 hover:text-white"}`}
                                >
                                    {t(`cloud.agents.promptPresets.${id}.label`)}
                                </button>
                            );
                        })}
                    </div>
                    <p className="line-clamp-3 text-sm leading-relaxed text-white/85 select-all">
                        {promptText}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="truncate font-mono text-[11px] text-amber-200/90 select-all">
                            {mcpUrl}
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                type="button"
                                size="sm"
                                onClick={() => void copyLinkedPrompt(preset).then((ok) => { if (ok) setCopied(true); })}
                                className="border-0 bg-linear-to-r from-amber-500 via-orange-500 to-rose-500 font-semibold text-white shadow-md hover:brightness-110"
                            >
                                {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                                {t(copied ? "cloud.agents.copied" : "cloud.agents.copyPromptAction")}
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => openAgentsDialog()}
                                className="border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white"
                            >
                                <Bot className="size-3.5" aria-hidden />
                                {t("cloud.agents.connectAction")}
                                <ArrowRight className="size-3.5" aria-hidden />
                            </Button>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
}

/** Persistent high-visibility MCP & AI Agents spotlight tile pinned at the top of the left sidebar. */
export function SidebarAgentSpotlight({ collapsed, folded }: { collapsed: boolean; folded: boolean }) {
    const { t } = useTranslation(["workbench"]);
    if (folded) {
        return (
            <div className="flex justify-center px-2 pt-2">
                <button
                    type="button"
                    onClick={() => openAgentsDialog()}
                    aria-label={t("cloud.agents.pillTooltip")}
                    title={t("cloud.agents.pillTooltip")}
                    className="relative flex size-9 cursor-pointer items-center justify-center rounded-xl bg-linear-to-br from-amber-500 via-orange-500 to-rose-500 text-white shadow-sm transition hover:brightness-110"
                >
                    <Bot className="size-4" aria-hidden />
                    <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-card bg-emerald-400" aria-hidden />
                </button>
            </div>
        );
    }
    return (
        <div className={`px-3 pt-2 transition-opacity ${collapsed ? "pointer-events-none opacity-0" : "opacity-100"}`}>
            <button
                type="button"
                onClick={() => openAgentsDialog()}
                className="group relative flex w-full cursor-pointer items-center gap-2.5 overflow-hidden rounded-xl border border-amber-500/40 bg-[#10131d] p-2.5 text-left text-white shadow-sm transition hover:border-amber-400/70"
            >
                <span className="relative grid size-8 shrink-0 place-items-center rounded-lg bg-linear-to-br from-amber-500 via-orange-500 to-rose-500 text-white">
                    <Bot className="size-4" aria-hidden />
                    <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-emerald-400" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold tracking-tight text-white">
                        {t("cloud.agents.spotlight.sidebarTitle")}
                    </span>
                    <span className="block truncate text-[10px] text-amber-200/85">
                        {t("cloud.agents.spotlight.sidebarSubtitle")}
                    </span>
                </span>
                <ArrowRight className="size-3.5 shrink-0 text-amber-300 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </button>
        </div>
    );
}
