import type { SocialAudience, SocialOptions, SocialPostRequest, SocialPostStatus, SocialProblem } from "@fantasmai/contracts";
import type { FetchLike } from "@fantasmai/model-gateway";

/** What a platform gives to act for a user. Kept encrypted, never sent to the client or logged. */
export type SocialTokens = { access: string; accessExpiresAt: number; refresh?: string };
/** Where the video's bytes go. Travels to the client and back, sealed. */
export type SocialUpload = { url: string; id?: string };

/** The platform said no. `reconnect`: the user took the permission back, or it ran out. */
export class SocialRefusal extends Error {
    constructor(readonly problem: SocialProblem, readonly detail: string, readonly reconnect = false) {
        super(detail);
    }
}

export interface SocialAdapter {
    authorizeUrl(options: { redirectUri: string; state: string }): string;
    /** Trades the code for tokens. */
    connect(options: { code: string; redirectUri: string }): Promise<SocialTokens>;
    refresh(tokens: SocialTokens): Promise<SocialTokens>;
    revoke(tokens: SocialTokens): Promise<void>;
    options(access: string): Promise<Omit<SocialOptions, "account"> & { name: string }>;
    start(access: string, post: SocialPostRequest): Promise<SocialUpload>;
    /** Sends one piece; the last one's answer has the post's id where the platform only gives it then. */
    send(upload: SocialUpload, piece: Uint8Array<ArrayBuffer>, range: { from: number; total: number }): Promise<{ id?: string }>;
    status(access: string, id: string): Promise<SocialPostStatus>;
}

const REQUEST_TIMEOUT_MS = 20_000;
/** A piece of 8 to 16 MB, on a slow day. */
const UPLOAD_TIMEOUT_MS = 180_000;
/** Answers for a token a little before it ends, so it doesn't run out on the way. */
const EARLY_MS = 60_000;
type Json = Record<string, any>;

const expiry = (now: number, seconds: unknown) => now + Math.max(0, Number(seconds) || 0) * 1000 - EARLY_MS;
const form = (fields: Record<string, string>): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
const post = (access: string, body: unknown): RequestInit => ({ method: "POST", headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify(body) });
const contentRange = (piece: Uint8Array, { from, total }: { from: number; total: number }) => ({ "Content-Type": "video/mp4", "Content-Range": `bytes ${from}-${from + piece.byteLength - 1}/${total}` });

/** TikTok's Login Kit and Content Posting API (developers.tiktok.com/doc/content-posting-api-reference-direct-post). */
export function tiktok({ clientKey, clientSecret, audited, fetch, now, endpoints: { login, api } = { login: "https://www.tiktok.com", api: "https://open.tiktokapis.com" } }: {
    clientKey: string; clientSecret: string;
    /** TikTok has reviewed the app: until then it only takes posts nobody else can see. */
    audited: boolean;
    fetch: FetchLike; now: () => number; endpoints?: { login: string; api: string };
}): SocialAdapter {
    const PROBLEMS: Record<string, SocialProblem> = {
        unaudited_client_can_only_post_to_private_accounts: "privateAccountNeeded", reached_active_user_cap: "appLimit",
        spam_risk_too_many_posts: "tooManyPosts", spam_risk_too_many_pending_share: "tooManyPosts", rate_limit_exceeded: "tooManyPosts",
        spam_risk_user_banned_from_posting: "rules", spam_risk: "rules", scope_not_authorized: "notAllowed", privacy_level_option_mismatch: "notAllowed",
        file_format_check_failed: "badFile", duration_check_failed: "tooLong", frame_rate_check_failed: "badFile", picture_size_check_failed: "badFile",
    };
    const problemOf = (code: string): SocialProblem => PROBLEMS[code] ?? "other";
    const tokens = async (fields: Record<string, string>): Promise<SocialTokens> => {
        const body = await json(await fetch(`${api}/v2/oauth/token/`, { ...form({ client_key: clientKey, client_secret: clientSecret, ...fields }), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }));
        if (typeof body.access_token !== "string") throw new SocialRefusal("notAllowed", String(body.error_description ?? body.error ?? "no token"), body.error === "invalid_grant");
        // People can untick what an app asks for.
        if (typeof body.scope === "string" && !body.scope.split(",").includes("video.publish")) throw new SocialRefusal("notAllowed", "video.publish wasn't granted");
        return { access: body.access_token, accessExpiresAt: expiry(now(), body.expires_in), ...(typeof body.refresh_token === "string" ? { refresh: body.refresh_token } : {}) };
    };
    const call = async (path: string, access: string, body: unknown = {}): Promise<Json> => {
        const answer = await json(await fetch(`${api}${path}`, { ...post(access, body), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }));
        const code = String(answer.error?.code ?? "");
        if (code !== "ok") throw new SocialRefusal(problemOf(code), `${code || "no answer"}: ${String(answer.error?.message ?? "")}`, code === "access_token_invalid" || code === "scope_not_authorized");
        return answer.data ?? {};
    };
    const creator = (access: string) => call("/v2/post/publish/creator_info/query/", access);
    return {
        authorizeUrl: ({ redirectUri, state }) => `${login}/v2/auth/authorize/?${new URLSearchParams({ client_key: clientKey, scope: "user.info.basic,video.publish", response_type: "code", redirect_uri: redirectUri, state })}`,
        connect: ({ code, redirectUri }) => tokens({ grant_type: "authorization_code", code, redirect_uri: redirectUri }),
        refresh: ({ refresh }) => {
            if (!refresh) throw new SocialRefusal("notAllowed", "no refresh token", true);
            return tokens({ grant_type: "refresh_token", refresh_token: refresh });
        },
        async revoke({ access }) {
            await fetch(`${api}/v2/oauth/revoke/`, { ...form({ client_key: clientKey, client_secret: clientSecret, token: access }), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        },
        async options(access) {
            const info = await creator(access), allowed = (Array.isArray(info.privacy_level_options) ? info.privacy_level_options : []) as SocialAudience[];
            return {
                name: String(info.creator_nickname || info.creator_username || "TikTok"), audiences: audited ? allowed : allowed.filter((audience) => audience === "SELF_ONLY"), ...(audited ? {} : { privateOnly: true }),
                commentsOff: Boolean(info.comment_disabled), duetsOff: Boolean(info.duet_disabled), stitchesOff: Boolean(info.stitch_disabled),
                ...(info.max_video_post_duration_sec > 0 ? { maxDurationSec: Number(info.max_video_post_duration_sec) } : {}),
            };
        },
        async start(access, request) {
            if (request.platform !== "tiktok") throw new Error("not a TikTok post");
            const pieces = pieceCount(request.bytes);
            const data = await call("/v2/post/publish/video/init/", access, {
                post_info: {
                    title: request.text, privacy_level: request.audience, disable_comment: !request.comments, disable_duet: !request.duets, disable_stitch: !request.stitches,
                    brand_organic_toggle: request.ownBrand, brand_content_toggle: request.paidPartnership, is_aigc: request.madeWithAi,
                },
                source_info: { source: "FILE_UPLOAD", video_size: request.bytes, chunk_size: pieces === 1 ? request.bytes : PIECE_BYTES, total_chunk_count: pieces },
            });
            if (!data.upload_url || !data.publish_id) throw new SocialRefusal("other", "no upload address");
            return { url: String(data.upload_url), id: String(data.publish_id) };
        },
        async send({ url }, piece, range) {
            const response = await fetch(url, { method: "PUT", headers: contentRange(piece, range), body: piece, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
            if (!response.ok) throw new SocialRefusal("other", `upload answered ${response.status}`);
            return {};
        },
        async status(access, id) {
            const { status, fail_reason: reason } = await call("/v2/post/publish/status/fetch/", access, { publish_id: id });
            if (status === "FAILED") return { state: "failed", problem: problemOf(String(reason ?? "")) };
            if (status !== "PUBLISH_COMPLETE") return { state: "processing" };
            const { creator_username: user } = await creator(access).catch((): Json => ({}));
            return { state: "posted", ...(user ? { url: `https://www.tiktok.com/@${encodeURIComponent(String(user))}` } : {}) };
        },
    };
}

/** YouTube Data API v3 (developers.google.com/youtube/v3/guides/using_resumable_upload_protocol). */
export function youtube({ clientId, clientSecret, fetch, now, endpoints: { login, token, api } = { login: "https://accounts.google.com", token: "https://oauth2.googleapis.com", api: "https://www.googleapis.com" } }: {
    clientId: string; clientSecret: string; fetch: FetchLike; now: () => number; endpoints?: { login: string; token: string; api: string };
}): SocialAdapter {
    const PROBLEMS: Record<string, SocialProblem> = {
        quotaExceeded: "appLimit", rateLimitExceeded: "appLimit", uploadLimitExceeded: "tooManyPosts", youtubeSignupRequired: "notAllowed", insufficientPermissions: "notAllowed", forbidden: "notAllowed",
        length: "tooLong", codec: "badFile", conversion: "badFile", invalidFile: "badFile", emptyFile: "badFile", tooSmall: "badFile",
        copyright: "rules", claim: "rules", inappropriate: "rules", legal: "rules", termsOfUse: "rules", trademark: "rules", duplicate: "rules", uploaderAccountClosed: "rules", uploaderAccountSuspended: "rules",
    };
    const problemOf = (reason: unknown): SocialProblem => PROBLEMS[String(reason)] ?? "other";
    const SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];
    const tokens = async (fields: Record<string, string>, kept?: string): Promise<SocialTokens> => {
        const body = await json(await fetch(`${token}/token`, { ...form({ client_id: clientId, client_secret: clientSecret, ...fields }), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }));
        if (typeof body.access_token !== "string") throw new SocialRefusal("notAllowed", String(body.error_description ?? body.error ?? "no token"), body.error === "invalid_grant");
        if (typeof body.scope === "string" && !SCOPES.every((scope) => body.scope.split(" ").includes(scope))) throw new SocialRefusal("notAllowed", "uploading wasn't granted");
        const refresh = typeof body.refresh_token === "string" ? body.refresh_token : kept;
        return { access: body.access_token, accessExpiresAt: expiry(now(), body.expires_in), ...(refresh ? { refresh } : {}) };
    };
    const refused = async (response: Response): Promise<SocialRefusal> => {
        const body = await json(response), reason = body.error?.errors?.[0]?.reason;
        return new SocialRefusal(problemOf(reason), `${response.status} ${String(reason ?? "")}: ${String(body.error?.message ?? "")}`, response.status === 401 || reason === "insufficientPermissions");
    };
    const get = async (path: string, access: string): Promise<Json> => {
        const response = await fetch(`${api}/youtube/v3/${path}`, { headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        if (!response.ok) throw await refused(response);
        return json(response);
    };
    return {
        // "consent" each time: Google gives a refresh token only then.
        authorizeUrl: ({ redirectUri, state }) => `${login}/o/oauth2/v2/auth?${new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: SCOPES.join(" "), access_type: "offline", prompt: "consent", state })}`,
        connect: ({ code, redirectUri }) => tokens({ grant_type: "authorization_code", code, redirect_uri: redirectUri }),
        refresh: ({ refresh }) => {
            if (!refresh) throw new SocialRefusal("notAllowed", "no refresh token", true);
            return tokens({ grant_type: "refresh_token", refresh_token: refresh }, refresh);
        },
        async revoke({ access, refresh }) {
            await fetch(`${token}/revoke`, { ...form({ token: refresh ?? access }), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        },
        async options(access) {
            const channel = (await get("channels?part=snippet&mine=true", access)).items?.[0];
            if (!channel) throw new SocialRefusal("notAllowed", "the account has no channel");
            return { name: String(channel.snippet?.title ?? "YouTube"), audiences: ["PUBLIC", "UNLISTED", "PRIVATE"] };
        },
        async start(access, request) {
            if (request.platform !== "youtube") throw new Error("not a YouTube post");
            const init = post(access, {
                snippet: { title: request.title, description: request.description },
                status: { privacyStatus: request.audience.toLowerCase(), selfDeclaredMadeForKids: request.madeForKids, containsSyntheticMedia: request.madeWithAi },
            });
            const response = await fetch(`${api}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
                ...init, headers: { ...(init.headers as Record<string, string>), "X-Upload-Content-Length": String(request.bytes), "X-Upload-Content-Type": "video/mp4" }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });
            const url = response.headers.get("Location");
            if (!response.ok || !url) throw await refused(response);
            return { url };
        },
        async send({ url }, piece, range) {
            const response = await fetch(url, { method: "PUT", headers: contentRange(piece, range), body: piece, redirect: "manual", signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
            const last = range.from + piece.byteLength === range.total;
            // 308: it has this piece and waits for the next.
            if (last ? !response.ok : response.status !== 308) throw await refused(response);
            return last ? { id: String((await json(response)).id ?? "") } : {};
        },
        async status(access, id) {
            const status = (await get(`videos?part=status&id=${encodeURIComponent(id)}`, access)).items?.[0]?.status;
            if (!status || status.uploadStatus === "deleted") return { state: "failed", problem: "other" };
            if (status.uploadStatus === "failed" || status.uploadStatus === "rejected") return { state: "failed", problem: problemOf(status.failureReason ?? status.rejectionReason) };
            const audience = (["PUBLIC", "UNLISTED", "PRIVATE"] as const).find((name) => name.toLowerCase() === status.privacyStatus);
            return { state: status.uploadStatus === "processed" ? "posted" : "processing", url: `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`, ...(audience ? { audience } : {}) };
        },
    };
}

/** Both platforms take pieces of this size (YouTube wants multiples of 256 KB, TikTok 5 MB or more), and a last one of up to twice as much. */
export const PIECE_BYTES = 8 * 1024 * 1024;
export const pieceCount = (bytes: number) => Math.max(1, Math.floor(bytes / PIECE_BYTES));

const json = async (response: Response): Promise<Json> => (await response.json().catch(() => null)) ?? {};

/** Stands in for a platform in development (SOCIAL_MOCK=1): connects at once and posts nothing anywhere. */
export function mockSocial(platform: "tiktok" | "youtube", now: () => number): SocialAdapter {
    const posted = new Map<string, number>();
    return {
        authorizeUrl: ({ redirectUri, state }) => `${redirectUri}?${new URLSearchParams({ code: "mock", state })}`,
        connect: async () => ({ access: "mock", accessExpiresAt: now() + 3_600_000, refresh: "mock" }),
        refresh: async (tokens) => ({ ...tokens, accessExpiresAt: now() + 3_600_000 }),
        revoke: async () => undefined,
        options: async () => (platform === "tiktok"
            ? { name: "Mock creator", audiences: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"], commentsOff: false, duetsOff: true, stitchesOff: false, maxDurationSec: 600 }
            : { name: "Mock channel", audiences: ["PUBLIC", "UNLISTED", "PRIVATE"] }),
        start: async () => ({ url: "mock:", id: `mock-${now()}` }),
        send: async ({ id }) => { posted.set(id!, now()); return { id }; },
        status: async (_, id) => (now() - (posted.get(id) ?? 0) < 4000 ? { state: "processing" } : { state: "posted", url: platform === "tiktok" ? "https://www.tiktok.com/" : "https://www.youtube.com/", ...(platform === "youtube" ? { audience: "PRIVATE" as const } : {}) }),
    };
}
