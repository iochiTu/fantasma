import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { ApiError } from "./errors";
import { BlockedAddressError, isBlockedAddress, safeLookup } from "./public-address";

export { isBlockedAddress };

/**
 * Downloads a file from a URL an agent gave us ("use this image as the first frame"). The URL comes from
 * outside, so this refuses to reach this server's own network: every address a host name resolves to is
 * checked in the connection's own DNS lookup (no gap for DNS rebinding), redirects are checked the same
 * way, and size and time are capped.
 */
export type RemoteFetcher = (url: string, options: { maxBytes: number }) => Promise<Uint8Array>;
/** The same for a large file: its bytes as they arrive, so it is never held whole in memory. The reader counts them. */
export type RemoteOpener = (url: string, options: { maxBytes: number }) => Promise<ReadableStream<Uint8Array>>;

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 20_000;
const OPEN_TIMEOUT_MS = 3 * 60_000;

function invalid(issue: string): ApiError {
    return new ApiError("VALIDATION_FAILED", { url: [issue] });
}

/** One request, without following a redirect. Anything that goes wrong is the URL's fault, so it always fails as `invalid`. */
export function getOnce(url: URL, maxBytes: number, signal: AbortSignal, open = false): Promise<{ redirect?: URL; bytes?: Uint8Array; body?: Readable }> {
    return new Promise((resolve, reject) => {
        const fail = (error: Error & { code?: string }) => {
            if (error instanceof BlockedAddressError || error.code === "EBLOCKED") return reject(invalid("blocked_address"));
            reject(invalid(signal.aborted ? "timeout" : "unreachable"));
        };
        const client = url.protocol === "https:" ? https : http;
        const request = client.get(url, {
            lookup: safeLookup,
            signal,
            headers: { "User-Agent": "Fantasmai/1.0 (+asset import)", Accept: open ? "video/*" : "image/*, audio/*" },
        }, (response) => {
            response.on("error", fail);
            const status = response.statusCode ?? 0;
            if (status >= 300 && status < 400 && response.headers.location) {
                response.destroy();
                if (!URL.canParse(response.headers.location, url)) return reject(invalid("invalid_redirect"));
                return resolve({ redirect: new URL(response.headers.location, url) });
            }
            if (status !== 200) {
                response.destroy();
                return reject(invalid(`http_${status}`));
            }
            const declared = Number(response.headers["content-length"]);
            if (declared > maxBytes) {
                response.destroy();
                return reject(invalid("too_large"));
            }
            if (open) return resolve({ body: response });
            const chunks: Buffer[] = [];
            let total = 0;
            response.on("data", (chunk: Buffer) => {
                total += chunk.length;
                if (total > maxBytes) {
                    response.destroy();
                    reject(invalid("too_large"));
                    return;
                }
                chunks.push(chunk);
            });
            response.on("end", () => resolve({ bytes: new Uint8Array(Buffer.concat(chunks)) }));
        });
        request.on("error", fail);
    });
}

/** Public http(s) only, at most three redirects. */
async function follow(input: string, maxBytes: number, signal: AbortSignal, open: boolean) {
    let url: URL;
    try {
        url = new URL(input);
    } catch {
        throw invalid("invalid");
    }
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (url.protocol !== "https:" && url.protocol !== "http:") throw invalid("unsupported_scheme");
        if (url.username || url.password) throw invalid("credentials_not_allowed");
        // Node connects to an IP literal without a lookup, so check it here.
        const host = url.hostname.replace(/^\[|\]$/g, "");
        if (isIP(host) && isBlockedAddress(host)) throw invalid("blocked_address");
        const result = await getOnce(url, maxBytes, signal, open);
        if (result.bytes || result.body) return result;
        url = result.redirect!;
    }
    throw invalid("too_many_redirects");
}

/** The default fetcher: 20 seconds in all. */
export const fetchPublicUrl: RemoteFetcher = async (input, { maxBytes }) => (await follow(input, maxBytes, AbortSignal.timeout(TIMEOUT_MS), false)).bytes!;

/** The default opener: three minutes in all; the stream fails when they are over. */
export const openPublicUrl: RemoteOpener = async (input, { maxBytes }) => {
    const { body } = await follow(input, maxBytes, AbortSignal.timeout(OPEN_TIMEOUT_MS), true);
    return Readable.toWeb(body!) as ReadableStream<Uint8Array>;
};
