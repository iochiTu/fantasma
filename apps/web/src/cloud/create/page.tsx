import type { FeedItem, VideoSummary } from "@fantasmai/contracts";
import { formatList, formatRelativeTime } from "@fantasmai/i18n";
import { Sheet, SheetContent, SheetTitle } from "@workbench/components/ui/sheet";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import HomePage from "@workbench/pages/home";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { isOwnKeyMode } from "../mode";
import { Cover } from "../projects/page";
import type { Project } from "../projects/merge";
import { useProjects } from "../projects/state";
import { useProgressText } from "../shell/making";
import { openedPaths } from "../shell/opened";
import "../shell/shell.css";
import { SHOWN_NEEDS, lately, today } from "../shell/state";
import { menuTold, useHandmade, useMenuTold } from "../shell/tools-shown";
import { FeedPanel } from "../shorts/components/feed-panel";
import { useFeed } from "../shorts/feed";
import { lookAtVideos, useVideos, videosApi } from "../video/api";
import "../video/fm.css";
import { CreateBox } from "./box";

/** `/`: the box, and on an ordinary day what waits, what is being made and what can be posted around it. With the user's own keys it is the workbench's Home. */
export function CreateRoute() {
    return isOwnKeyMode() ? <HomePage /> : <Create />;
}

const made = (video: VideoSummary) => `/made/${encodeURIComponent(video.storyId)}`;

function Create() {
    const { t } = useTranslation(["workbench", "errors"]);
    const videos = useVideos(true), { projects, accountRead } = useProjects(), [opened] = useState(openedPaths), [idea, setIdea] = useState<{ text: string }>();
    const { needs, making, ready } = useMemo(() => today(videos.data?.videos ?? [], Date.now()), [videos.data]);
    const recent = useMemo(() => (projects && accountRead ? lately(projects, opened, [...needs, ...making, ...ready]) : []), [projects, accountRead, opened, needs, making, ready]);
    const progress = useProgressText(), empty = Boolean(accountRead && videos.data && projects && !videos.data.videos.length && !projects.length);
    const notNow = async (video: VideoSummary) => {
        try { await videosApi.update(video.id, { marks: { ...video.marks, notNow: true } }); lookAtVideos(); } catch (error) {
            toast.error(error instanceof Error ? error.message : t("errors:INTERNAL"), workbenchMessageOptions.error);
        }
    };
    return <div className="h-full overflow-y-auto"><div className="fm fm-page"><div style={{ gap: 40 }}>
        <MenuNotice />
        {needs.length ? <Section title={t("cloud.today.needs")}>
            {needs.slice(0, SHOWN_NEEDS).map((video) => <div key={video.id} className="fm-need">
                <Strip video={video} />
                <p><strong className="block">{video.title}</strong>{t(video.status === "planned" ? "cloud.today.planned" : video.waitingFor === "pictures" ? "cloud.today.pictures" : "cloud.today.waiting")}</p>
                <Link to={made(video)} className="fm-b" data-main>{t(video.status === "planned" ? "cloud.box.look.plan" : "cloud.box.look.pictures")}</Link>
            </div>)}
            {needs.length > SHOWN_NEEDS ? <div><Link to="/projects?show=needs" className="fm-link">{t("cloud.today.more", { count: needs.length - SHOWN_NEEDS })}</Link></div> : null}
        </Section> : null}
        <CreateBox known={videos.data} problem={videos.problem} onRetry={videos.again} small={!empty} idea={idea} />
        {making.length ? <Section title={t("cloud.today.making")}><ul className="fm-list">{making.map((video) => <VideoRow key={video.id} video={video} state={progress(video)} />)}</ul></Section> : null}
        {ready.length ? <Section title={t("cloud.today.ready")}><ul className="fm-list">{ready.slice(0, SHOWN_NEEDS).map((video) => <VideoRow key={video.id} video={video}>
            <Link to={made(video)} className="fm-b">{t("cloud.today.watch")}</Link>
            <Link to={`${made(video)}?do=post`} className="fm-b">{t("cloud.video.postIt")}</Link>
            <button type="button" className="fm-b" data-plain onClick={() => void notNow(video)}>{t("cloud.today.notNow")}</button>
        </VideoRow>)}</ul></Section> : null}
        {recent.length ? <Section title={t("cloud.today.lately")}>
            <ul className="fm-list">{recent.map((project) => <li key={`${project.parts[0]?.in}:${project.key}`}><Lately project={project} /></li>)}</ul>
            <div><Link to="/projects" className="fm-link">{t("cloud.projects.all")}</Link></div>
        </Section> : null}
        <Ideas onUse={(text) => setIdea({ text })} />
    </div></div></div>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
    return <section className="fm-stack"><h2>{title}</h2>{children}</section>;
}

/** A video's first pictures as a small piece of film; the last ones are still empty while they are being made. */
function Strip({ video: { frames, made: done, coverUrl } }: { video: VideoSummary }) {
    const pictures = frames?.length ? frames.slice(0, 4) : coverUrl ? [coverUrl] : [];
    if (!pictures.some(Boolean)) return null;
    const places = Math.max(pictures.length, Math.min(4, done?.pictures[1] || 4));
    return <span className="fm-strip" aria-hidden>{Array.from({ length: places }, (_, index) => (pictures[index] ? <img key={index} src={pictures[index]} alt="" draggable={false} /> : <i key={index} />))}</span>;
}

function VideoRow({ video, state, children }: { video: VideoSummary; state?: string; children?: ReactNode }) {
    const { t, i18n } = useTranslation(["workbench"]);
    const facts = [...(state ? [state] : []), ...(video.askedIn === undefined ? [] : [t("cloud.box.row.asked", { where: video.askedIn || t("cloud.video.yourAssistant") })]), ...(state ? [] : [formatRelativeTime(i18n.language, video.updatedAt)])];
    return <li className="fm-row" style={{ padding: "12px 0" }}>
        <Link to={made(video)} className="fm-item" style={{ flex: "1 1 280px", padding: 0, minWidth: 0 }}><Strip video={video} />
            <span className="min-w-0 flex-1"><strong className="line-clamp-2">{video.title}</strong><span className="fm-quiet fm-small">{facts.join(" · ")}</span></span></Link>
        {children ? <div className="fm-row">{children}</div> : null}
    </li>;
}

function Lately({ project }: { project: Project }) {
    const { t, i18n } = useTranslation(["workbench"]);
    return <Link to={project.path} className="fm-item"><Cover project={project} />
        <span className="min-w-0 flex-1"><strong className="line-clamp-2">{project.title || t("cloud.projects.untitled")}</strong>
            <span className="fm-quiet fm-small">{[t(`cloud.projects.kind.${project.kind}`), formatRelativeTime(i18n.language, project.updatedAt)].join(" · ")}</span></span>
        {project.state ? <span className="fm-small">{t(`cloud.projects.state.${project.state}`)}</span> : null}
    </Link>;
}

/** What staff published, as a start for the box: three that say what a video could be about, and all of it in a sheet. */
function Ideas({ onUse }: { onUse: (text: string) => void }) {
    const { t } = useTranslation(["workbench"]);
    const [all, setAll] = useState(false), [filter, setFilter] = useState<Parameters<typeof FeedPanel>[0]["filter"]>(), feed = useFeed(true, all);
    const shown = (feed.items ?? []).filter(({ topic }) => topic).slice(0, 3);
    if (!feed.items?.length) return null;
    const use = (text: string) => { setAll(false); onUse(text); };
    const about = ({ summary, topic }: FeedItem) => summary || topic;
    return <Section title={t("cloud.today.ideas")}>
        {shown.length ? <ul className="fm-ideas">{shown.map((item) => <li key={item.id}><strong className="line-clamp-2">{item.title}</strong><p className="fm-small line-clamp-3">{about(item)}</p>
            <div><button type="button" className="fm-link" aria-label={`${t("cloud.today.use")}: ${item.title}`} onClick={() => use(item.topic)}>{t("cloud.today.use")}</button></div></li>)}</ul> : null}
        <div><button type="button" className="fm-link" onClick={() => setAll(true)}>{t("cloud.today.allIdeas")}</button></div>
        <Sheet open={all} onOpenChange={setAll}><SheetContent aria-describedby={undefined}>
            <SheetTitle className="sr-only">{t("cloud.shorts.feed.title")}</SheetTitle>
            {/* The panel scrolls, not the sheet, so its close button stays in place. */}
            <div className="min-h-0 flex-1 overflow-y-auto"><FeedPanel feed={feed} busy={false} filter={filter} onFilter={setFilter} onPick={use} /></div>
        </SheetContent></Sheet>
    </Section>;
}

/** Said once to those who knew the menu before: where their work and the editors are now. */
function MenuNotice() {
    const { t, i18n } = useTranslation(["workbench"]);
    const told = useMenuTold(), work = useHandmade();
    const counts = work ? (Object.entries(work) as [keyof typeof work, number][]).filter(([, count]) => count) : undefined;
    // Nobody who made nothing here has anything to look for.
    useEffect(() => { if (!told && counts && !counts.length) menuTold(); }, [told, counts]);
    if (told || !counts?.length) return null;
    const what = formatList(i18n.language, counts.map(([kind, count]) => t(`cloud.menuNotice.${kind}`, { count })));
    return <div role="status" className="fm-row fm-note"><p>{t("cloud.menuNotice.text", { what })}</p>
        <Link to="/tools" className="fm-link" onClick={menuTold}>{t("cloud.menuNotice.show")}</Link><button type="button" className="fm-link" onClick={menuTold}>{t("cloud.menuNotice.ok")}</button></div>;
}
