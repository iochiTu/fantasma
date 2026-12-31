import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { isOwnKeyMode } from "../mode";
import type { ProjectKind } from "../projects/merge";
import { useProjects } from "../projects/state";
import { THIS_COMPUTER_TAB, mayHaveCard } from "../this-computer/features";
import "../video/fm.css";
import "./shell.css";
import { showTools, useToolsShown } from "./tools-shown";

const EDITORS = [["shorts", "short"], ["stories", "story"], ["clipping", "clips"], ["canvas", "canvas"]] as const satisfies readonly (readonly [string, ProjectKind])[];
const OTHERS = [["transcripts", "transcript"], ["create", "pictures"], ["prompts", undefined]] as const satisfies readonly (readonly [string, ProjectKind | undefined])[];

/** Tools: the editors, for whoever wants to do it by hand. What was made with them is in Projects. */
export function ToolsRoute() {
    const { t } = useTranslation(["workbench"]);
    const { projects } = useProjects(), shown = useToolsShown();
    const latest = (kind?: ProjectKind) => projects?.filter((project) => project.kind === kind && project.browser).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    return <div className="h-full overflow-y-auto"><div className="fm fm-page"><div>
        <header className="fm-stack"><h1>{t("cloud.tools.title")}</h1><p>{t("cloud.tools.intro")}</p></header>
        <ul className="fm-tools">{EDITORS.map(([tool, kind]) => {
            const last = latest(kind);
            return <li key={tool} className="grid"><Link to={`/${tool}`} className="fm-tool"><strong>{t(`cloud.tools.names.${tool}`)}</strong><span>{t(`cloud.tools.what.${tool}`)}</span>
                {last ? <span className="fm-quiet fm-small line-clamp-1">{t("cloud.tools.latest", { title: last.title || t("cloud.projects.untitled") })}</span> : null}</Link></li>;
        })}</ul>
        <ul className="fm-list">
            {OTHERS.map(([tool, kind]) => {
                const last = latest(kind);
                return <li key={tool}><Link to={`/${tool}`} className="fm-line"><span>{t(`cloud.tools.names.${tool}`)}</span>{last ? <span className="fm-quiet fm-small line-clamp-1" style={{ maxWidth: "50%" }}>{t("cloud.tools.latest", { title: last.title || t("cloud.projects.untitled") })}</span> : null}</Link></li>;
            })}
            {mayHaveCard() ? <li><button type="button" className="fm-line" onClick={() => useConfigStore.getState().openConfigDialog(false, THIS_COMPUTER_TAB)}><span>{t("cloud.thisComputer.title")}</span></button></li> : null}
        </ul>
        {isOwnKeyMode() ? null : <label className="fm-switch"><span>{t("cloud.tools.pin")}</span><input type="checkbox" checked={shown} onChange={({ target }) => showTools(target.checked)} /></label>}
    </div></div></div>;
}
