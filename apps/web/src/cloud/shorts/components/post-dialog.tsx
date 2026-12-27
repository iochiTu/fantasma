import { SOCIAL_LIMITS, type SocialAudience, type SocialOptions, type SocialPlatform, type SocialPostRequest, type SocialPostStatus } from "@fantasmai/contracts";
import { formatDuration } from "@fantasmai/i18n";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { ExternalLink, Loader2, Send, Unplug } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { CloudApiError } from "../../api";
import { PLATFORM_NAMES, UnsureError, accountOptions, connectAccount, disconnectAccount, postStatus, postVideo, refreshSocial, refusalOf } from "../../social";
import { readFile, useFile } from "../../stories/files";
import { problemMessage } from "../pipeline";
import { formatPublishText, type PublishItem, type PublishVideo } from "../publish";

const LINKS = {
    music: "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en", branded: "https://www.tiktok.com/legal/page/global/bc-policy/en",
    terms: "https://www.youtube.com/t/terms", privacy: "https://policies.google.com/privacy", access: "https://security.google.com/settings/security/permissions",
};
const link = (href: string) => <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground" />;
const ASK_EVERY_MS = 5000;

/** Posts one finished video to the user's own account. What TikTok and YouTube ask of such a window is in deploy/fly/README.md: keep it when changing this. */
export function PostDialog({ platform, item, video, connected, open, onClose }: { platform: SocialPlatform; item: PublishItem; video: PublishVideo; /** When the account was connected, if it is. */ connected?: string; open: boolean; onClose: () => void }) {
    const { t } = useTranslation("workbench"), [sending, setSending] = useState(false);
    // While it is on its way, only Cancel ends it.
    return <Dialog open={open} onOpenChange={(next) => { if (!next && !sending) onClose(); }}>
        <DialogContent className="workbench-dialog max-h-[92dvh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
                <DialogTitle>{t("cloud.social.title", { platform: PLATFORM_NAMES[platform] })}</DialogTitle>
                <DialogDescription>{t("cloud.social.passes", { platform: PLATFORM_NAMES[platform] })}</DialogDescription>
            </DialogHeader>
            {connected ? <Post key={`${platform} ${connected}`} platform={platform} item={item} video={video} onSending={setSending} onClose={onClose} /> : <Connect platform={platform} />}
        </DialogContent>
    </Dialog>;
}

function Connect({ platform }: { platform: SocialPlatform }) {
    const { t } = useTranslation(["workbench", "common"]), name = PLATFORM_NAMES[platform], [asked, setAsked] = useState(false), [problem, setProblem] = useState("");
    return <div className="flex flex-col items-start gap-3 text-sm">
        <p>{t("cloud.social.connectHint", { platform: name })}</p>
        <Button type="button" onClick={() => { setProblem(""); setAsked(true); void connectAccount(platform).catch((error: unknown) => { setAsked(false); setProblem(problemMessage(error, t("common:status.error"))); }); }}><ExternalLink className="size-4" aria-hidden />{t("cloud.social.connectButton", { platform: name })}</Button>
        {asked ? <p role="status" className="text-xs text-muted-foreground">{t("cloud.social.connecting")}</p> : null}
        {problem ? <p role="alert" className="text-destructive">{problem}</p> : null}
        {platform === "youtube" ? <p className="text-xs text-muted-foreground"><Trans t={t} i18nKey="cloud.social.youtubeData" components={{ terms: link(LINKS.terms), privacy: link(LINKS.privacy), access: link(LINKS.access) }} /></p> : null}
    </div>;
}

type Sent = { id: string; status: SocialPostStatus };

function Post({ platform, item, video, onSending, onClose }: { platform: SocialPlatform; item: PublishItem; video: PublishVideo; onSending: (sending: boolean) => void; onClose: () => void }) {
    const { t, i18n } = useTranslation(["workbench", "common"]), name = PLATFORM_NAMES[platform], { draft } = item;
    const [options, setOptions] = useState<SocialOptions>(), [problem, setProblem] = useState(""), [sending, setSending] = useState(false), [sent, setSent] = useState<Sent>();
    const [title, setTitle] = useState(draft.title.slice(0, SOCIAL_LIMITS.youtube.title)), withoutNote = { ...draft, discloseAi: false };
    // The platform has its own label for AI, so the note isn't written into the text.
    const [text, setText] = useState(() => (platform === "tiktok" ? formatPublishText(withoutNote, "") : formatPublishText({ ...withoutNote, title: "" }, "")));
    const [audience, setAudience] = useState<SocialAudience>(), [may, setMay] = useState({ comments: false, duets: false, stitches: false });
    const [commercial, setCommercial] = useState(false), [ownBrand, setOwnBrand] = useState(false), [paid, setPaid] = useState(false), [ai, setAi] = useState(draft.discloseAi), [kids, setKids] = useState<boolean>();
    const file = useFile(video.assetId), controller = useRef(new AbortController());
    const explain = (error: unknown) => {
        // They took the permission back on the platform: the window goes back to offering to connect.
        if (error instanceof CloudApiError && error.code === "SOCIAL_NOT_CONNECTED") void refreshSocial().catch(() => undefined);
        const refused = refusalOf(error);
        return refused ? t(`cloud.social.problems.${refused}`, { platform: name }) : error instanceof UnsureError ? t("cloud.social.unsure", { platform: name }) : problemMessage(error, t("common:status.error"));
    };

    // TikTok wants what the account allows asked afresh each time.
    useEffect(() => {
        const task = controller.current = new AbortController();
        void accountOptions(platform, task.signal).then(setOptions, (error: unknown) => { if (!task.signal.aborted) setProblem(explain(error)); });
        return () => task.abort();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [platform]);
    useEffect(() => { onSending(sending); return () => onSending(false); }, [sending, onSending]);
    useEffect(() => {
        if (sent?.status.state !== "processing") return;
        const { signal } = controller.current, timer = setTimeout(() => {
            // An answer that didn't come changes nothing: it is asked again.
            void postStatus(platform, sent.id, signal).catch(() => sent.status).then((status) => { if (!signal.aborted) setSent({ id: sent.id, status: { ...status } }); });
        }, ASK_EVERY_MS);
        return () => clearTimeout(timer);
    }, [sent, platform]);

    const isTikTok = platform === "tiktok", tooLong = options?.maxDurationSec !== undefined && video.durationSec > options.maxDurationSec, paidPost = commercial && paid;
    const audiences = options?.audiences.filter((value) => !(paidPost && value === "SELF_ONLY")) ?? [], chosen = audience && audiences.includes(audience) ? audience : undefined;
    const forbidden = !isTikTok && /[<>]/.test(title + text);
    const ready = Boolean(options && chosen && !tooLong && file) && (isTikTok ? !commercial || ownBrand || paid : Boolean(title.trim()) && kids !== undefined && !forbidden);

    const send = async () => {
        if (!ready || sending) return;
        const task = controller.current = new AbortController();
        setSending(true);
        setProblem("");
        try {
            const blob = await readFile(video.assetId, task.signal), base = { bytes: blob.size, durationSec: video.durationSec, madeWithAi: ai };
            const request = (isTikTok ? { platform, ...base, text, audience: chosen, ...may, ownBrand: commercial && ownBrand, paidPartnership: paidPost } : { platform, ...base, title, description: text, audience: chosen, madeForKids: kids }) as SocialPostRequest;
            const id = await postVideo(request, blob, task.signal);
            setSent({ id, status: { state: "processing" } });
        } catch (error) {
            if (!task.signal.aborted) setProblem(explain(error));
        } finally {
            setSending(false);
        }
    };

    if (sent) {
        const { state, url, problem: reason, audience: seenBy } = sent.status;
        return <div className="flex flex-col items-start gap-3 text-sm" role="status">
            {state === "processing" ? <p className="flex items-start gap-2"><Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" aria-hidden />{t("cloud.social.processing", { platform: name })}</p>
                : state === "posted" ? <p>{seenBy ? t("cloud.social.postedFor", { platform: name, audience: t(`cloud.social.audiences.${seenBy}`) }) : t("cloud.social.posted", { platform: name })}</p>
                    : <p className="text-destructive">{t(`cloud.social.problems.${reason ?? "other"}`, { platform: name })}</p>}
            <div className="flex flex-wrap gap-2">
                {url ? <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 font-medium hover:bg-accent"><ExternalLink className="size-3.5" aria-hidden />{t("cloud.social.see", { platform: name })}</a> : null}
                <Button type="button" size="sm" variant="secondary" onClick={onClose}>{t("common:actions.close")}</Button>
            </div>
        </div>;
    }
    if (!options) return problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden />{t("common:status.loading")}</p>;
    return <form className="flex min-w-0 flex-col gap-4 text-sm" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <div className="flex items-start gap-3">
            {file ? <video src={file.url} controls playsInline preload="metadata" className="max-h-52 w-28 shrink-0 rounded-md bg-black object-contain" /> : null}
            <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                <p className="max-w-full truncate font-medium">{t("cloud.social.postingAs", { name: options.account.name })}</p>
                <Button type="button" variant="link" size="sm" className="h-auto px-0 text-muted-foreground has-[>svg]:px-0" disabled={sending} onClick={() => void disconnectAccount(platform).catch((error: unknown) => setProblem(explain(error)))}><Unplug className="size-3.5" aria-hidden />{t("cloud.social.disconnect")}</Button>
                {options.privateOnly ? <p className="text-xs text-muted-foreground">{t("cloud.social.privateOnly", { platform: name })}</p> : null}
                {tooLong ? <p role="alert" className="text-xs text-destructive">{t("cloud.social.tooLong", { max: formatDuration(options.maxDurationSec!), length: formatDuration(video.durationSec) })}</p> : null}
            </div>
        </div>
        <fieldset disabled={sending} className="flex min-w-0 flex-col gap-4">
            {isTikTok ? null : <div className="flex flex-col gap-1.5"><Label htmlFor="post-title">{t("cloud.shorts.batch.fieldTitle")}</Label><Input id="post-title" required maxLength={SOCIAL_LIMITS.youtube.title} value={title} onChange={(event) => setTitle(event.target.value)} /></div>}
            <div className="flex flex-col gap-1.5">
                <Label htmlFor="post-text">{t(isTikTok ? "cloud.social.caption" : "cloud.shorts.batch.fieldDescription")}</Label>
                <Textarea id="post-text" rows={3} maxLength={isTikTok ? SOCIAL_LIMITS.tiktok.text : SOCIAL_LIMITS.youtube.description} value={text} onChange={(event) => setText(event.target.value)} />
                {forbidden ? <p role="alert" className="text-xs text-destructive">{t("cloud.social.noAngles")}</p> : null}
            </div>
            {/* Not chosen for the user: they say who sees it. */}
            <div className="flex flex-col gap-1.5">
                <Label htmlFor="post-audience">{t("cloud.social.audience")}</Label>
                <Select value={chosen ?? ""} onValueChange={(value) => setAudience(value as SocialAudience)}>
                    <SelectTrigger id="post-audience" className="w-full"><SelectValue placeholder={t("cloud.social.choose")} /></SelectTrigger>
                    <SelectContent>{audiences.map((value) => <SelectItem key={value} value={value}>{t(`cloud.social.audiences.${value}`)}</SelectItem>)}</SelectContent>
                </Select>
                {paidPost ? <p className="text-xs text-muted-foreground">{t("cloud.social.paidNotPrivate")}</p> : null}
            </div>
            {isTikTok ? <>
                <div role="group" aria-labelledby="post-may" className="flex flex-col gap-1.5">
                    <span id="post-may" className="font-medium">{t("cloud.social.may.title")}</span>
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                        {([["comments", options.commentsOff], ["duets", options.duetsOff], ["stitches", options.stitchesOff]] as const).map(([key, off]) => <label key={key} className={`flex items-center gap-2 ${off ? "opacity-50" : ""}`}>
                            <input type="checkbox" className="accent-primary" disabled={off} checked={may[key] && !off} onChange={(event) => setMay({ ...may, [key]: event.target.checked })} />{t(`cloud.social.may.${key}`)}
                        </label>)}
                    </div>
                </div>
                <div className="flex flex-col gap-2">
                    <Toggle id="post-commercial" checked={commercial} onChange={setCommercial} label={t("cloud.social.commercial")} hint={t("cloud.social.commercialHint")} />
                    {commercial ? <div className="flex flex-col gap-2 pl-3">
                        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-primary" checked={ownBrand} onChange={(event) => setOwnBrand(event.target.checked)} /><span>{t("cloud.social.ownBrand")}<span className="block text-xs text-muted-foreground">{t("cloud.social.ownBrandHint")}</span></span></label>
                        <label className={`flex items-start gap-2 ${options.privateOnly ? "opacity-50" : ""}`}><input type="checkbox" className="mt-1 accent-primary" disabled={options.privateOnly} checked={paid} onChange={(event) => setPaid(event.target.checked)} /><span>{t("cloud.social.paid")}<span className="block text-xs text-muted-foreground">{t("cloud.social.paidHint")}</span></span></label>
                        {ownBrand || paid ? null : <p className="text-xs text-muted-foreground">{t("cloud.social.commercialChoose")}</p>}
                    </div> : null}
                </div>
            </> : <div role="radiogroup" aria-labelledby="post-kids" className="flex flex-col gap-1.5">
                <span id="post-kids" className="font-medium">{t("cloud.social.kids")}</span>
                {([true, false] as const).map((value) => <label key={String(value)} className="flex items-center gap-2"><input type="radio" name="post-kids" className="accent-primary" checked={kids === value} onChange={() => setKids(value)} />{t(value ? "cloud.social.kidsYes" : "cloud.social.kidsNo")}</label>)}
            </div>}
            <Toggle id="post-ai" checked={ai} onChange={setAi} label={t("cloud.social.ai")} hint={t(isTikTok ? "cloud.social.aiTiktok" : "cloud.social.aiYoutube")} />
        </fieldset>
        <p className="text-xs text-muted-foreground">
            {isTikTok ? <Trans t={t} i18nKey={paidPost ? "cloud.social.agreeTiktokPaid" : "cloud.social.agreeTiktok"} components={{ music: link(LINKS.music), policy: link(LINKS.branded) }} />
                : <Trans t={t} i18nKey="cloud.social.agreeYoutube" components={{ terms: link(LINKS.terms) }} />}
        </p>
        {problem ? <p role="alert" className="text-destructive">{problem}</p> : null}
        <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!ready || sending}>{sending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}{t("cloud.social.post")}</Button>
            {sending ? <><Button type="button" variant="outline" onClick={() => controller.current.abort()}>{t("common:actions.cancel")}</Button><span role="status" className="text-xs text-muted-foreground">{t("cloud.social.sending")}</span></> : null}
        </div>
    </form>;
}

function Toggle({ id, checked, onChange, label, hint }: { id: string; checked: boolean; onChange: (checked: boolean) => void; label: string; hint: ReactNode }) {
    return <div className="flex items-start justify-between gap-3">
        <div><Label htmlFor={id}>{label}</Label><p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">{hint}</p></div>
        <Switch id={id} aria-describedby={`${id}-hint`} checked={checked} onCheckedChange={onChange} />
    </div>;
}
