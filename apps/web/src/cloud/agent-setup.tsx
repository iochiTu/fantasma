import { ASSISTANT_PAGES } from "@fantasmai/contracts";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Check, Copy, Download, ExternalLink, KeyRound, Laptop, MessageCircleQuestion, ShieldAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { DESKTOP_FILE, GEMINI_SKILL_FILE, LOCAL_AGENT_FILE, PLUGIN_FILE, agentCommands, pluginBringsLocal } from "./agent-setup-commands";
import { copyText } from "./clipboard";
import { cloudConfig } from "./config";

/**
 * "Which assistant do you use?": one path for each, in as few steps as it takes, ending with a question that costs nothing.
 * Claude starts with the online connector, which installs nothing. The file for Claude Desktop is under Advanced, because Claude Desktop
 * warns before installing it (full access, developer not verified) and nothing in the file can change that.
 * The names of menus and buttons in other companies' apps are given as those apps show them in English.
 */

const ASSISTANTS = ["claude", "chatgpt", "gemini", "grok", "muse", "codex", "claude-code", "antigravity", "cursor", "other"] as const;
type Assistant = (typeof ASSISTANTS)[number];
const NAMES: Partial<Record<Assistant, string>> = { claude: "Claude", chatgpt: "ChatGPT", gemini: "Gemini", grok: "Grok", muse: "Muse", codex: "Codex", "claude-code": "Claude Code", antigravity: "Antigravity", cursor: "Cursor" };
/** What it can work with: videos on this computer, new media online, or both. */
const REACHES = { claude: "online", chatgpt: "online", gemini: "online", grok: "online", muse: "online", codex: "both", "claude-code": "both", antigravity: "both", cursor: "both", other: "both" } as const satisfies Record<Assistant, string>;

export function CopyButton({ value, label, variant = "outline" }: { value: string; label: string; variant?: "outline" | "default" }) {
    const { t } = useTranslation(["workbench"]);
    const [copied, setCopied] = useState(false);
    useEffect(() => {
        if (!copied) return;
        const timer = setTimeout(() => setCopied(false), 2000);
        return () => clearTimeout(timer);
    }, [copied]);
    return <Button type="button" size="sm" variant={variant} onClick={() => {
        void copyText(value).then((ok) => { if (ok) setCopied(true); });
    }}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        <span aria-live="polite">{copied ? t("cloud.agents.copied") : label}</span>
    </Button>;
}

/** `words`: a message to send, which breaks between words; addresses and commands may break anywhere. */
export function Snippet({ code, label, words = false }: { code: string; label: string; words?: boolean }) {
    const { t } = useTranslation(["workbench"]);
    return <div className="flex flex-col gap-1.5">
        <pre className={`max-h-48 overflow-auto rounded-md bg-muted px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap select-all ${words ? "break-words" : "font-mono break-all"}`} aria-label={label}>{code}</pre>
        <div className="flex justify-end"><CopyButton value={code} label={t("cloud.agents.copy")} /></div>
    </div>;
}

function Step({ children }: { children: ReactNode }) {
    return <li className="relative flex flex-col gap-2 pl-8 [counter-increment:step] before:absolute before:top-0 before:left-0 before:grid before:size-5.5 before:place-items-center before:rounded-full before:bg-primary/10 before:text-xs before:font-semibold before:text-primary before:content-[counter(step)]">
        {children}
    </li>;
}

const Text = ({ children }: { children: ReactNode }) => <p className="pt-0.5 text-sm leading-relaxed">{children}</p>;
const Hint = ({ children }: { children: ReactNode }) => <p className="text-xs leading-relaxed text-muted-foreground">{children}</p>;

function DownloadButton({ file, label, main = false }: { file: string; label: string; main?: boolean }) {
    return <Button asChild size="sm" variant={main ? "default" : "outline"} className="self-start">
        <a href={`${import.meta.env.BASE_URL}${file}`} download={file}><Download aria-hidden />{label}</a>
    </Button>;
}

function OpenButton({ href, label }: { href: string; label: string }) {
    return <Button asChild size="sm" variant="outline" className="self-start">
        <a href={href} target="_blank" rel="noreferrer"><ExternalLink aria-hidden />{label}</a>
    </Button>;
}

function More({ title, children }: { title: string; children: ReactNode }) {
    return <details className="rounded-md border border-border px-3 py-2">
        <summary className="cursor-pointer text-sm font-medium">{title}</summary>
        <div className="flex flex-col gap-2 pt-2">{children}</div>
    </details>;
}

/**
 * `keyForm` draws the form that creates a key named after the assistant, and what was created; `secret` is that key, filled in
 * wherever it belongs until the panel closes.
 */
export function AgentSetup({ secret, keyForm }: { secret?: string; keyForm: (name: string) => ReactNode }) {
    const { t } = useTranslation(["workbench"]);
    const [assistant, setAssistant] = useState<Assistant>("claude");
    const [creating, setCreating] = useState(false);
    const place = { apiUrl: cloudConfig().apiUrl, webUrl: import.meta.env.VITE_WEB_URL as string | undefined, pluginRepo: import.meta.env.VITE_AGENT_PLUGIN_REPO as string | undefined, secret };
    const commands = agentCommands(place);
    const name = (id: Assistant) => NAMES[id] ?? t("cloud.agents.connect.other");

    const keyFor = (app: string) => <>
        {creating || secret ? keyForm(app)
            : <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setCreating(true)}><KeyRound aria-hidden />{t("cloud.agents.connect.createKey")}</Button>}
    </>;
    const key = keyFor(name(assistant));
    const thisComputer = (code: string, label: string, after?: ReactNode) => <More title={t("cloud.agents.connect.local.title")}>
        <Hint>{t("cloud.agents.connect.local.intro")}</Hint>
        <Hint>{t("cloud.agents.connect.local.download")}</Hint>
        <DownloadButton file={LOCAL_AGENT_FILE} label={t("cloud.agents.connect.local.downloadAction")} />
        <Hint>{after ?? t("cloud.agents.connect.local.run")}</Hint>
        <Snippet code={code} label={label} />
    </More>;

    const steps: Record<Assistant, ReactNode> = {
        claude: <>
            <Step>
                <Text>{t("cloud.agents.connect.claude.add")}</Text>
                <Snippet code={commands.mcpUrl} label="MCP" />
                <OpenButton href={ASSISTANT_PAGES.claude} label={t("cloud.agents.connect.claude.open")} />
            </Step>
            <Step><Text>{t("cloud.agents.connect.claude.signIn")}</Text><Hint>{t("cloud.agents.connect.claude.everywhere")}</Hint></Step>
            <Step>
                <Text>{t("cloud.agents.connect.claude.skills")}</Text>
                <div className="flex flex-wrap gap-2">
                    <DownloadButton file={PLUGIN_FILE} label={t("cloud.agents.connect.claude.skillsAction")} />
                    <OpenButton href="https://claude.ai/customize/plugins" label={t("cloud.agents.connect.claude.openPlugins")} />
                </div>
            </Step>
        </>,
        chatgpt: <>
            <Step>
                <Text>{t("cloud.agents.connect.chatgpt.add")}</Text>
                <Snippet code={commands.mcpUrl} label="MCP" />
                <OpenButton href={ASSISTANT_PAGES.chatgpt} label={t("cloud.agents.connect.chatgpt.open")} />
                <Hint>{t("cloud.agents.connect.chatgpt.missing")}</Hint>
            </Step>
            <Step><Text>{t("cloud.agents.connect.chatgpt.create")}</Text></Step>
            <Step><Text>{t("cloud.agents.connect.chatgpt.chat")}</Text></Step>
        </>,
        gemini: <>
            <Step>
                <Text>{t("cloud.agents.connect.gemini.add")}</Text>
                <Snippet code={commands.mcpUrl} label="MCP" />
                <OpenButton href={ASSISTANT_PAGES.gemini} label={t("cloud.agents.connect.gemini.open")} />
                <Hint>{t("cloud.agents.connect.gemini.missing")}</Hint>
            </Step>
            <Step><Text>{t("cloud.agents.connect.gemini.signIn")}</Text></Step>
            <Step><Text>{t("cloud.agents.connect.gemini.chat")}</Text><Hint>{t("cloud.agents.connect.gemini.everywhere")}</Hint></Step>
            <Step>
                <Text>{t("cloud.agents.connect.gemini.skills")}</Text>
                <DownloadButton file={GEMINI_SKILL_FILE} label={t("cloud.agents.connect.gemini.skillsAction")} />
            </Step>
        </>,
        grok: <>
            <Step>
                <Text>{t("cloud.agents.connect.grok.add")}</Text>
                <Snippet code={commands.mcpUrl} label="MCP" />
                <OpenButton href={ASSISTANT_PAGES.grok} label={t("cloud.agents.connect.grok.open")} />
                <Hint>{t("cloud.agents.connect.grok.missing")}</Hint>
            </Step>
            <Step><Text>{t("cloud.agents.connect.grok.signIn")}</Text></Step>
        </>,
        muse: <>
            <Step>
                <Text>{t("cloud.agents.connect.muse.ask")}</Text>
                <Snippet code={t("cloud.agents.connect.muse.message", { mcpUrl: commands.mcpUrl })} label="Muse" words />
                <OpenButton href={ASSISTANT_PAGES.muse} label={t("cloud.agents.connect.muse.open")} />
                <Hint>{t("cloud.agents.connect.muse.missing")}</Hint>
            </Step>
            <Step><Text>{t("cloud.agents.connect.muse.signIn")}</Text></Step>
            <Step><Text>{t("cloud.agents.connect.muse.key")}</Text>{key}</Step>
        </>,
        codex: <Step>
            <Text>{t("cloud.agents.connect.codex.run")}</Text>
            <Snippet code={commands.codex} label="Codex" />
            {pluginBringsLocal("codex", place) ? <Hint>{t("cloud.agents.connect.needsNode")}</Hint> : thisComputer(commands.codexLocal, "Codex")}
        </Step>,
        "claude-code": <>
            <Step>
                <Text>{t("cloud.agents.connect.claudeCode.run")}</Text>
                <Snippet code={commands.claudeCode} label="Claude Code" />
                {pluginBringsLocal("claude-code", place) ? <Hint>{t("cloud.agents.connect.claudeCode.version")} {t("cloud.agents.connect.needsNode")}</Hint> : thisComputer(commands.claudeCodeLocal, "Claude Code")}
            </Step>
            <Step><Text>{t("cloud.agents.connect.claudeCode.signIn")}</Text></Step>
        </>,
        antigravity: <>
            <Step>
                <Text>{t("cloud.agents.connect.antigravity.download")}</Text>
                <DownloadButton main file={PLUGIN_FILE} label={t("cloud.agents.connect.antigravity.downloadAction")} />
            </Step>
            <Step>
                <Text>{t("cloud.agents.connect.antigravity.install")}</Text>
                <Snippet code={commands.antigravity} label="Antigravity" />
                <Hint>{t("cloud.agents.connect.antigravity.folder")}</Hint>
                <Hint>{t("cloud.agents.connect.needsNode")}</Hint>
            </Step>
            <Step><Text>{t("cloud.agents.connect.antigravity.signIn")}</Text></Step>
        </>,
        cursor: <>
            <Step><Text>{t("cloud.agents.connect.cursor.key")}</Text>{key}</Step>
            <Step>
                <Text>{t("cloud.agents.connect.cursor.add")}</Text>
                <Snippet code={commands.cursor} label="Cursor" />
                {thisComputer(commands.localSettings, "Cursor", t("cloud.agents.connect.local.settings"))}
            </Step>
        </>,
        other: <>
            <Step><Text>{t("cloud.agents.connect.any.address")}</Text><Snippet code={commands.mcpUrl} label="MCP" /></Step>
            <Step><Text>{t("cloud.agents.connect.any.key")}</Text>{key}</Step>
            <Step>
                <Text>{t("cloud.agents.connect.any.more")}</Text>
                {thisComputer(commands.localSettingsWithKey, "MCP", t("cloud.agents.connect.local.settings"))}
                <More title={t("cloud.agents.connect.any.customGpt")}>
                    <Hint>{t("cloud.agents.connect.any.customGptImport")}</Hint>
                    <Snippet code={commands.openApi} label="OpenAPI" />
                    <Hint>{t("cloud.agents.connect.any.customGptAuth")}</Hint>
                </More>
                <More title={t("cloud.agents.connect.any.api")}>
                    <Hint>{t("cloud.agents.connect.any.apiHint")}</Hint>
                    <Snippet code={commands.curl} label="curl" />
                </More>
            </Step>
        </>,
    };

    return <section className="flex flex-col gap-3">
        <h3 id="cloud-agent-setup" className="text-sm font-semibold">{t("cloud.agents.connect.title")}</h3>
        <div role="group" aria-labelledby="cloud-agent-setup" className="flex flex-wrap gap-1.5">
            {ASSISTANTS.map((id) => <button key={id} type="button" aria-pressed={assistant === id} onClick={() => { setAssistant(id); setCreating(false); }}
                className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${assistant === id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-accent"}`}>
                {name(id)}
            </button>)}
        </div>
        <p className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-xs leading-relaxed" aria-live="polite">
            <Laptop className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />{t(`cloud.agents.connect.reaches.${REACHES[assistant]}`)}
        </p>
        <ol className="flex flex-col gap-4 [counter-reset:step]">
            {steps[assistant]}
            <Step>
                <Text>{t("cloud.agents.connect.try")}</Text>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/25 bg-primary/5 px-3 py-2">
                    <span className="flex items-center gap-2 text-sm font-medium"><MessageCircleQuestion className="size-4 shrink-0 text-primary" aria-hidden />{t("cloud.agents.connect.tryPrompt")}</span>
                    <CopyButton variant="default" value={t("cloud.agents.connect.tryPrompt")} label={t("cloud.agents.connect.tryAction")} />
                </div>
            </Step>
        </ol>
        {assistant === "antigravity" ? <More title="Gemini CLI">
            <Hint>{t("cloud.agents.connect.antigravity.geminiCli")}</Hint>
            <Snippet code={commands.geminiCli} label="Gemini CLI" />
        </More> : null}
        {assistant === "grok" ? <More title={t("cloud.agents.connect.terminal", { name: "Grok Build" })}>
            <Hint>{t("cloud.agents.connect.grok.build")}</Hint>
            <Snippet code={commands.grokBuild} label="Grok Build" />
            {thisComputer(commands.grokBuildLocal, "Grok Build")}
        </More> : null}
        {assistant === "muse" ? <More title={t("cloud.agents.connect.terminal", { name: "Muse Code" })}>
            <Hint>{t("cloud.agents.connect.local.intro")}</Hint>
            <Hint>{t("cloud.agents.connect.local.download")}</Hint>
            <DownloadButton file={LOCAL_AGENT_FILE} label={t("cloud.agents.connect.local.downloadAction")} />
            <Hint>{t("cloud.agents.connect.muse.code")}</Hint>
            <Snippet code={commands.museCode} label="Muse Code" />
            <Hint>{t("cloud.agents.connect.muse.codeLogin")}</Hint>
            <Snippet code={commands.museCodeLogin} label="Muse Code" />
        </More> : null}
        {assistant === "claude" ? <More title={t("cloud.agents.connect.desktop.title")}>
            <Hint>{t("cloud.agents.connect.reaches.desktop")}</Hint>
            <div role="note" className="flex items-start gap-2 rounded-md border border-border bg-muted px-3 py-2">
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="flex flex-col gap-1 text-xs leading-relaxed">
                    <p className="font-medium">{t("cloud.agents.connect.desktop.warningTitle")}</p>
                    <p>{t("cloud.agents.connect.desktop.warning")}</p>
                    <p>{t("cloud.agents.connect.desktop.skip")}</p>
                </div>
            </div>
            <ol className="flex flex-col gap-4 pt-1 [counter-reset:step]">
                <Step><Text>{t("cloud.agents.connect.desktop.download")}</Text><DownloadButton file={DESKTOP_FILE} label={t("cloud.agents.connect.desktop.downloadAction")} /></Step>
                <Step><Text>{t("cloud.agents.connect.desktop.install")}</Text><Hint>{t("cloud.agents.connect.desktop.installHint")}</Hint></Step>
                <Step><Text>{t("cloud.agents.connect.desktop.key")}</Text>{keyFor("Claude Desktop")}</Step>
            </ol>
        </More> : null}
    </section>;
}
