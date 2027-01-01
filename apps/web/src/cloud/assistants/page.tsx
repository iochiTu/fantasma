import { THIS_BROWSER_HASH, apiKeyResponseSchema, type ApiKey } from "@fantasmai/contracts";
import { formatRelativeTime } from "@fantasmai/i18n";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight, CodeXml, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AgentSetup } from "../agent-setup";
import { AppLinkSetting, CreatedKey, CreateKeyForm, ExampleGallery, KeyRow, RenderHereSetting, disconnectAssistant } from "../agents";
import { cloudJson } from "../api";
import { refreshCredits, useCredits } from "../credits";
import { LessonSlot } from "../learn/lesson";
import { isOwnKeyMode, switchWebMode } from "../mode";
import { Ask } from "../video/parts";
import "../video/fm.css";
import { CopyAndOpen, useNameOf } from "./ask";
import { CHAT_NAMES, ConnectChat } from "./connect";
import { useAssistants } from "./keys";
import { LimitPicker } from "./limit";
import { CHAT_PATHS, assistantsOf, isConnecting, limitFrom, limitOf, noted, progressOf, standingOf, type Before, type Connecting } from "./state";

/** Soon enough that the page changes while the user still looks at it. */
const WATCH_MS = 4_000;
const ICONS = { claude: "/agents/claude-color.svg", chatgpt: "/icons/openai.svg", gemini: "/agents/gemini-color.svg", grok: "/icons/grok.svg" };

/** Assistants (REDESIGN_PLAN.md): connecting one, what each may spend and has done, and what they may do in this browser. */
export function AssistantsRoute() {
    const { t } = useTranslation(["workbench"]);
    return <div className="h-full overflow-y-auto"><div className="fm fm-page"><div>
        {isOwnKeyMode() ? <>
            <h1>{t("cloud.agents.title")}</h1>
            <p>{t("cloud.connect.account")}</p>
            <div><button type="button" className="fm-b" data-main onClick={() => switchWebMode("cloud")}>{t("cloud.ownKey.switchToCloud")}</button></div>
        </> : <Assistants />}
    </div></div></div>;
}

function Assistants() {
    const { t } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate(), { hash } = useLocation(), nameOf = useNameOf();
    const [params, setParams] = useSearchParams(), asked = params.get("connect"), connecting = isConnecting(asked) ? asked : undefined;
    const { keys, problem, load } = useAssistants(connecting ? WATCH_MS : 60_000);
    const [created, setCreated] = useState<{ key: ApiKey; secret: string }>(), [adding, setAdding] = useState(false), [hello, setHello] = useState<string>();
    const open = (what?: Connecting) => { setCreated(undefined); setHello(undefined); setParams(what ? { connect: what } : {}); };

    const before = useRef<Before>(undefined), back = useRef<HTMLButtonElement>(null), previous = useRef<Connecting>(undefined);
    useEffect(() => {
        if (connecting) {
            back.current?.scrollIntoView({ block: "start" });
            back.current?.focus({ preventScroll: true });
        } else if (previous.current) document.getElementById(`choose-${previous.current}`)?.focus();
        previous.current = connecting;
    }, [connecting]);
    useEffect(() => {
        if (!connecting) before.current = undefined;
        else if (keys && !before.current) before.current = noted(keys);
    }, [connecting, keys]);
    const progress = connecting && keys ? progressOf(keys, before.current ?? noted(keys), connecting) : undefined, said = progress?.standing === "connected" ? progress.key.name : undefined;
    useEffect(() => {
        if (said === undefined) return;
        setHello(said || t("cloud.consent.unnamedApp"));
        setAdding(false);
        setParams({}, { replace: true });
    }, [said, setParams, t]);

    const browser = useRef<HTMLDetailsElement>(null), ready = Boolean(keys || problem);
    useEffect(() => {
        if (hash !== THIS_BROWSER_HASH || !ready || !browser.current) return;
        browser.current.open = true;
        browser.current.scrollIntoView({ block: "center" });
        (browser.current.querySelector<HTMLElement>("[role=switch]:not(:disabled)") ?? browser.current.querySelector("summary"))?.focus({ preventScroll: true });
    }, [hash, ready]);

    const keep = (key: ApiKey, secret: string) => { setCreated({ key, secret }); void load(); };
    const keyForm = (name: string) => created ? <CreatedKey name={created.key.name} secret={created.secret} /> : <CreateKeyForm key={name} defaultName={name} onCreated={keep} />;

    if (connecting) {
        const name = connecting === "other" ? undefined : CHAT_NAMES[connecting], allowed = progress?.standing === "allowed" ? progress.key : undefined;
        const question = t("cloud.agents.connect.tryPrompt");
        const waiting = allowed ? <div className="fm-stack" role="status">
            <p>{t("cloud.connect.allowed", { name: nameOf(allowed) })}</p><blockquote className="fm-said">{question}</blockquote><div><CopyAndOpen name={allowed.name} text={question} main /></div>
        </div> : <p role="status">{name ? t("cloud.connect.waiting", { name }) : t("cloud.connect.waitingOther")}</p>;
        return <>
            <div><button ref={back} type="button" className="fm-link gap-2 scroll-mt-6" onClick={() => open()}><ArrowLeft className="size-4" aria-hidden />{t("cloud.connect.back")}</button></div>
            <div className="fm-title"><h1>{name ? t("cloud.connect.heading", { name }) : t("cloud.connect.headingOther")}</h1>{connecting === "claude" ? <LessonSlot screen="assistants.claude" /> : null}</div>
            {problem ? <Unread problem={problem} onRetry={() => void load()} /> : null}
            {connecting === "other" ? <><AgentSetup secret={created?.secret} keyForm={keyForm} />{waiting}</>
                : <ConnectChat key={connecting} chat={connecting} waiting={waiting} keyForm={keyForm} onMake={() => navigate("/")} onWrite={() => navigate("/?write=paste")} />}
        </>;
    }

    const assistants = assistantsOf(keys ?? []), apiKeys = keys?.filter(({ kind }) => kind !== "app") ?? [], some = assistants.length > 0;
    const which = <section className="fm-stack" aria-labelledby="which-assistant">
        <h2 id="which-assistant">{t("cloud.connect.which")}</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">{CHAT_PATHS.map((chat) =>
            <button key={chat} id={`choose-${chat}`} type="button" className="fm-b min-w-0 !px-2 !py-4 sm:!px-4" onClick={() => open(chat)}>
                <img src={ICONS[chat]} alt="" className={`size-6 shrink-0 ${chat === "chatgpt" || chat === "grok" ? "dark:invert" : ""}`} />
                {CHAT_NAMES[chat]}<ChevronRight className="ml-auto hidden size-4 sm:block" aria-hidden />
            </button>)}</div>
        <button id="choose-other" type="button" className="fm-link fm-small justify-self-start gap-2 text-left" onClick={() => open("other")}>{t("cloud.connect.other")}<ArrowRight className="size-4 shrink-0" aria-hidden /></button>
    </section>;
    return <>
        <header className={some ? "fm-stack" : "grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2"}>
            <div className="fm-title"><h1>{some ? t("cloud.agents.title") : t("cloud.connect.title")}</h1>{some ? <LessonSlot screen="assistants.connected" /> : null}</div>
            {!some && <img src="/studio/assistants.webp" alt="" width={384} height={288} className="w-24 sm:row-span-2 sm:w-44" />}
            <p className="fm-quiet col-span-full max-w-prose sm:col-span-1">{t(some ? "cloud.connect.yoursIntro" : "cloud.connect.intro")}</p>
        </header>
        {hello ? <p className="fm-state" role="status">{t("cloud.connect.connected", { name: hello })}</p> : null}
        {!keys ? problem ? <Unread problem={problem} onRetry={() => void load()} /> : <p role="status" className="fm-quiet">{t("common:status.loading")}</p> : some ? <>
            <section className="fm-stack" aria-labelledby="your-assistants">
                <h2 id="your-assistants" className="sr-only">{t("cloud.agents.apps")}</h2>
                <ul className="fm-list">{assistants.map((assistant) => <li key={assistant.id}><Card assistant={assistant} onChanged={load} /></li>)}</ul>
            </section>
            {adding ? which : <div><button type="button" className="fm-b" onClick={() => setAdding(true)}>{t("cloud.connect.add")}</button></div>}
        </> : <>
            {which}
            <div className="fm-panel !flex flex-wrap items-center justify-between"><p>{t("cloud.connect.none")}</p>
                <Link className="fm-b" to="/">{t("cloud.connect.here")}<ArrowRight className="size-4" aria-hidden /></Link>
            </div>
        </>}
        <div><details id={THIS_BROWSER_HASH.slice(1)} ref={browser} className="group">
            <summary className="gap-3 py-2"><ShieldCheck className="size-5 shrink-0" aria-hidden />{t("cloud.connect.browser")}<ChevronDown className="ml-auto size-5 shrink-0 group-open:rotate-180" aria-hidden /></summary>
            <div className="fm-panel mb-4"><AppLinkSetting /><RenderHereSetting /></div>
        </details>
        <details className="group"><summary className="gap-3 py-2"><CodeXml className="size-5 shrink-0" aria-hidden />{t("cloud.connect.developers")}<ChevronDown className="ml-auto size-5 shrink-0 group-open:rotate-180" aria-hidden /></summary><div className="fm-stack pb-4" style={{ gap: 20 }}>
            <p className="fm-quiet">{t("cloud.connect.developersIntro")}</p>
            <div><button type="button" className="fm-b" onClick={() => open("other")}>{t("cloud.connect.headingOther")}</button></div>
            <h2>{t("cloud.agents.keys")}</h2>
            {apiKeys.length ? <ul className="fm-list">{apiKeys.map((key) => <KeyRow key={key.id} apiKey={key} onRevoked={() => { if (created?.key.id === key.id) setCreated(undefined); void load(); }} onChanged={() => void load()} />)}</ul> : keys ? <p className="fm-quiet">{t("cloud.agents.noKeys")}</p> : null}
            {created ? <CreatedKey name={created.key.name} secret={created.secret} /> : null}
            <CreateKeyForm onCreated={keep} />
        </div></details></div>
    </>;
}

function Unread({ problem, onRetry }: { problem: Error; onRetry: () => void }) {
    const { t } = useTranslation(["workbench"]);
    return <div role="alert" className="fm-row"><p className="fm-bad">{problem.message}</p><button type="button" className="fm-b" onClick={onRetry}>{t("cloud.video.tryAgain")}</button></div>;
}

function Card({ assistant, onChanged }: { assistant: ApiKey; onChanged: () => Promise<void> }) {
    const { t, i18n } = useTranslation(["workbench", "common", "errors"]);
    const name = useNameOf()(assistant), standing = standingOf(assistant, Date.now()), question = t("cloud.agents.connect.tryPrompt");
    const [open, setOpen] = useState<"ideas" | "limit">(), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string>();
    const credits = (count: number) => t("common:credits.amount", { count }), videos = assistant.videos ?? 0;
    const facts = [
        standing === "connected" ? t("cloud.connect.lastActive", { time: formatRelativeTime(i18n.language, assistant.lastUsedAt!) }) : standing === "allowed" ? t("cloud.connect.notYet") : t("cloud.connect.expired"),
        assistant.creditLimit === null ? t("cloud.connect.spentNoLimit", { used: credits(assistant.creditsUsed) }) : t("cloud.connect.spent", { used: assistant.creditsUsed, limit: credits(assistant.creditLimit) }),
        ...(videos ? [t("cloud.connect.videos", { count: videos })] : []),
    ];
    const act = async (work: () => Promise<unknown>) => {
        setBusy(true);
        setProblem(undefined);
        try { await work(); setOpen(undefined); await onChanged(); } catch (error) { setProblem(error instanceof Error && error.message ? error.message : t("errors:INTERNAL")); } finally { setBusy(false); }
    };
    return <article className="fm-stack py-4" aria-label={name}>
        <div><h2>{name}</h2><p className="fm-quiet">{facts.join(" · ")}</p></div>
        {standing === "allowed" ? <><p>{t("cloud.connect.allowed", { name })}</p><blockquote className="fm-said">{question}</blockquote></> : null}
        <div className="fm-row">
            {standing === "allowed" ? <CopyAndOpen name={assistant.name} text={question} main />
                : standing === "connected" ? <button type="button" className="fm-b" aria-expanded={open === "ideas"} onClick={() => setOpen(open === "ideas" ? undefined : "ideas")}>{t("cloud.askIn.button", { name })}</button> : null}
            <button type="button" className="fm-b" data-plain aria-expanded={open === "limit"} disabled={busy} onClick={() => setOpen(open === "limit" ? undefined : "limit")}>{t("cloud.connect.changeLimit")}</button>
            <Ask label={t("cloud.connect.disconnect")} question={t("cloud.connect.disconnectAsk", { name })} yes={t("cloud.connect.disconnect")} no={t("cloud.connect.keep")} disabled={busy} onYes={() => void act(async () => { await disconnectAssistant(assistant); void refreshCredits(); })} />
        </div>
        {problem ? <p role="alert" className="fm-bad">{problem}</p> : null}
        {open === "ideas" ? <ExampleGallery assistant={assistant.name} /> : null}
        {open === "limit" ? <ChangeLimit assistant={assistant} name={name} busy={busy} onCancel={() => setOpen(undefined)} onSave={(creditLimit) => void act(() => cloudJson(`/v1/api-keys/${encodeURIComponent(assistant.id)}`, apiKeyResponseSchema, {
            method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ creditLimit }),
        }))} /> : null}
    </article>;
}

function ChangeLimit({ assistant, name, busy, onSave, onCancel }: { assistant: ApiKey; name: string; busy: boolean; onSave: (creditLimit: number | null) => void; onCancel: () => void }): ReactNode {
    const { t } = useTranslation(["workbench", "common"]);
    const [limit, setLimit] = useState(() => limitFrom(assistant.creditLimit)), value = limitOf(limit), balance = useCredits();
    const credits = (count: number) => t("common:credits.amount", { count });
    useEffect(() => { void refreshCredits(); }, []);
    return <form className="fm-panel" onSubmit={(event) => { event.preventDefault(); if (value !== undefined) onSave(value); }}>
        <LimitPicker name={name} value={limit} onChange={setLimit} disabled={busy} />
        {assistant.creditsUsed ? <p>{t("cloud.connect.limit.counts", { used: credits(assistant.creditsUsed) })}</p> : null}
        {balance ? <p className="fm-quiet">{t("common:credits.available", { credits: credits(balance.available) })}</p> : null}
        <div className="fm-row"><button type="submit" className="fm-b" data-main disabled={busy || value === undefined}>{t("common:actions.save")}</button><button type="button" className="fm-b" data-plain disabled={busy} onClick={onCancel}>{t("common:actions.cancel")}</button></div>
    </form>;
}
