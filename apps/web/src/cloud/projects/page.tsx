import { formatRelativeTime } from "@fantasmai/i18n";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { Captions, Clapperboard, Film, Maximize2, MessageSquare, MoreHorizontal, Plus, Scissors, Search, Video } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { BackupDialog } from "../backup";
import { LessonSlot } from "../learn/lesson";
import { AskDialog, type Question } from "../shorts/components/ask-dialog";
import { useFile } from "../stories/files";
import "../video/fm.css";
import { PROJECT_FILTERS, PROJECT_KINDS, canCopy, chosenProjects, onlyHere, type Project, type ProjectFilter, type ProjectKind } from "./merge";
import { copyToAccount, remove, rename, useProjects } from "./state";

const ICONS: Record<ProjectKind, typeof Film> = { video: Video, short: Film, story: Clapperboard, clips: Scissors, transcript: Captions, canvas: Maximize2, pictures: MessageSquare };
const itemClass = "flex min-h-11 cursor-pointer items-center rounded px-3 text-sm outline-none data-highlighted:bg-accent";

export function ProjectsRoute() {
    const { t } = useTranslation(["workbench", "common", "errors"]);
    const { projects, signedIn, accountRead, problem, again } = useProjects();
    const [params, setParams] = useSearchParams(), asked = PROJECT_FILTERS.find((one) => one === params.get("show"));
    const search = useRef<HTMLInputElement>(null);
    const [filter, setFilter] = useState<ProjectFilter>(asked ?? "all"), [kind, setKind] = useState<ProjectKind>(), [words, setWords] = useState("");
    const [backingUp, setBackingUp] = useState(false), [question, setQuestion] = useState<Question | null>(null), [busy, setBusy] = useState<string>();
    const shown = useMemo(() => projects && chosenProjects(projects, { filter, kind, words }), [projects, filter, kind, words]);
    const kinds = PROJECT_KINDS.filter((one) => projects?.some((project) => project.kind === one));
    const here = projects ? onlyHere(projects) : 0;
    const showAll = () => {
        setWords("");
        setKind(undefined);
        setFilter("all");
        if (asked) setParams({}, { replace: true });
        search.current?.focus();
    };

    const act = async (project: Project, work: () => Promise<unknown>, done?: string) => {
        setBusy(project.key);
        try {
            await work();
            if (done) toast.success(done, workbenchMessageOptions.success);
        } catch (error) {
            console.error("[projects]", error);
            toast.error(error instanceof Error && "status" in error && error.message ? error.message : t("errors:INTERNAL"), workbenchMessageOptions.error);
        } finally { setBusy(undefined); again(); }
    };
    const askDelete = (project: Project) => {
        const both = project.account && project.browser && project.parts.length > 1, title = project.title || t("cloud.projects.untitled");
        setQuestion({
            title: t("cloud.projects.delete.title", { title }),
            body: [...(project.versions > 1 ? [t("cloud.projects.delete.versions", { count: project.versions })] : []), t("cloud.projects.delete.body")].join(" "),
            actions: [
                ...(both ? [{ label: t("cloud.projects.delete.browser"), secondary: true, run: () => void act(project, () => remove(project, "browser")) }] : []),
                { label: t(both ? "cloud.projects.delete.both" : "common:actions.delete"), run: () => void act(project, () => remove(project, "everywhere")) },
            ],
        });
    };

    return <div className="h-full overflow-y-auto"><div className="fm fm-page"><div>
        <div className="fm-title"><h1>{t("cloud.projects.title")}</h1><LessonSlot screen="projects" /></div>
        {projects?.length ? <div className="fm-stack">
            <input ref={search} type="search" className="fm-field" value={words} placeholder={t("cloud.projects.search")} aria-label={t("cloud.projects.search")} onChange={({ target }) => setWords(target.value)} />
            <div className="fm-row fm-filters" role="group" aria-label={t("cloud.projects.show")}>
                {PROJECT_FILTERS.map((one) => <button key={one} type="button" className="fm-chip" aria-pressed={filter === one} onClick={() => setFilter(one)}>{t(`cloud.projects.filter.${one}`)}</button>)}
                {kinds.length > 1 ? <select className="fm-pick" aria-label={t("cloud.projects.kindLabel")} value={kind ?? ""} onChange={({ target }) => setKind(target.value ? target.value as ProjectKind : undefined)}>
                    <option value="">{t("cloud.projects.everything")}</option>
                    {kinds.map((one) => <option key={one} value={one}>{t(`cloud.projects.kinds.${one}`)}</option>)}
                </select> : null}
            </div>
        </div> : null}
        {here ? <div className="fm-row fm-note"><p>{t("cloud.projects.onlyHere", { count: here })}</p><button type="button" className="fm-link" onClick={() => setBackingUp(true)}>{t("cloud.projects.backUp", { count: here })}</button></div> : null}
        {problem && !accountRead ? <div role="alert" className="fm-row"><p className="fm-bad">{t("cloud.projects.accountUnread")}</p><button type="button" className="fm-b" onClick={again}>{t("cloud.video.tryAgain")}</button></div> : null}
        {!shown || (!projects?.length && !accountRead && !problem) ? <p role="status" className="fm-quiet">{t("cloud.projects.loading")}</p>
            : !projects?.length && !accountRead ? null
            : !projects?.length ? <div className="flex flex-col items-center py-6 text-center sm:py-14">
                <img src="/studio/first-project.webp" alt="" width={216} height={162} className="mb-5 w-44 sm:w-54" />
                <h2>{t("cloud.projects.empty")}</h2>
                <p className="fm-quiet mt-2 max-w-md text-balance">{t(signedIn ? "cloud.projects.emptyHint" : "cloud.tools.intro")}</p>
                <div className="fm-row mt-6 justify-center">
                    <Link to={signedIn ? "/" : "/tools"} className="fm-b" data-main><Plus className="size-5" aria-hidden />{t(signedIn ? "cloud.projects.write" : "cloud.tools.title")}</Link>
                    {signedIn ? <Link to="/recipes" className="fm-b">{t("cloud.box.examples")}</Link> : null}
                </div>
            </div>
                : !shown.length ? <div className="fm-stack justify-items-center py-8 text-center">
                    <Search className="fm-quiet size-7" aria-hidden />
                    <p role="status">{t("cloud.projects.noneFound")}</p>
                    <button type="button" className="fm-link" onClick={showAll}>{t("cloud.projects.reset")}</button>
                </div>
                    : <ul className="fm-list">{shown.map((project) => <Row key={`${project.parts[0]?.in}:${project.key}`} project={project} signedIn={signedIn} busy={busy === project.key}
                        onRename={(title) => void act(project, () => rename(project, title))} onDelete={() => askDelete(project)}
                        onCopy={() => void act(project, () => copyToAccount(project), t("cloud.projects.copied"))} />)}</ul>}
        <AskDialog question={question} onClose={() => setQuestion(null)} />
        <BackupDialog open={backingUp} onOpenChange={setBackingUp} />
    </div></div></div>;
}

function Row({ project, signedIn, busy, onRename, onDelete, onCopy }: { project: Project; signedIn: boolean; busy: boolean; onRename: (title: string) => void; onDelete: () => void; onCopy: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate(), [naming, setNaming] = useState<string>(), title = project.title || t("cloud.projects.untitled");
    const facts = [
        t(`cloud.projects.kind.${project.kind}`),
        ...(project.versions > 1 ? [t("cloud.projects.versions", { count: project.versions })] : []),
        ...(project.askedIn === undefined ? [] : [t("cloud.box.row.asked", { where: project.askedIn || t("cloud.video.yourAssistant") })]),
        ...(signedIn ? [t(project.account ? project.browser ? "cloud.projects.place.both" : "cloud.projects.place.account" : "cloud.projects.place.browser")] : []),
        formatRelativeTime(i18n.language, project.updatedAt),
    ];
    const save = () => { if (naming?.trim() && naming.trim() !== project.title) onRename(naming.trim()); setNaming(undefined); };
    if (naming !== undefined) return <li><form className="fm-row" style={{ padding: "10px 0" }} onSubmit={(event) => { event.preventDefault(); save(); }}>
        <input autoFocus className="fm-field" style={{ flex: "1 1 220px", width: "auto" }} maxLength={120} value={naming} aria-label={t("cloud.projects.name")} onChange={({ target }) => setNaming(target.value)} onKeyDown={(event) => { if (event.key === "Escape") setNaming(undefined); }} />
        <button type="submit" className="fm-b">{t("common:actions.save")}</button>
        <button type="button" className="fm-b" data-plain onClick={() => setNaming(undefined)}>{t("common:actions.cancel")}</button>
    </form></li>;
    return <li className="fm-project" aria-busy={busy || undefined}>
        <Link to={project.path} className="fm-item">
            <Cover project={project} />
            <span className="min-w-0 flex-1"><strong className="line-clamp-2">{title}</strong><span className="fm-quiet fm-small">{facts.join(" · ")}</span></span>
            {project.state ? <span className={project.state === "needs" || project.state === "plan" ? "fm-mark" : "fm-small"}>{t(`cloud.projects.state.${project.state}`)}</span> : null}
        </Link>
        <DropdownMenu.Root>
            <DropdownMenu.Trigger className="fm-more" disabled={busy} aria-label={t("cloud.projects.more", { title })}><MoreHorizontal className="size-5" aria-hidden /></DropdownMenu.Trigger>
            <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-44 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md">
                <DropdownMenu.Item className={itemClass} onSelect={() => navigate(project.path)}>{t("cloud.projects.open")}</DropdownMenu.Item>
                {project.editor ? <DropdownMenu.Item className={itemClass} onSelect={() => navigate(project.editor!)}>{t("cloud.projects.openCopy")}</DropdownMenu.Item> : null}
                <DropdownMenu.Item className={itemClass} onSelect={() => setNaming(project.title)}>{t("common:actions.rename")}</DropdownMenu.Item>
                {signedIn && canCopy(project) ? <DropdownMenu.Item className={itemClass} onSelect={onCopy}>{t("cloud.projects.copy")}</DropdownMenu.Item> : null}
                <DropdownMenu.Item className={`${itemClass} text-destructive`} onSelect={onDelete}>{t("common:actions.delete")}</DropdownMenu.Item>
            </DropdownMenu.Content></DropdownMenu.Portal>
        </DropdownMenu.Root>
    </li>;
}

export function Cover({ project: { cover, kind } }: { project: Project }) {
    const file = useFile(cover && "assetId" in cover ? cover.assetId : undefined), Icon = ICONS[kind];
    const url = cover && "url" in cover ? cover.url : file?.thumbnailUrl ?? (file?.kind === "image" ? file.url : undefined);
    return url ? <img className="fm-thumb" src={url} alt="" loading="lazy" draggable={false} /> : <span className="fm-thumb" aria-hidden><Icon className="size-5" /></span>;
}
