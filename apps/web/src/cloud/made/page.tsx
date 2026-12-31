import { MAX_CLIP_SEC, UPLOAD_VIDEO_MAX_BYTES, assetResponseSchema, generationJobResponseSchema, madeIdSchema, storyResponseSchema, type Asset } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ArrowLeft, CheckCircle2, Clapperboard, Cloud, Download, ExternalLink, FileVideo, FolderOpen, FolderPlus, Loader2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CloudApiError, cloudJson } from "../api";
import { isOwnKeyMode, switchWebMode } from "../mode";
import { recipesPath } from "../recipes/address";
import { ReportContentButton } from "../report";
import { pullStoryFromCloud } from "../stories/cloud-sync";
import { copyFile, downloadAsset } from "../stories/import";
import { readStories, whenFilesLoaded } from "../stories/local-store";
import { videosApi } from "../video/api";
import { VideoPage } from "../video/page";
import { fileName, linksUntil, madeOfAsset, madeOfJob, madeOfStory, type Made } from "./made";

/** Looks again this often while something is made, and for a story without a video, which may still get one. */
const MAKING_MS = 5_000;
const WAITING_MS = 30_000;

async function load(id: string, signal: AbortSignal): Promise<Made> {
    const at = encodeURIComponent(id);
    if (id.startsWith("job_")) return madeOfJob((await cloudJson(`/v1/generations/${at}`, generationJobResponseSchema, { signal })).job);
    if (id.startsWith("st_")) return madeOfStory((await cloudJson(`/v1/stories/${at}`, storyResponseSchema, { signal })).story, Date.now());
    return madeOfAsset((await cloudJson(`/v1/assets/${at}`, assetResponseSchema, { signal })).asset);
}

/**
 * `/made/<id>`: what an assistant made in the account, behind the link it gives the user (madeAddress in contracts): a file, a job's results, or a
 * story with its finished video. The files stay on the server; "Save to Assets" copies one into this browser.
 */
export function MadeRoute() {
    const { id = "" } = useParams<{ id: string }>();
    const [finished, setFinished] = useState(false);
    // A story that is a whole video has its own page. One made step by step, or somebody else's address, has none by that id.
    const plain = <MadePage id={id} onFinish={() => setFinished(true)} />;
    return !isOwnKeyMode() && id.startsWith("st_") && madeIdSchema.safeParse(id).success ? <div key={id} className="h-full overflow-y-auto">{/* Another video begins at its top. */}<VideoPage key={`${id}${finished}`} id={id} fallback={plain} /></div> : plain;
}

function MadePage({ id, onFinish }: { id: string; onFinish: () => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const { state } = useLocation();
    return <div className="studio-surface h-full overflow-y-auto">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 sm:p-6">
            {state?.fromLibrary ? <Link className="inline-flex min-h-11 items-center gap-2 self-start hover:underline" to="/assets?place=account" replace><ArrowLeft aria-hidden className="size-4" />{t("nav.assets")}</Link> : null}
            {isOwnKeyMode() ? <>
                <h1 className="studio-title">{t("cloud.made.title")}</h1>
                <p className="max-w-prose text-sm text-muted-foreground">{t("cloud.made.ownKey")}</p>
                <div><Button type="button" onClick={() => switchWebMode("cloud")}><Cloud className="size-4" aria-hidden />{t("cloud.ownKey.switchToCloud")}</Button></div>
            </> : id === "upload" ? <ReferenceUpload /> : <Result key={id} id={id} onFinish={onFinish} />}
        </div>
    </div>;
}

/** A chat connector may not have access to the phone's files. The user picks and approves one MP4 here. */
function ReferenceUpload() {
    const { t } = useTranslation(["workbench", "common"]);
    const [params] = useSearchParams();
    const fromRecipe = params.get("from") === "recipe";
    const picker = useRef<HTMLInputElement>(null);
    const [file, setFile] = useState<File>();
    const [preview, setPreview] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [saved, setSaved] = useState<Asset>();
    useEffect(() => {
        if (!file) return;
        const url = URL.createObjectURL(file);
        setPreview(url);
        return () => URL.revokeObjectURL(url);
    }, [file]);

    const upload = async () => {
        if (!file || busy) return;
        setBusy(true);
        setError(undefined);
        try {
            const { asset } = await cloudJson("/v1/assets/video", assetResponseSchema, {
                method: "POST", body: file, headers: { "Content-Type": "video/mp4", "X-File-Name": encodeURIComponent(file.name) },
            });
            setSaved(asset);
        } catch (problem) {
            setError(problem instanceof CloudApiError ? problem.message : t("common:status.error"));
        } finally {
            setBusy(false);
        }
    };

    return <section className="mx-auto flex w-full max-w-md flex-col gap-4 py-6 sm:py-12">
        {fromRecipe && !saved && <Link to={recipesPath("one-like-another")} replace className="inline-flex min-h-11 items-center gap-2 self-start text-sm hover:underline">
            <ArrowLeft aria-hidden className="size-4" />{t("cloud.recipes.returnToRecipe")}
        </Link>}
        {saved ? <CheckCircle2 className="size-8 text-primary" aria-hidden /> : <FileVideo className="size-8 text-primary" aria-hidden />}
        <h1 className="studio-title">{t("cloud.made.uploadTitle")}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground" role="status">
            {saved ? t(fromRecipe ? "cloud.recipes.uploadDone" : "cloud.made.uploadDone") : t("cloud.made.uploadHelp", { minutes: MAX_CLIP_SEC / 60, mb: UPLOAD_VIDEO_MAX_BYTES / 1024 ** 2 })}
        </p>
        {preview && <video className="max-h-[42dvh] w-full rounded-xl bg-muted" src={preview} controls playsInline preload="metadata" />}
        {file && <p className="break-all text-sm font-medium">{file.name}</p>}
        {saved ? <>
            {fromRecipe && <Button asChild className="min-h-12">
                <Link to={recipesPath("one-like-another")} state={{ referenceFile: saved.prompt ?? file?.name }} replace>{t("cloud.recipes.returnToRecipe")}</Link>
            </Button>}
            <Button asChild variant="outline"><Link to={`/made/${saved.id}`}>{t("cloud.made.openFile")}</Link></Button>
        </> : <>
            <input ref={picker} hidden type="file" accept="video/mp4,.mp4" onChange={event => {
                const selected = event.target.files?.[0];
                if (selected) { setFile(selected); setError(undefined); }
                event.target.value = "";
            }} />
            <Button disabled={busy} variant={file ? "outline" : "default"} className="h-12" onClick={() => picker.current?.click()}>
                <FolderOpen aria-hidden />{t("cloud.made.chooseVideo")}
            </Button>
            {file && <Button className="h-12" disabled={busy || file.size > UPLOAD_VIDEO_MAX_BYTES} onClick={() => void upload()}>
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}
                {t(busy ? "cloud.made.uploading" : "cloud.made.uploadVideo")}
            </Button>}
            {file && file.size > UPLOAD_VIDEO_MAX_BYTES && <p role="alert" className="text-sm text-destructive">{t("cloud.made.tooLarge")}</p>}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </>}
    </section>;
}

function Result({ id, onFinish }: { id: string; onFinish: () => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const { state } = useLocation();
    const valid = madeIdSchema.safeParse(id).success;
    const [made, setMade] = useState<Made>();
    const [missing, setMissing] = useState(!valid);
    const [problem, setProblem] = useState<string>();
    const [round, setRound] = useState(0);
    const renewed = useRef(0);

    useEffect(() => {
        if (!valid) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const next = (ms: number | undefined) => { if (ms !== undefined && !controller.signal.aborted) timer = setTimeout(() => document.hidden ? next(ms) : void look(), ms); };
        const look = async () => {
            try {
                const found = await load(id, controller.signal);
                // The files keep the links they have, so that nothing that plays starts again.
                setMade((before) => ({ ...found, files: found.files.map((file) => keepLink(before?.files, file)), pictures: found.pictures.map((file) => keepLink(before?.pictures, file)) }));
                setProblem(undefined);
                next(found.making ? MAKING_MS : found.note === "noVideo" ? WAITING_MS : undefined);
            } catch (error) {
                if (controller.signal.aborted) return;
                if (error instanceof CloudApiError && error.code === "NOT_FOUND") return setMissing(true);
                setProblem(error instanceof Error ? error.message : t("common:status.error"));
                next(WAITING_MS);
            }
        };
        void look();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [id, valid, round, t]);

    /** A link that ran out while the page was open: asks for new ones, but not again and again for a file that is broken. */
    const renew = useCallback(() => {
        if (Date.now() - renewed.current < 60_000) return;
        renewed.current = Date.now();
        setRound((count) => count + 1);
    }, []);

    if (missing) return <Missing />;
    if (!made) return problem ? <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-sm text-destructive">{problem}</p>
        <Button type="button" variant="outline" onClick={() => setRound((count) => count + 1)}>{t("common:actions.retry")}</Button>
    </div> : <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden />{t("cloud.made.loading")}</p>;

    return <>
        <header className="flex flex-col gap-1">
            <h1 className="studio-title">{made.title || t(state?.fromLibrary ? "cloud.library.account" : "cloud.made.title")}</h1>
            {state?.fromLibrary ? null : <p className="text-sm text-muted-foreground">{t("cloud.made.askAssistant")}</p>}
        </header>
        {made.note ? <p role="status" className="flex items-center gap-2 text-sm">
            {made.note === "making" ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : null}{t(`cloud.made.${made.note}`)}
        </p> : null}
        {made.note === "onDevice" ? <div><Button variant="outline" asChild><Link to="/assets"><FolderOpen className="size-4" aria-hidden />{t("cloud.made.openAssets")}</Link></Button></div> : null}
        {made.files.length ? <ul className={made.files.length > 1 ? "grid gap-5 sm:grid-cols-2" : "flex flex-col gap-5"}>
            {made.files.map((file, index) => <li key={file.id}><FileView asset={file} number={index + 1} title={made.title} onBroken={renew} /></li>)}
        </ul> : null}
        {made.storyId && made.finish ? <FinishStory storyId={made.storyId} onFinish={onFinish} /> : null}
        {made.storyId && !made.making ? <div><OpenStory storyId={made.storyId} /></div> : null}
        {made.pictures.length ? <section className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold">{t("cloud.made.pictures")}</h2>
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {made.pictures.map((picture, index) => <li key={`${picture.id}-${index}`}>
                    <Link to={`/made/${picture.id}`} aria-label={t("cloud.made.image", { number: index + 1 })}>
                        <img src={picture.thumbnailUrl ?? picture.url} alt={t("cloud.made.image", { number: index + 1 })} loading="lazy" draggable={false} onError={renew} className="w-full rounded-md bg-muted object-cover" />
                    </Link>
                </li>)}
            </ul>
        </section> : null}
    </>;
}

/** A story made step by step, on the phone say: Fantasmai can make what is missing, for one price that is shown first. */
function FinishStory({ storyId, onFinish }: { storyId: string; onFinish: () => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string>();
    const finish = async () => {
        setBusy(true);
        setProblem(undefined);
        try { await videosApi.finish(storyId); onFinish(); } catch (error) { setProblem(error instanceof Error && error.message ? error.message : t("common:status.error")); setBusy(false); }
    };
    return <section className="flex flex-col items-start gap-3 rounded-lg border p-4">
        <p className="max-w-prose text-sm">{t("cloud.made.finishText")}</p>
        {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
        <Button type="button" disabled={busy} onClick={() => void finish()}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}{t("cloud.made.finish")}</Button>
    </section>;
}

/** The file as it was read before while its links still work for a minute, or `now`. */
function keepLink(before: Asset[] | undefined, now: Asset): Asset {
    const known = before?.find(({ id }) => id === now.id);
    return known && linksUntil({ files: [known], pictures: [] }) - Date.now() > 60_000 ? known : now;
}

function Missing() {
    const { t } = useTranslation(["workbench"]);
    const [email, setEmail] = useState<string>();
    useEffect(() => { void import("../auth").then(({ currentSession }) => currentSession()).then((session) => setEmail(session?.user.email), () => undefined); }, []);
    return <>
        <h1 className="studio-title">{t("cloud.made.title")}</h1>
        <p className="max-w-prose text-sm text-muted-foreground">{t("cloud.made.missing")}{email ? ` ${t("cloud.made.missingHint", { email })}` : ""}</p>
    </>;
}

function FileView({ asset, number, title, onBroken }: { asset: Asset; number: number; title?: string; onBroken: () => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const [busy, setBusy] = useState<"download" | "save">();
    const [saved, setSaved] = useState(false);
    const label = asset.prompt || title || t("cloud.made.image", { number });
    const act = async (what: "download" | "save", work: () => Promise<void>) => {
        setBusy(what);
        try { await work(); } catch (error) {
            console.warn("[made]", what, error);
            toast.error(error instanceof CloudApiError ? error.message : t("cloud.made.actionFailed"), workbenchMessageOptions.error);
        } finally { setBusy(undefined); }
    };
    const download = () => act("download", async () => {
        const url = URL.createObjectURL(await downloadAsset(asset)), link = document.createElement("a");
        link.href = url;
        link.download = fileName(asset, title);
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });
    const save = () => act("save", async () => { await whenFilesLoaded(); await copyFile(asset); setSaved(true); toast.success(t("cloud.made.saved"), workbenchMessageOptions.success); });
    return <figure className="flex flex-col gap-3">
        {asset.kind === "image" ? <img src={asset.url} alt={label} onError={onBroken} className="max-h-[70vh] max-w-full self-start rounded-lg bg-muted object-contain" />
            : asset.kind === "video" ? <video src={asset.url} poster={asset.thumbnailUrl} controls playsInline preload="metadata" aria-label={label} onError={onBroken} className="max-h-[70vh] w-full rounded-lg bg-black" />
                : <audio src={asset.url} controls preload="metadata" aria-label={label} onError={onBroken} className="w-full" />}
        <figcaption className="flex flex-col gap-3">
            {asset.prompt && asset.prompt !== title ? <p className="line-clamp-3 text-sm text-muted-foreground">{asset.prompt}</p> : null}
            {asset.durationSec ? <p className="text-xs text-muted-foreground">{formatDuration(asset.durationSec)}</p> : null}
            <div className="flex flex-wrap items-center gap-2">
                <Button type="button" disabled={Boolean(busy)} onClick={() => void download()}>{busy === "download" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />}{t("cloud.made.download")}</Button>
                <Button variant="outline" asChild><a href={asset.url} target="_blank" rel="noreferrer"><ExternalLink className="size-4" aria-hidden />{t("cloud.made.openFile")}</a></Button>
                <Button type="button" variant="outline" disabled={Boolean(busy) || saved} onClick={() => void save()}>{busy === "save" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FolderPlus className="size-4" aria-hidden />}{t(saved ? "cloud.made.saved" : "cloud.made.save")}</Button>
                <ReportContentButton assetId={asset.id} />
            </div>
        </figcaption>
    </figure>;
}

/** Opens the story's copy in this browser, or makes one. A copy that is there stays as it is: the user may have changed it (Stories offers to bring the newest). */
function OpenStory({ storyId }: { storyId: string }) {
    const { t } = useTranslation(["workbench"]);
    const navigate = useNavigate();
    const [busy, setBusy] = useState(false);
    const open = async () => {
        setBusy(true);
        try {
            const known = (await readStories()).find(({ importedFrom }) => importedFrom === storyId);
            navigate(`/stories/${encodeURIComponent(known?.id ?? (await pullStoryFromCloud(storyId)).id)}`);
        } catch (error) {
            toast.error(error instanceof CloudApiError ? error.message : t("cloud.made.actionFailed"), workbenchMessageOptions.error);
            setBusy(false);
        }
    };
    return <Button type="button" variant="outline" disabled={busy} onClick={() => void open()}>
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Clapperboard className="size-4" aria-hidden />}{t(busy ? "cloud.made.openingStory" : "cloud.made.openStory")}
    </Button>;
}
