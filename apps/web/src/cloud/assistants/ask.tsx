import type { ApiKey, VideoSummary } from "@fantasmai/contracts";
import { formatDate } from "@fantasmai/i18n";
import { Bot, ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "../clipboard";
import { openAgentsDialog } from "../agents";
import { answerTo, chatOf, keepSlip, readSlip, rememberAssistant, type Slip } from "./state";

/** Asking an assistant from here: the text is copied and its chat opened; what the user wrote never goes into an address. */

export const useNameOf = () => {
    const { t } = useTranslation(["workbench"]);
    return (key: { name: string }) => key.name || t("cloud.consent.unnamedApp");
};

const itemClass = "flex min-h-11 cursor-pointer items-center rounded px-3 text-sm outline-none data-highlighted:bg-accent";

/** "Ask in Claude", with the others behind the arrow. Nobody connected yet: the way to connect one. */
export function AskButton({ assistants, chosen, disabled, onAsk }: { assistants: readonly ApiKey[]; chosen?: ApiKey; disabled?: boolean; onAsk: (assistant: ApiKey) => void }) {
    const { t } = useTranslation(["workbench"]);
    const nameOf = useNameOf();
    if (!chosen) return <button type="button" className="fm-b" disabled={disabled} onClick={() => openAgentsDialog()}><Bot className="size-5" aria-hidden />{t("cloud.box.own")}</button>;
    return <div className="fm-split">
        <button type="button" className="fm-b" disabled={disabled} onClick={() => onAsk(chosen)}>{t("cloud.askIn.button", { name: nameOf(chosen) })}</button>
        <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild><button type="button" className="fm-b" disabled={disabled} aria-label={t("cloud.askIn.choose")} title={t("cloud.askIn.choose")}><ChevronDown className="size-4" aria-hidden /></button></DropdownMenu.Trigger>
            <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" sideOffset={6} className="workbench-dialog z-[1000] min-w-52 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
                    {assistants.map((assistant) => <DropdownMenu.Item key={assistant.id} className={itemClass} onSelect={() => { rememberAssistant(assistant); onAsk(assistant); }}>{t("cloud.askIn.button", { name: nameOf(assistant) })}</DropdownMenu.Item>)}
                    <DropdownMenu.Item className={itemClass} onSelect={() => openAgentsDialog()}>{t("cloud.askIn.another")}</DropdownMenu.Item>
                </DropdownMenu.Content>
            </DropdownMenu.Portal>
        </DropdownMenu.Root>
    </div>;
}

/** Copies a text and opens the assistant's chat. One without a page to open only copies. */
export function CopyAndOpen({ name, text, main, onCopied }: { name: string; text: string; main?: boolean; onCopied?: () => void }) {
    const { t } = useTranslation(["workbench"]);
    const [copied, setCopied] = useState(false), chat = chatOf(name);
    useEffect(() => setCopied(false), [text]);
    const press = () => void copyText(text).then((done) => { if (!done) return; setCopied(true); onCopied?.(); });
    // A link, so that the browser opens it whatever becomes of the copying.
    return chat ? <a className="fm-b" data-main={main || undefined} href={chat} target="_blank" rel="noreferrer" onClick={press}>{t("cloud.askIn.open", { name })}</a>
        : <button type="button" className="fm-b" data-main={main || undefined} onClick={press}><span aria-live="polite">{t(copied ? "cloud.agents.copied" : "cloud.askIn.copy")}</span></button>;
}

/** What is sent, in sight before it is copied. */
export function AskPanel({ assistant, text, photos, onCopied, onClose }: { assistant: ApiKey; text: string; photos: boolean; onCopied: () => void; onClose: () => void }) {
    const { t } = useTranslation(["workbench"]);
    const name = useNameOf()(assistant), title = useRef<HTMLHeadingElement>(null);
    useEffect(() => { title.current?.focus({ preventScroll: true }); title.current?.closest("section")?.scrollIntoView({ block: "nearest" }); }, []);
    return <section className="fm-panel" aria-labelledby="ask-title">
        <h2 id="ask-title" ref={title} tabIndex={-1} className="outline-none">{t("cloud.askIn.button", { name })}</h2>
        <div className="fm-stack"><p className="fm-quiet">{t("cloud.askIn.sends")}</p><blockquote className="fm-said">{text}</blockquote></div>
        {photos ? <p>{t("cloud.askIn.photosNote", { name })}</p> : null}
        <div className="fm-row"><CopyAndOpen name={name} text={text} main onCopied={onCopied} /><button type="button" className="fm-b" data-plain onClick={onClose}>{t("cloud.askIn.close")}</button></div>
        <p className="fm-quiet fm-small">{t("cloud.askIn.paste", { name })}</p>
    </section>;
}

/** The slip kept in this browser, until a plan by that assistant is among the videos. */
export function useSlip(videos: readonly VideoSummary[] | undefined): [Slip | undefined, (slip: Slip | undefined) => void] {
    const [slip, setSlip] = useState(() => readSlip(Date.now()));
    const keep = (next: Slip | undefined) => { keepSlip(next); setSlip(next); };
    const answered = Boolean(slip && videos && answerTo(slip, videos));
    useEffect(() => { if (answered) { keepSlip(undefined); setSlip(undefined); } }, [answered]);
    return [answered ? undefined : slip, keep];
}

export function SlipNote({ slip, disabled, onHere, onRemove }: { slip: Slip; disabled?: boolean; onHere: () => void; onRemove: () => void }) {
    const { t, i18n } = useTranslation(["workbench"]);
    const name = useNameOf()(slip), [copied, setCopied] = useState(false);
    return <section className="fm-note" style={{ padding: "10px 16px" }}>
        <p role="status">{t("cloud.askIn.slip", { name, time: formatDate(i18n.language, slip.at, { hour: "numeric", minute: "2-digit" }) })}</p>
        <div className="fm-row" style={{ gap: "0 22px" }}>
            <button type="button" className="fm-link" onClick={() => void copyText(slip.text).then(setCopied)}><span aria-live="polite">{t(copied ? "cloud.agents.copied" : "cloud.askIn.again")}</span></button>
            <button type="button" className="fm-link" disabled={disabled} onClick={onHere}>{t("cloud.askIn.here")}</button>
            <button type="button" className="fm-link" onClick={onRemove}>{t("cloud.askIn.remove")}</button>
        </div>
    </section>;
}
