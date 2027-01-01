import { ArrowRight, BookOpen, ChevronRight, Clock3, Cpu, FileAudio, FolderOpen, Images } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { isOwnKeyMode } from "../mode";
import type { ProjectKind } from "../projects/merge";
import { useProjects } from "../projects/state";
import { mayHaveCard, openThisComputerSettings } from "../this-computer/features";
import "../video/fm.css";
import "./shell.css";
import { showTools, useToolsShown } from "./tools-shown";

const EDITORS = [["shorts", "short", "shorts"], ["stories", "story", "storybook"], ["clipping", "clips", "clipping"], ["canvas", "canvas", "canvas"]] as const;
const OTHERS = [["transcripts", "transcript", FileAudio], ["create", "pictures", Images], ["prompts", undefined, BookOpen]] as const;

/** Tools: the editors, for whoever wants to do it by hand. What was made with them is in Projects. */
export function ToolsRoute() {
    const { t } = useTranslation(["workbench"]);
    const { projects } = useProjects(), shown = useToolsShown();
    const resume = (kind: ProjectKind) => {
        const last = projects?.find((project) => project.kind === kind && project.browser);
        if (!last) return null;
        const label = t("cloud.tools.latest", { title: last.title || t("cloud.projects.untitled") });
        return <Link className="fm-link fm-small flex min-h-11 min-w-0 items-center gap-2" title={label} to={last.editor ?? last.path}>
            <Clock3 className="size-4 shrink-0" aria-hidden /><span className="truncate">{label}</span>
        </Link>;
    };
    return <div className="h-full overflow-y-auto"><div className="fm fm-page"><div>
        <header className="fm-title">
            <div className="fm-stack"><h1>{t("cloud.tools.title")}</h1><p className="fm-quiet">{t("cloud.tools.intro")}</p></div>
            <Link className="fm-link inline-flex min-h-11 items-center gap-2" to="/projects"><FolderOpen aria-hidden className="size-5" />{t("cloud.tools.projects")}</Link>
        </header>
        <ul className="fm-tools">{EDITORS.map(([tool, kind, image]) => (
            <li key={tool} className="fm-tool">
                <Link to={`/${tool}`} className="flex flex-1 items-center gap-3 p-3 sm:gap-4 sm:p-4">
                    <img src={`/studio/${image}.webp`} alt="" className="size-16 shrink-0 object-contain sm:size-20" />
                    <span className="min-w-0 flex-1"><strong>{t(`cloud.tools.names.${tool}`)}</strong>
                        <span className="fm-quiet fm-small mt-1 block">{t(`cloud.tools.what.${tool}`)}</span>
                    </span>
                    <ArrowRight className="size-5 shrink-0" aria-hidden />
                </Link>
                {resume(kind)}
            </li>
        ))}</ul>
        <section className="fm-stack">
            <h2>{t("cloud.tools.more")}</h2>
            <ul className="fm-list">
                {OTHERS.map(([tool, kind, Icon]) => <li key={tool} className="min-w-0">
                    <Link to={tool === "create" ? "/create?type=image" : `/${tool}`} className="fm-line group">
                        <Icon className="size-5 shrink-0" aria-hidden />
                        <span className="flex-1 py-2"><strong className="group-hover:underline">{t(`cloud.tools.names.${tool}`)}</strong>
                            <span className="fm-quiet fm-small block">{t(`cloud.tools.what.${tool}`)}</span>
                        </span>
                        <ChevronRight className="size-5 shrink-0" aria-hidden />
                    </Link>
                    {kind && resume(kind)}
                </li>)}
                {mayHaveCard() && <li><button type="button" className="fm-line group" onClick={openThisComputerSettings}>
                    <Cpu className="size-5 shrink-0" aria-hidden />
                    <span className="flex-1 py-2"><strong className="group-hover:underline">{t("cloud.thisComputer.title")}</strong>
                        <span className="fm-quiet fm-small block">{t("cloud.tools.what.computer")}</span>
                    </span>
                    <ChevronRight className="size-5 shrink-0" aria-hidden />
                </button></li>}
            </ul>
        </section>
        {!isOwnKeyMode() && <label className="fm-switch"><span>{t("cloud.tools.pin")}</span><input type="checkbox" checked={shown} onChange={({ target }) => showTools(target.checked)} /></label>}
    </div></div></div>;
}
