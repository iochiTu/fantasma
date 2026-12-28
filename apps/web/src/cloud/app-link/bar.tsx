import { appProjectPath } from "@fantasmai/contracts";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Bot, Loader2, Pause, X } from "lucide-react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { setActivity, setAppLink, setAppLinkPaused, useAppActivity, useAppLinkOn, useAppLinkPaused } from "./state";

/** What an assistant is doing in this browser, with Undo and Stop: at the bottom of every page, only while there is something to say. */
function AssistantBar() {
    const { t } = useTranslation(["workbench", "common"]);
    const on = useAppLinkOn(), paused = useAppLinkPaused(), { doing, making, change, wantsOpen } = useAppActivity();
    const [undoing, setUndoing] = useState(false);
    if (!on || !(paused || doing || making || change || wantsOpen)) return null;
    const nameOf = (from: string | undefined) => from || t("cloud.assistants.someone");
    const working = Boolean(doing || making || wantsOpen);
    const text = paused ? t("cloud.assistants.paused")
        : wantsOpen ? t("cloud.assistants.wantsOpen", { name: nameOf(wantsOpen.from), title: wantsOpen.title })
            : doing ? t(`cloud.assistants.doing.${doing.tool}`, { name: nameOf(doing.from) })
                : making ? t("cloud.assistants.making", { count: making })
                    : t(change!.created ? "cloud.assistants.created" : "cloud.assistants.changed", { name: nameOf(change!.from), title: change!.title });
    const open = (projectId: string) => void import("./work").then(async ({ openProject }) => { await openProject(projectId); setActivity({}); });
    const undo = async () => {
        setUndoing(true);
        try { await (await import("./work")).undoLast(); } catch (error) {
            console.error("[assistants] undo", error);
            toast.error(t("cloud.assistants.undoFailed"), workbenchMessageOptions.error);
        } finally { setUndoing(false); }
    };
    const Icon = paused ? Pause : working ? Loader2 : Bot;
    return <div role="status" aria-label={t("cloud.assistants.label")}
        className="fixed bottom-20 left-1/2 z-40 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-xl border border-border bg-background/95 py-1.5 pr-1.5 pl-3 text-sm text-foreground shadow-lg backdrop-blur max-sm:w-[calc(100vw-1.5rem)]">
        <Icon className={`size-4 shrink-0 ${paused ? "text-muted-foreground" : "text-primary"} ${working && !paused ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden />
        <span className="line-clamp-2 min-w-0 flex-1 break-words sm:max-w-md">{text}</span>
        <div className="flex shrink-0 items-center gap-1">
            {paused ? <>
                <Button type="button" size="sm" onClick={() => setAppLinkPaused(false)}>{t("cloud.assistants.continue")}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setAppLink(false)}>{t("cloud.assistants.turnOff")}</Button>
            </> : <>
                {wantsOpen ? <Button type="button" size="sm" onClick={() => open(wantsOpen.projectId)}>{t("cloud.assistants.open")}</Button>
                    : !working && change && location.pathname !== appProjectPath(change.projectId) ? <Button type="button" size="sm" variant="outline" onClick={() => open(change.projectId)}>{t("cloud.assistants.open")}</Button> : null}
                {change && !doing ? <Button type="button" size="sm" variant="outline" disabled={undoing} onClick={() => void undo()}>{t("cloud.assistants.undo")}</Button> : null}
                {working ? <Button type="button" size="sm" variant="destructive" onClick={() => setAppLinkPaused(true)}>{t("cloud.assistants.stop")}</Button>
                    : <Button type="button" size="icon-sm" variant="ghost" aria-label={t("cloud.assistants.hide")} title={t("cloud.assistants.hide")} onClick={() => setActivity({ change: undefined })}><X aria-hidden /></Button>}
            </>}
        </div>
    </div>;
}

/** On its own, since pages and their bars come and go. */
export function mountAssistantBar() {
    const root = document.createElement("div");
    document.body.append(root);
    createRoot(root).render(<AssistantBar />);
}
