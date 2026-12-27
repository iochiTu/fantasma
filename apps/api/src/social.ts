import { createHmac, timingSafeEqual } from "node:crypto";
import { SOCIAL_PLATFORMS, socialReturnPath, type SocialAccount, type SocialOptions, type SocialPlatform, type SocialPostRequest, type SocialPostStatus } from "@fantasmai/contracts";
import type { FetchLike } from "@fantasmai/model-gateway";
import type { ApiConfig } from "./config";
import type { Database } from "./db";
import { ApiError } from "./errors";
import { openProviderKey, sealProviderKey } from "./provider-settings";
import { PIECE_BYTES, SocialRefusal, mockSocial, pieceCount, tiktok, youtube, type SocialAdapter, type SocialTokens, type SocialUpload } from "./social-platforms";

/** How long the user may take at the platform, and how long a prepared upload waits for its video. */
const STATE_TTL_MS = 15 * 60_000;
const TICKET_TTL_MS = 60 * 60_000;

type Deps = { database: Database; adapters: Partial<Record<SocialPlatform, SocialAdapter>>; /** PROVIDER_KEYS_SECRET: tokens are encrypted under it. */ secret?: string; now: () => number; log: Pick<Console, "info" | "error"> };
type Ticket = { platform: SocialPlatform; upload: SocialUpload; bytes: number; expiresAt: number };

/** The platforms whose app keys are set. None by default: posting is off. */
export function socialAdapters({ social }: Pick<ApiConfig, "social">, fetch: FetchLike, now: () => number): Deps["adapters"] {
    if (social.mock) return { tiktok: mockSocial("tiktok", now), youtube: mockSocial("youtube", now) };
    return {
        ...(social.tiktok ? { tiktok: tiktok({ ...social.tiktok, fetch, now }) } : {}),
        ...(social.youtube ? { youtube: youtube({ ...social.youtube, fetch, now }) } : {}),
    };
}

/**
 * Posts a finished video to the user's own TikTok or YouTube account. The user connects the account at the platform, which
 * gives tokens that are kept encrypted; the video passes through here in pieces and is never stored; and what was posted isn't
 * noted. Session only: agents can't reach these routes, and nothing is posted unless the user presses Post.
 */
export class SocialPosting {
    private readonly refreshing = new Map<string, Promise<string>>();
    private readonly uploading = new Set<string>();

    constructor(private readonly deps: Deps) {}

    private adapter(platform: SocialPlatform): SocialAdapter {
        const adapter = this.deps.adapters[platform];
        if (!adapter || !this.deps.secret) throw new ApiError("NOT_FOUND");
        return adapter;
    }

    get platforms(): SocialPlatform[] {
        return this.deps.secret ? SOCIAL_PLATFORMS.filter((platform) => this.deps.adapters[platform]) : [];
    }

    async accounts(userId: string): Promise<SocialAccount[]> {
        const { platforms } = this;
        if (!platforms.length) return [];
        const { rows } = await this.deps.database.query("SELECT platform, name, connected_at FROM social_accounts WHERE user_id = $1 ORDER BY platform", [userId]);
        return rows.map(toAccount).filter(({ platform }) => platforms.includes(platform));
    }

    /** Where the user goes to connect an account. They come back to the web app, which finishes in their own session. */
    connectUrl(userId: string, platform: SocialPlatform, origin: string): string {
        const redirectUri = origin + socialReturnPath(platform), expiresAt = this.deps.now() + STATE_TTL_MS;
        return this.adapter(platform).authorizeUrl({ redirectUri, state: `${expiresAt.toString(36)}.${this.signState(userId, platform, redirectUri, expiresAt)}` });
    }

    /** Only what this user began, on this site, counts: else someone could have a stranger connect their account to somebody else's. */
    private signState(userId: string, platform: SocialPlatform, redirectUri: string, expiresAt: number): string {
        return createHmac("sha256", `fantasmai social state\0${this.deps.secret}`).update([userId, platform, redirectUri, expiresAt].join("\0")).digest("base64url");
    }

    async finish(userId: string, platform: SocialPlatform, origin: string, { code, state }: { code: string; state: string }): Promise<SocialAccount> {
        const adapter = this.adapter(platform), { database, now } = this.deps, redirectUri = origin + socialReturnPath(platform);
        const [time = "", signature = ""] = state.split("."), expiresAt = parseInt(time, 36), given = Buffer.from(signature), signed = Buffer.from(this.signState(userId, platform, redirectUri, expiresAt));
        if (!(expiresAt > now()) || given.length !== signed.length || !timingSafeEqual(given, signed)) throw new ApiError("VALIDATION_FAILED", { state: ["expired"] });
        return this.asking(platform, async () => {
            const tokens = await adapter.connect({ code, redirectUri });
            // Asked before anything is saved: an account that can't post isn't connected.
            const { name } = await adapter.options(tokens.access).catch(async (error: unknown) => { await adapter.revoke(tokens).catch(() => undefined); throw error; });
            const { rows } = await database.query(`INSERT INTO social_accounts (user_id, platform, name, tokens, connected_at) VALUES ($1, $2, $3, $4, $5)
                ON CONFLICT (user_id, platform) DO UPDATE SET name = EXCLUDED.name, tokens = EXCLUDED.tokens, connected_at = EXCLUDED.connected_at RETURNING platform, name, connected_at`,
            [userId, platform, name.slice(0, 200), this.seal(userId, platform, tokens), new Date(now()).toISOString()]);
            return toAccount(rows[0]!);
        });
    }

    /** Takes the permission back at the platform and forgets the account. It is forgotten here even when the platform doesn't answer. */
    async disconnect(userId: string, platform: SocialPlatform): Promise<void> {
        const { database, adapters, log } = this.deps;
        const { rows } = await database.query("DELETE FROM social_accounts WHERE user_id = $1 AND platform = $2 RETURNING tokens", [userId, platform]);
        if (!rows[0] || !adapters[platform]) return;
        try {
            await adapters[platform].revoke(this.open(userId, platform, String(rows[0].tokens)));
        } catch (error) {
            log.error("[social] an account was disconnected, but the platform wasn't told", { platform, error: (error as Error).message });
        }
    }

    /** Before an account is deleted. */
    async forget(userId: string): Promise<void> {
        const { rows } = await this.deps.database.query("SELECT platform FROM social_accounts WHERE user_id = $1", [userId]);
        await Promise.all(rows.map(({ platform }) => this.disconnect(userId, platform as SocialPlatform)));
    }

    async options(userId: string, platform: SocialPlatform): Promise<SocialOptions> {
        const { name, ...options } = await this.as(userId, platform, (adapter, access) => adapter.options(access));
        const { rows } = await this.deps.database.query("UPDATE social_accounts SET name = $3 WHERE user_id = $1 AND platform = $2 RETURNING platform, name, connected_at", [userId, platform, name.slice(0, 200)]);
        if (!rows[0]) throw new ApiError("SOCIAL_NOT_CONNECTED");
        return { account: toAccount(rows[0]), ...options };
    }

    /** Announces the post to the platform. The ticket holds where its video goes; the client sends it along with the bytes. */
    async start(userId: string, request: SocialPostRequest): Promise<string> {
        const upload = await this.as(userId, request.platform, (adapter, access) => adapter.start(access, request));
        const ticket: Ticket = { platform: request.platform, upload, bytes: request.bytes, expiresAt: this.deps.now() + TICKET_TTL_MS };
        return sealProviderKey(this.deps.secret!, `social upload ${userId}`, JSON.stringify(ticket));
    }

    /** Passes the video on, piece by piece. Answers the post's id. */
    async upload(userId: string, sealed: string, body: ReadableStream<Uint8Array> | null): Promise<string> {
        let ticket: Ticket;
        try { ticket = JSON.parse(openProviderKey(this.deps.secret ?? "", `social upload ${userId}`, sealed)) as Ticket; } catch { throw new ApiError("VALIDATION_FAILED", { ticket: ["invalid"] }); }
        if (ticket.expiresAt <= this.deps.now()) throw new ApiError("VALIDATION_FAILED", { ticket: ["expired"] });
        const adapter = this.adapter(ticket.platform);
        // Each upload holds a piece of the video in memory.
        if (this.uploading.has(userId)) throw new ApiError("RATE_LIMITED");
        this.uploading.add(userId);
        try {
            return await this.asking(ticket.platform, async () => {
                let from = 0, { id } = ticket.upload;
                for await (const piece of piecesOf(body, ticket.bytes)) {
                    if (from === 0 && new TextDecoder("latin1").decode(piece.subarray(4, 8)) !== "ftyp") throw new ApiError("VALIDATION_FAILED", { file: ["unsupported_type"] });
                    ({ id = id } = await adapter.send(ticket.upload, piece, { from, total: ticket.bytes }));
                    from += piece.byteLength;
                }
                if (!id) throw new SocialRefusal("other", "no id for the video");
                return id;
            });
        } finally {
            this.uploading.delete(userId);
        }
    }

    postStatus(userId: string, platform: SocialPlatform, id: string): Promise<SocialPostStatus> {
        return this.as(userId, platform, (adapter, access) => adapter.status(access, id));
    }

    /** Asks the platform something in the user's name. When it says they took the permission back, the account is forgotten. */
    private async as<Answer>(userId: string, platform: SocialPlatform, ask: (adapter: SocialAdapter, access: string) => Promise<Answer>): Promise<Answer> {
        const adapter = this.adapter(platform);
        return this.asking(platform, async () => ask(adapter, await this.access(userId, platform, adapter)), async () => {
            await this.deps.database.query("DELETE FROM social_accounts WHERE user_id = $1 AND platform = $2", [userId, platform]);
        });
    }

    private async asking<Answer>(platform: SocialPlatform, ask: () => Promise<Answer>, onDisconnected?: () => Promise<void>): Promise<Answer> {
        try {
            return await ask();
        } catch (error) {
            if (error instanceof ApiError) throw error;
            const { log } = this.deps;
            if (!(error instanceof SocialRefusal)) {
                log.error("[social] the platform didn't answer", { platform, error: (error as Error).message });
                throw new ApiError("SOCIAL_UNAVAILABLE");
            }
            log.info("[social] refused", { platform, problem: error.problem, detail: error.detail.slice(0, 300) });
            if (error.reconnect && onDisconnected) {
                await onDisconnected();
                throw new ApiError("SOCIAL_NOT_CONNECTED");
            }
            throw new ApiError("SOCIAL_REFUSED", { platform: [error.problem] });
        }
    }

    /** A working access token, renewed when it has run out: once, even when several requests need it, as TikTok's renewal can be used only once. */
    private async access(userId: string, platform: SocialPlatform, adapter: SocialAdapter): Promise<string> {
        const saved = await this.saved(userId, platform);
        if (saved.tokens.accessExpiresAt > this.deps.now()) return saved.tokens.access;
        const key = `${userId} ${platform}`, running = this.refreshing.get(key);
        if (running) return running;
        const renew = (async () => {
            try {
                const tokens = await adapter.refresh(saved.tokens);
                await this.deps.database.query("UPDATE social_accounts SET tokens = $3 WHERE user_id = $1 AND platform = $2 AND tokens = $4", [userId, platform, this.seal(userId, platform, tokens), saved.sealed]);
                return tokens.access;
            } catch (error) {
                // Another API server was faster: its tokens are the ones that work.
                const now = await this.saved(userId, platform);
                if (now.sealed !== saved.sealed && now.tokens.accessExpiresAt > this.deps.now()) return now.tokens.access;
                throw error;
            }
        })().finally(() => this.refreshing.delete(key));
        this.refreshing.set(key, renew);
        return renew;
    }

    private async saved(userId: string, platform: SocialPlatform): Promise<{ sealed: string; tokens: SocialTokens }> {
        const { rows } = await this.deps.database.query("SELECT tokens FROM social_accounts WHERE user_id = $1 AND platform = $2", [userId, platform]);
        if (!rows[0]) throw new ApiError("SOCIAL_NOT_CONNECTED");
        const sealed = String(rows[0].tokens);
        try {
            return { sealed, tokens: this.open(userId, platform, sealed) };
        } catch (error) {
            // Saved under another secret: only connecting again helps.
            this.deps.log.error("[social] saved tokens can't be read", { platform, error: (error as Error).message });
            throw new ApiError("SOCIAL_NOT_CONNECTED");
        }
    }

    private readonly seal = (userId: string, platform: SocialPlatform, tokens: SocialTokens) => sealProviderKey(this.deps.secret!, `social ${platform} ${userId}`, JSON.stringify(tokens));
    private readonly open = (userId: string, platform: SocialPlatform, sealed: string) => JSON.parse(openProviderKey(this.deps.secret ?? "", `social ${platform} ${userId}`, sealed)) as SocialTokens;
}

const toAccount = (row: Record<string, unknown>): SocialAccount => ({
    platform: row.platform as SocialPlatform, name: String(row.name), connectedAt: (row.connected_at instanceof Date ? row.connected_at : new Date(String(row.connected_at))).toISOString(),
});

/** The video in the pieces the platform was told of; it has to be exactly as long as was said. */
async function* piecesOf(body: ReadableStream<Uint8Array> | null, total: number): AsyncGenerator<Uint8Array<ArrayBuffer>> {
    const wrongSize = () => new ApiError("VALIDATION_FAILED", { file: ["wrong_size"] });
    if (!body) throw wrongSize();
    const reader = body.getReader();
    let rest = new Uint8Array(0) as Uint8Array;
    try {
        for (let left = total, count = pieceCount(total); count > 0; count--) {
            const piece = new Uint8Array(count === 1 ? left : PIECE_BYTES);
            for (let filled = 0; filled < piece.byteLength;) {
                if (!rest.byteLength) {
                    const { done, value } = await reader.read();
                    if (done) throw wrongSize();
                    rest = value;
                }
                const taken = rest.subarray(0, piece.byteLength - filled);
                piece.set(taken, filled);
                filled += taken.byteLength;
                rest = rest.subarray(taken.byteLength);
            }
            // Before the last piece goes out, which publishes it: nothing may follow.
            for (let done = false; count === 1 && !done;) {
                if (rest.byteLength) throw wrongSize();
                ({ done, value: rest = new Uint8Array(0) } = await reader.read());
            }
            left -= piece.byteLength;
            yield piece;
        }
    } finally {
        await reader.cancel().catch(() => undefined);
    }
}
