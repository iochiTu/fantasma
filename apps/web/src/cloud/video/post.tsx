import type { Asset, Video, VideoPlatform, VideoPost } from "@fantasmai/contracts";
import { VIDEO_PLATFORMS } from "@fantasmai/contracts";
import { formatDate } from "@fantasmai/i18n";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { ArrowLeft, Copy, Download, ExternalLink, LoaderCircle, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { copyText } from "../clipboard";
import { LessonSlot } from "../learn/lesson";
import { fileName } from "../made/made";
import { PLATFORM_PRESETS, draftPublishCopy, resolveShortTextModel, sharesIntoApps, triggerBlobDownload } from "../shorts/publish";
import { downloadAsset } from "../stories/import";
import { videosApi } from "./api";
import { postText } from "./post-text";

export const PLATFORM_NAMES: Record<VideoPlatform, string> = { tiktok: "TikTok", youtube: "YouTube", instagram: "Instagram", x: "X" };

const firstPost = ({ title, marks }: Video): VideoPost => marks.post ?? { title: title.slice(0, 100), description: "", tags: "", sayAi: true };

/** Downloads one of a video's files, the video itself or its cover. `failed`: what is said when that doesn't work. */
function SaveFile({ file, title, main, label, failed }: { file: Asset; title: string; main?: boolean; label: string; failed: string }) {
    const { t } = useTranslation(["workbench"]);
    const [busy, setBusy] = useState(false);
    const save = async () => {
        setBusy(true);
        try {
            const name = fileName(file, title);
            triggerBlobDownload(await downloadAsset(file), name);
            toast.success(t("cloud.video.downloadStarted", { name }), workbenchMessageOptions.success);
        } catch (error) {
            console.warn("[video] save", error);
            toast.error(failed, workbenchMessageOptions.error);
        } finally { setBusy(false); }
    };
    return <button type="button" className="fm-b" data-main={main || undefined} disabled={busy} onClick={() => void save()}>
        {busy ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <Download className="size-5" aria-hidden />}
        {busy ? t("cloud.video.saving") : label}
    </button>;
}

export function SaveVideo({ video, main, label }: { video: Video; main?: boolean; label?: string }) {
    const { t } = useTranslation(["workbench"]);
    return <SaveFile file={video.file!} title={video.title} main={main} label={label ?? t("cloud.video.saveVideo")} failed={t("cloud.video.downloadFailed")} />;
}

export function SaveCover({ cover, title, main }: { cover: Asset; title: string; main?: boolean }) {
    const { t } = useTranslation(["workbench"]);
    return <SaveFile file={cover} title={title} main={main} label={t("cloud.cover.save")} failed={t("cloud.cover.saveFailed")} />;
}

/** Posting by hand, step by step: the user always presses post, on the platform itself. */
export function PostPanel({ video, onChanged, onBack }: { video: Video; onChanged: (video: Video) => void; onBack: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "errors"]);
    const config = useConfigStore((state) => state.config);
    const { textModel } = resolveShortTextModel(config, false);
    const [platform, setPlatform] = useState<VideoPlatform>(video.aspectRatio === "16:9" ? "youtube" : "tiktok");
    const [post, setPost] = useState(() => firstPost(video));
    const [writing, setWriting] = useState(false), [sharing, setSharing] = useState(false), [marking, setMarking] = useState(false);
    const [problem, setProblem] = useState<string>();
    const task = useRef<AbortController>(undefined);
    useEffect(() => () => task.current?.abort(), []);
    const shares = sharesIntoApps(), text = postText(post, t("cloud.shorts.batch.aiDisclosureText")), posted = video.marks.posted ?? [];

    const problemOf = (error: unknown) => setProblem(error instanceof Error && error.message ? error.message : t("errors:INTERNAL"));
    /** Kept with the video, so that it is there on the next device. */
    const keep = (next: VideoPost) => {
        if (JSON.stringify(next) === JSON.stringify(firstPost(video))) return;
        void videosApi.update(video.id, { marks: { post: next } }).then(onChanged, problemOf);
    };
    const write = async () => {
        if (!textModel) return;
        const controller = task.current = new AbortController();
        setWriting(true);
        setProblem(undefined);
        try {
            const lines = video.shots.flatMap(({ line }) => line ?? []);
            const made = await draftPublishCopy({ locale: video.language, about: { aspectRatio: video.aspectRatio, title: video.title, topic: video.brief, captions: lines } }, platform, textModel, controller.signal);
            if (!made) return setProblem(t("cloud.shorts.batch.invalidCopy"));
            const { by: _by, ...own } = post, next = { ...own, title: made.title, description: made.description, tags: made.hashtags };
            setPost(next);
            keep(next);
        } catch (error) {
            if (!controller.signal.aborted) problemOf(error);
        } finally { setWriting(false); }
    };
    const share = async () => {
        setSharing(true);
        let file: File | undefined;
        try {
            const blob = await downloadAsset(video.file!);
            file = new File([blob], fileName(video.file!, video.title), { type: blob.type || "video/mp4" });
            if (navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: post.title, text });
            else {
                triggerBlobDownload(file, file.name);
                toast.info(t("cloud.video.post.notShared"), workbenchMessageOptions.info);
            }
        } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") return;
            // Downloading took longer than a press counts for, or the browser shares no files this large.
            if (!file) return setProblem(t("cloud.video.downloadFailed"));
            triggerBlobDownload(file, file.name);
            toast.info(t("cloud.video.post.notShared"), workbenchMessageOptions.info);
        } finally { setSharing(false); }
    };
    const markPosted = async () => {
        setMarking(true);
        try { onChanged(await videosApi.update(video.id, { marks: { posted: [...posted, { platform, at: new Date().toISOString() }].slice(-40) } })); } catch (error) { problemOf(error); } finally { setMarking(false); }
    };
    const field = (key: "title" | "description" | "tags") => ({ value: post[key], onChange: ({ target }: { target: { value: string } }) => setPost(({ by: _by, ...own }) => ({ ...own, [key]: target.value })), onBlur: () => keep(post) });

    return <section className="fm-panel scroll-mt-4" aria-labelledby="post-title">
        <div>
            <div className="fm-title"><h2 id="post-title" tabIndex={-1}>{t("cloud.video.post.title")}</h2><LessonSlot screen="post" /></div>
            <p>{t("cloud.video.post.you")}</p>
            <button type="button" className="fm-link fm-small gap-2" onClick={onBack}><ArrowLeft className="size-4" aria-hidden />{t("cloud.video.post.back")}</button>
        </div>
        <fieldset className="fm-stack">
            <legend className="mb-2 font-semibold">{t("cloud.video.post.where")}</legend>
            <div className="fm-row">{VIDEO_PLATFORMS.map((item) => <label key={item} className="fm-tick"><input type="radio" name="platform" checked={platform === item} onChange={() => setPlatform(item)} />{PLATFORM_NAMES[item]}</label>)}</div>
        </fieldset>
        {post.by === undefined ? null : <p className="fm-quiet">{t("cloud.video.post.by", { name: post.by || t("cloud.video.yourAssistant") })}</p>}
        <label className="fm-label">{t("cloud.video.post.name")}<input className="fm-field" maxLength={100} {...field("title")} /></label>
        <label className="fm-label">{t("cloud.video.post.text")}<textarea className="fm-field" rows={3} maxLength={2200} {...field("description")} /></label>
        <label className="fm-label">{t("cloud.video.post.tags")}<input className="fm-field" maxLength={200} {...field("tags")} /></label>
        {textModel ? <div><button type="button" className="fm-b" disabled={writing} onClick={() => void write()}>{t(writing ? "cloud.video.post.writing" : "cloud.video.post.write")}</button></div> : null}
        <label className="fm-tick"><input type="checkbox" checked={post.sayAi} onChange={({ target }) => { const next = { ...post, sayAi: target.checked }; setPost(next); keep(next); }} />{t("cloud.video.post.sayAi")}</label>
        {video.kind === "ad" ? <p className="fm-small">{t("cloud.video.post.selling")}</p> : null}
        {problem ? <p role="alert" className="fm-bad">{problem}</p> : null}
        <ol className="fm-steps">
            <li>{shares ? <button type="button" className="fm-b" disabled={sharing} onClick={() => void share()}><Share2 className="size-4" aria-hidden />{t(sharing ? "cloud.video.saving" : "cloud.video.post.share")}</button> : <SaveVideo video={video} label={t("cloud.video.post.save")} />}</li>
            {video.cover ? <li><SaveCover cover={video.cover} title={video.title} /></li> : null}
            <li><button type="button" className="fm-b" disabled={!text} onClick={() => void copyText(text).then((done) => { if (done) toast.success(t("cloud.video.copied"), workbenchMessageOptions.success); })}><Copy className="size-4" aria-hidden />{t("cloud.video.post.copy")}</button></li>
            <li><a className="fm-b" href={PLATFORM_PRESETS[platform].uploadUrl} target="_blank" rel="noreferrer">{t("cloud.video.post.open", { platform: PLATFORM_NAMES[platform] })}<ExternalLink className="size-4" aria-hidden /></a></li>
        </ol>
        <div className="fm-row"><button type="button" className="fm-b" data-main disabled={marking} onClick={() => void markPosted()}>{t("cloud.video.post.done")}</button>
            <button type="button" className="fm-b" data-plain onClick={onBack}>{t("cloud.video.post.back")}</button>
        </div>
        {posted.length ? <ul>{posted.map(({ platform: where, at }, index) => <li key={`${at}-${index}`}>{t("cloud.video.post.posted", { platform: PLATFORM_NAMES[where], time: formatDate(i18n.language, at) })}</li>)}</ul> : null}
        <p className="fm-quiet fm-small">{t("cloud.video.post.rules")}</p>
    </section>;
}
