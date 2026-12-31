import type { LocalModel } from "@fantasmai/contracts";
import { formatNumber } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Check, ChevronDown, CircleAlert, Download, ExternalLink, Loader2, Plug, Power, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { Snippet } from "../agent-setup";
import { LOCAL_AGENT_FILE, websiteCommand } from "../agent-setup-commands";
import { localModelValue } from "./models";
import { preferLocalModel, stopUsingThisComputer } from "./offer";
import { acceptLicence, lookAtThisComputer, useThisComputer } from "./state";

const COMFYUI_PAGE = "https://www.comfy.org/download";

function Step({ children }: { children: ReactNode }) {
    return <li className="relative flex flex-col gap-2 pl-8 [counter-increment:step] before:absolute before:top-0 before:left-0 before:grid before:size-5.5 before:place-items-center before:rounded-full before:bg-primary/10 before:text-xs before:font-semibold before:text-primary before:content-[counter(step)]">
        {children}
    </li>;
}

const Text = ({ children }: { children: ReactNode }) => <p className="m-0 text-sm leading-relaxed">{children}</p>;
const Hint = ({ children }: { children: ReactNode }) => <p className="m-0 text-xs leading-relaxed text-muted-foreground">{children}</p>;

function LinkButton({ href, download, children }: { href: string; download?: string; children: ReactNode }) {
    return <Button asChild size="sm" variant="outline" className="h-auto min-h-11 max-w-full self-start whitespace-normal">
        <a href={href} {...(download ? { download } : { target: "_blank", rel: "noreferrer" })}>{download ? <Download aria-hidden /> : <ExternalLink aria-hidden />}{children}</a>
    </Button>;
}

/** Getting and starting the local app. `again`: it was connected before, so only the command is needed. */
function StartSteps({ again }: { again: boolean }) {
    const { t } = useTranslation(["workbench"]);
    return <ol className="m-0 flex list-none flex-col gap-5 p-0 [counter-reset:step]">
        {again ? null : <Step>
            <Text>{t("cloud.thisComputer.steps.download")}</Text>
            <LinkButton href={`${import.meta.env.BASE_URL}${LOCAL_AGENT_FILE}`} download={LOCAL_AGENT_FILE}>{t("cloud.thisComputer.steps.downloadAction")}</LinkButton>
            <Hint>{t("cloud.thisComputer.steps.node")}</Hint>
        </Step>}
        <Step>
            <Text>{t("cloud.thisComputer.steps.run")}</Text>
            <Snippet code={websiteCommand(location.origin)} label={t("cloud.thisComputer.steps.run")} />
        </Step>
        <Step><Text>{t("cloud.thisComputer.steps.connect")}</Text></Step>
    </ol>;
}

function LocalModelRow({ model }: { model: LocalModel }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const first = useConfigStore((state) => model.kind === "image" ? state.config.imageModel : state.config.videoModel) === localModelValue(model.id);
    const [accepting, setAccepting] = useState(false);
    const number = (value: number) => formatNumber(i18n.language, value, { maximumFractionDigits: 0 });
    const seconds = (value: number) => formatNumber(i18n.language, value, { style: "unit", unit: "second", unitDisplay: "long", maximumFractionDigits: 0 });
    const { needs, licence } = model, usable = model.works !== "no";
    const regions = new Intl.DisplayNames([i18n.language], { type: "region" }), listed = new Intl.ListFormat(i18n.language, { type: "conjunction" });
    const accept = () => {
        setAccepting(true);
        acceptLicence(model.id).catch((error: Error) => toast.error(error.message, workbenchMessageOptions.error)).finally(() => setAccepting(false));
    };
    return <li className="flex flex-col gap-2 border-b border-(--channel-line) py-4 last:border-b-0">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <span className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{model.name}</span>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-(--channel-secondary)">{t(`cloud.thisComputer.kinds.${model.kind}`)}</span>
                <span className="text-xs text-(--channel-secondary)">{t(`cloud.thisComputer.works.${model.works}`)}</span>
            </span>
            {usable && !needs ? first
                ? <span className="flex items-center gap-1.5 text-xs font-medium"><Check className="size-3.5" aria-hidden />{t("cloud.thisComputer.usedFirst")}</span>
                : <Button type="button" size="sm" variant="outline" onClick={() => preferLocalModel(model.kind, model.id)}>{t("cloud.thisComputer.useFirst")}</Button> : null}
        </div>
        {usable && !needs ? <Hint>{[
            model.tookSec ? t(`cloud.thisComputer.took.${model.kind}`, { time: seconds(Math.max(1, model.tookSec)) }) : t("cloud.thisComputer.ready"),
            model.credit ? t("cloud.thisComputer.credit", { credit: model.credit }) : "",
        ].filter(Boolean).join(" ")}</Hint> : null}
        {usable && needs?.what === "comfyui" ? <Hint>{t("cloud.thisComputer.needs.comfyui")}</Hint> : null}
        {usable && needs?.what === "update" ? <Hint>{t("cloud.thisComputer.needs.update", { version: needs.version })}</Hint> : null}
        {usable && needs?.what === "files" ? <Hint>{t("cloud.thisComputer.needs.files", { gb: number(needs.gb), template: model.template })}</Hint> : null}
        {usable && needs?.what === "licence" && licence ? <>
            <Hint>{t("cloud.thisComputer.needs.licence", { places: listed.format(licence.notIn.map((code) => regions.of(code) ?? code)) })}</Hint>
            <div className="flex flex-wrap gap-2">
                <LinkButton href={licence.url}>{t("cloud.thisComputer.readLicence")}</LinkButton>
                <Button type="button" size="sm" variant="outline" disabled={accepting} onClick={accept}>{t("cloud.thisComputer.acceptLicence")}</Button>
            </div>
        </> : null}
    </li>;
}

/** Settings → This computer: makes pictures and clips on the user's own graphics card, without credits. */
export function ThisComputerSettings() {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const { on, looking, status, problem } = useThisComputer();
    // Coming back from ComfyUI or the terminal, the page shows what has changed there.
    useEffect(() => {
        void lookAtThisComputer();
        const look = () => void lookAtThisComputer();
        window.addEventListener("focus", look);
        return () => window.removeEventListener("focus", look);
    }, []);
    const connected = on && !problem, memory = (gb: number) => formatNumber(i18n.language, gb, { maximumFractionDigits: 0 });
    return <div className="flex max-w-2xl flex-col gap-6 [&_button]:h-auto [&_button]:min-h-10 [&_button]:max-w-full [&_button]:whitespace-normal">
        <div className="flex flex-col gap-2">
            <Text>{t("cloud.thisComputer.intro")}</Text>
            <Hint>{t("cloud.thisComputer.needed")}</Hint>
        </div>

        {problem ? <div role="alert" className="flex gap-2.5 rounded-lg border border-border bg-muted/40 px-3.5 py-3 text-sm leading-relaxed">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{t(`cloud.thisComputer.problems.${problem}`)}</span>
        </div> : null}

        {connected ? <>
            <p role="status" className="m-0 flex flex-wrap items-center gap-2 text-sm font-medium">
                <Plug className="size-4" aria-hidden />
                {status?.graphics ? t("cloud.thisComputer.connected", { card: status.graphics.name, gb: memory(status.graphics.memoryGb) }) : t("cloud.thisComputer.noCard")}
            </p>
            {status?.graphics && !status.comfyui ? <div className="flex flex-col gap-2 rounded-lg border border-border px-3.5 py-3">
                <Text>{t("cloud.thisComputer.comfyui")}</Text>
                <LinkButton href={COMFYUI_PAGE}>{t("cloud.thisComputer.comfyuiAction")}</LinkButton>
            </div> : null}
            <section className="flex flex-col">
                <h3 className="m-0 text-sm font-semibold">{t("cloud.thisComputer.models")}</h3>
                <ul className="m-0 list-none p-0">{status?.models.map((model) => <LocalModelRow key={model.id} model={model} />)}</ul>
            </section>
            <Hint>{t("cloud.thisComputer.where")}</Hint>
        </> : problem === "browser" ? null : <details className="group rounded-xl border p-4" open={on || !!problem}>
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-semibold">
                {t("cloud.thisComputer.setup")}<ChevronDown aria-hidden className="size-4 shrink-0 group-open:rotate-180" />
            </summary>
            <div className="mt-3 flex flex-col gap-4">
                <StartSteps again={on} />
                <Button className="self-start" type="button" disabled={looking} onClick={() => void lookAtThisComputer({ connect: true })}>
                    {looking ? <Loader2 className="animate-spin" aria-hidden /> : <Plug aria-hidden />}{t(looking ? "cloud.thisComputer.connecting" : "cloud.thisComputer.connect")}
                </Button>
            </div>
        </details>}

        {on && <div className="flex flex-wrap gap-2">
            {connected && <Button type="button" variant="outline" disabled={looking} onClick={() => void lookAtThisComputer()}>
                {looking ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}{t("cloud.thisComputer.check")}
            </Button>}
            <Button type="button" variant="ghost" onClick={stopUsingThisComputer}><Power aria-hidden />{t("cloud.thisComputer.turnOff")}</Button>
        </div>}
    </div>;
}
