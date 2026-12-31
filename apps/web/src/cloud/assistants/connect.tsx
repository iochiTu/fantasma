import { ASSISTANT_PAGES, claudeConnectorLink } from "@fantasmai/contracts";
import { ChevronDown, ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { DESKTOP_FILE, GEMINI_SKILL_FILE, PLUGIN_FILE, agentCommands } from "../agent-setup-commands";
import { GrokBuild } from "../agent-setup";
import { copyText } from "../clipboard";
import { cloudConfig } from "../config";
import { LessonSlot } from "../learn/lesson";
import type { Connecting } from "./state";

/**
 * Connecting one of the chats, in as few steps as it takes. What a company doesn't say it allows is said before the steps, with what works instead.
 * Checked on 31 December 2026: Claude's filled-in form (claude.com/docs/connectors/building/directory-vs-custom), ChatGPT's own servers on Business, Enterprise and Edu
 * (help.openai.com/en/articles/12584461), Gemini's custom apps (support.google.com/gemini/answer/17209137). Buttons are named as those apps show them in English.
 */
export const CHAT_NAMES = { claude: "Claude", chatgpt: "ChatGPT", gemini: "Gemini", grok: "Grok" } as const;

const place = () => ({ apiUrl: cloudConfig().apiUrl, webUrl: import.meta.env.VITE_WEB_URL as string | undefined });

/** `onMake`: to the box on Home. `onWrite`: to the page where another chat's script is pasted. `waiting`: the last step, which changes by itself. */
export function ConnectChat({ chat, waiting, keyForm, onMake, onWrite }: { chat: Exclude<Connecting, "other">; waiting: ReactNode; keyForm: (name: string) => ReactNode; onMake: () => void; onWrite: () => void }) {
    const { t } = useTranslation(["workbench"]);
    const [answer, setAnswer] = useState<boolean>(), [anyway, setAnyway] = useState(false);
    const name = CHAT_NAMES[chat], address = agentCommands(place()).mcpUrl;
    const consent = <li><p className="flex-1">{t("cloud.connect.consent", { name })}</p></li>, last = <li><div className="flex-1">{waiting}</div></li>;

    if (chat === "claude") return <>
        <p className="fm-quiet">{t("cloud.connect.claude.plans")}</p>
        <ol className="fm-steps" data-top>
            <li><div className="fm-stack flex-1">
                <div><Go href={claudeConnectorLink(address)} main>{t("cloud.connect.claude.open")}</Go></div>
                <p>{t("cloud.connect.claude.filled")}</p>
                <details className="group"><summary className="gap-2">{t("cloud.connect.claude.empty")}<ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden /></summary><div className="fm-stack pb-4"><p>{t("cloud.agents.connect.claude.add")}</p><Address value={address} /></div></details>
            </div></li>
            {consent}{last}
        </ol>
        <p className="fm-quiet fm-small">{t("cloud.connect.claude.team")} {t("cloud.agents.connect.claude.everywhere")}</p>
        <div>
            <details><summary>{t("cloud.connect.claude.better")}</summary><div className="fm-stack pb-4">
                <p>{t("cloud.agents.connect.claude.skills")}</p>
                <div className="fm-row"><Get file={PLUGIN_FILE}>{t("cloud.agents.connect.claude.skillsAction")}</Get><Go href="https://claude.ai/customize/plugins">{t("cloud.agents.connect.claude.openPlugins")}</Go></div>
            </div></details>
            <details><summary>{t("cloud.agents.connect.desktop.title")}</summary><div className="fm-stack pb-4">
                <p>{t("cloud.agents.connect.reaches.desktop")}</p>
                <div className="fm-note" role="note" style={{ padding: "12px 16px" }}><p><strong>{t("cloud.agents.connect.desktop.warningTitle")}</strong></p><p>{t("cloud.agents.connect.desktop.warning")}</p><p>{t("cloud.agents.connect.desktop.skip")}</p></div>
                <ol className="fm-steps" data-top>
                    <li><div className="fm-stack flex-1"><p>{t("cloud.agents.connect.desktop.download")}</p><div><Get file={DESKTOP_FILE}>{t("cloud.agents.connect.desktop.downloadAction")}</Get></div></div></li>
                    <li><div className="flex-1"><p>{t("cloud.agents.connect.desktop.install")}</p><p className="fm-quiet fm-small">{t("cloud.agents.connect.desktop.installHint")}</p></div></li>
                    <li><div className="fm-stack flex-1"><p>{t("cloud.agents.connect.desktop.key")}</p>{keyForm("Claude Desktop")}</div></li>
                </ol>
            </div></details>
        </div>
    </>;

    if (chat === "grok") return <>
        <ol className="fm-steps" data-top>
            <li><AddThere says={t("cloud.agents.connect.grok.add")} note={t("cloud.agents.connect.grok.missing")} address={address} open={t("cloud.agents.connect.grok.open")} href={ASSISTANT_PAGES.grok} /></li>
            {consent}{last}
        </ol>
        <GrokBuild />
    </>;

    // These two are only for some people, and saying so first saves the others the steps.
    const asks = <fieldset className="fm-stack">
        <legend className="mb-2 text-xl font-bold">{t(chat === "chatgpt" ? "cloud.connect.chatgpt.plan" : "cloud.connect.gemini.where")}</legend>
        <div className="fm-options">{[...(chat === "chatgpt" ? [[false, "cloud.connect.chatgpt.personal"], [true, "cloud.connect.chatgpt.work"]] as const : [[true, "cloud.connect.yes"], [false, "cloud.connect.no"]] as const)].map(([may, label]) =>
            <label key={label}><input type="radio" name="may-connect" checked={answer === may} onChange={() => { setAnswer(may); setAnyway(false); }} />{t(label)}</label>)}</div>
    </fieldset>;
    const steps = chat === "chatgpt" ? <ol className="fm-steps" data-top>
        <li><AddThere says={t("cloud.agents.connect.chatgpt.add")} note={`${t("cloud.connect.chatgpt.admin")} ${t("cloud.agents.connect.chatgpt.missing")}`} address={address} open={t("cloud.agents.connect.chatgpt.open")} href={ASSISTANT_PAGES.chatgpt} /></li>
        <li><p className="flex-1">{t("cloud.agents.connect.chatgpt.create")}</p></li>
        {consent}
        <li><p className="flex-1">{t("cloud.agents.connect.chatgpt.chat")}</p></li>
        {last}
    </ol> : <>
        <ol className="fm-steps" data-top>
            <li><AddThere says={t("cloud.agents.connect.gemini.add")} note={t("cloud.agents.connect.gemini.missing")} address={address} open={t("cloud.agents.connect.gemini.open")} href={ASSISTANT_PAGES.gemini} /></li>
            <li><p className="flex-1">{t("cloud.agents.connect.gemini.signIn")}</p></li>
            <li><div className="flex-1"><p>{t("cloud.agents.connect.gemini.chat")}</p><p className="fm-quiet fm-small">{t("cloud.agents.connect.gemini.everywhere")}</p></div></li>
            {last}
        </ol>
        <details><summary>{t("cloud.agents.connect.gemini.skillsAction")}</summary><div className="fm-stack pb-4"><p>{t("cloud.agents.connect.gemini.skills")}</p><div><Get file={GEMINI_SKILL_FILE}>{t("cloud.agents.connect.gemini.skillsAction")}</Get></div></div></details>
    </>;
    return <>
        {asks}
        {answer === false ? <div className="fm-stack">
            <p>{t(chat === "chatgpt" ? "cloud.connect.chatgpt.unsure" : "cloud.connect.gemini.not")}</p>
            <div className="fm-row">
                <button type="button" className="fm-b" data-main onClick={onMake}>{t("cloud.connect.makeHere")}</button>
                <button type="button" className="fm-b" onClick={onWrite}>{t("cloud.connect.letWrite", { name })}</button>
            </div>
            {chat === "chatgpt" ? <div><LessonSlot screen="assistants.chatgpt" /></div> : null}
            {anyway ? null : <div><button type="button" className="fm-link fm-small" onClick={() => setAnyway(true)}>{t("cloud.connect.anyway")}</button></div>}
        </div> : null}
        {answer && chat === "chatgpt" ? <div><LessonSlot screen="assistants.chatgpt-work" /></div> : null}
        {answer || anyway ? steps : null}
    </>;
}

function Go({ href, main, children }: { href: string; main?: boolean; children: ReactNode }) {
    return <a className="fm-b" data-main={main || undefined} href={href} target="_blank" rel="noreferrer">{children}<ExternalLink className="size-4 shrink-0" aria-hidden /></a>;
}
function Get({ file, children }: { file: string; children: ReactNode }) {
    return <a className="fm-b" href={`${import.meta.env.BASE_URL}${file}`} download={file}>{children}</a>;
}

function AddThere({ says, note, address, open, href }: { says: string; note?: string; address: string; open: string; href: string }) {
    return <div className="fm-stack flex-1"><p>{says}</p><Address value={address} /><div><Go href={href} main>{open}</Go></div>{note ? <p className="fm-quiet fm-small">{note}</p> : null}</div>;
}

function Address({ value }: { value: string }) {
    const { t } = useTranslation(["workbench"]);
    const [copied, setCopied] = useState(false);
    return <div className="fm-row">
        <input className="fm-field min-w-0" style={{ flex: "1 1 240px", width: "auto" }} readOnly value={value} aria-label={t("cloud.connect.address")} onFocus={({ target }) => target.select()} />
        <button type="button" className="fm-b" onClick={() => void copyText(value).then(setCopied)}><span aria-live="polite">{t(copied ? "cloud.agents.copied" : "cloud.agents.copy")}</span></button>
    </div>;
}
