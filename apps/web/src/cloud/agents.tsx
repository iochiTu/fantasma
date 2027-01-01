import { API_KEY_EXPIRY_DAYS, ASSISTANTS_PARAM, ASSISTANTS_PATH, THIS_BROWSER_HASH, apiKeySchema, createdApiKeySchema, type ApiKey } from "@fantasmai/contracts";
import { formatDate, formatNumber, formatRelativeTime } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { KeyRound, Plug, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { z } from "zod";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { agentRenderResolution, setAgentRenders, useAgentRendersOn } from "./agent-renders/state";
import { setAppLink, useAppLinkOn } from "./app-link/state";
import { Snippet } from "./agent-setup";
import { cloudFetch, cloudJson } from "./api";
import { CopyAndOpen } from "./assistants/ask";

/**
 * What the page for assistants (assistants/page.tsx) is made of besides its own: sentences to ask, personal API keys that let an agent or a
 * script make images and videos with this account through MCP or the REST API, and the two switches for this browser.
 */

const problemText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/** How long Renew keeps an expiring or expired key working. */
const RENEW_DAYS = 90;

/** Sentences to ask an assistant. The first four need only the online tools; the others use files on the user's computer. */
const ONLINE_EXAMPLES = ["drama", "season", "storytime", "promo", "recipe"] as const;
const COMPUTER_EXAMPLES = ["clips", "remake", "footage"] as const;
type AgentExample = (typeof ONLINE_EXAMPLES)[number] | (typeof COMPUTER_EXAMPLES)[number];

const goTo = (to: string, replace = false) => void import("../router").then(({ router }) => router.navigate(to, { replace }));

/** Opens the page for assistants, from anywhere. */
export function openAgentsDialog() {
    // From Settings, which lies over the page.
    useConfigStore.getState().setConfigDialogOpen(false);
    goTo(ASSISTANTS_PATH);
}

/** The address assistants gave before the page was there: `/?assistants=link` opens the switches for this browser. */
export function openAgentsFromUrl() {
    if (new URL(location.href).searchParams.has(ASSISTANTS_PARAM)) goTo(`${ASSISTANTS_PATH}${THIS_BROWSER_HASH}`, true);
}

/** Ends an assistant's access. The server stops the videos it is making. */
export async function disconnectAssistant({ id, kind, clientId }: ApiKey) {
    // An app also loses its grant at Supabase Auth, so it can't refresh its tokens. The API refuses the
    // tokens it already holds either way, so a failure here doesn't stop the disconnect.
    if (kind === "app" && clientId) {
        const { supabase } = await import("./auth");
        await supabase.auth.oauth.revokeGrant({ clientId }).catch(() => undefined);
    }
    await cloudFetch(`/v1/api-keys/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Sentences to ask an assistant, to copy and change. */
export function ExampleGallery({ assistant }: { assistant: string }) {
    const { t } = useTranslation(["workbench"]);
    const [example, setExample] = useState<AgentExample>("drama");
    const prompt = t(`cloud.agents.promptPresets.${example}.prompt`);
    return <section className="fm-panel">
        <h3 className="font-bold">{t("cloud.connect.ideas")}</h3>
        <div role="group" aria-label={t("cloud.connect.ideas")} className="fm-row" style={{ gap: 8 }}>
            {[...ONLINE_EXAMPLES, ...COMPUTER_EXAMPLES].map((id) => <button key={id} type="button" className="fm-chip" aria-pressed={example === id} onClick={() => setExample(id)}>{t(`cloud.agents.promptPresets.${id}.label`)}</button>)}
        </div>
        <blockquote className="fm-said" aria-live="polite">{prompt}</blockquote>
        {COMPUTER_EXAMPLES.some((id) => id === example) ? <p className="fm-quiet fm-small">{t("cloud.agents.needsComputer")}</p> : null}
        <div className="fm-row"><CopyAndOpen name={assistant} text={prompt} main /></div>
    </section>;
}

export function KeyRow({ apiKey, onRevoked, onChanged }: { apiKey: ApiKey; onRevoked: () => void; onChanged: () => void }) {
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
            await disconnectAssistant(apiKey);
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

export function CreateKeyForm({ defaultName = "", onCreated }: { defaultName?: string; onCreated: (key: ApiKey, secret: string) => void }) {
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

/** A key that was just made, shown once. */
export function CreatedKey({ name, secret }: { name: string; secret: string }) {
    const { t } = useTranslation(["workbench"]);
    return <div role="status" className="flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
        <p className="text-sm font-medium">{t("cloud.agents.createdTitle", { name })}</p>
        <p className="text-xs">{t("cloud.agents.createdHint")}</p>
        <Snippet code={secret} label={t("cloud.agents.secretLabel")} />
    </div>;
}

/** Whether assistants may work on the projects in this browser (app-link/). */
export function AppLinkSetting() {
    const { t } = useTranslation(["workbench"]);
    const on = useAppLinkOn(), supported = Boolean(navigator.locks);
    return <section className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-3">
            <Label htmlFor="cloud-app-link" className="text-base font-semibold">{t("cloud.assistants.setting.title")}</Label>
            <Switch id="cloud-app-link" checked={on && supported} disabled={!supported} aria-describedby="cloud-app-link-hint" onCheckedChange={setAppLink} />
        </div>
        <p id="cloud-app-link-hint" className="fm-quiet fm-small">{t("cloud.assistants.setting.hint")}</p>
    </section>;
}

/** Whether this browser makes the videos agents join from clips (agent-renders/), or the server. */
export function RenderHereSetting() {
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
            <Label htmlFor="cloud-agent-renders" className="text-base font-semibold">{t("cloud.agents.render.title")}</Label>
            <Switch id="cloud-agent-renders" checked={on && supported !== false} disabled={!supported} aria-describedby="cloud-agent-renders-hint" onCheckedChange={setAgentRenders} />
        </div>
        <p id="cloud-agent-renders-hint" className="fm-quiet fm-small">
            {supported === false ? t("cloud.stories.render.unsupportedBrowser") : t("cloud.agents.render.hint")}
        </p>
    </section>;
}

/** Settings → External agent and the canvas's assistant panel: where assistants are now. */
export function CloudExternalAgentPanel() {
    const { t } = useTranslation(["workbench"]);
    return <div className="flex max-w-2xl flex-col items-start gap-4">
        <p className="text-sm text-muted-foreground">{t("cloud.connect.panel")}</p>
        <Button type="button" onClick={() => openAgentsDialog()}>{t("cloud.connect.open")}</Button>
    </div>;
}
