import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { ApiError } from "./errors";

/**
 * Downloads a file from a URL an agent gave us ("use this image as the first frame"). The URL comes from
 * outside, so this refuses to reach this server's own network: every address a host name resolves to is
 * checked in the connection's own DNS lookup (no gap for DNS rebinding), redirects are checked the same
 * way, and size and time are capped.
 */
export type RemoteFetcher = (url: string, options: { maxBytes: number }) => Promise<Uint8Array>;

// Separate lists: a BlockList also matches IPv4 addresses against IPv4-mapped IPv6 rules (::ffff:0:0/96).
const BLOCKED_V4 = new BlockList();
const BLOCKED_V6 = new BlockList();
for (const [network, prefix] of [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
    ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
    ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) BLOCKED_V4.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
    // Unspecified, loopback and IPv4-compatible (::a.b.c.d), IPv4-mapped and translated (could point anywhere in IPv4),
    // discard, documentation, 6to4, unique local, link local, the old site local, multicast.
    ["::", 96], ["::ffff:0:0", 96], ["::ffff:0:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001:db8::", 32],
    ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) BLOCKED_V6.addSubnet(network, prefix, "ipv6");

/** Whether an address is private, local or otherwise not on the public internet. */
export function isBlockedAddress(address: string): boolean {
    const family = isIP(address);
    if (!family) return true;
    return family === 4 ? BLOCKED_V4.check(address, "ipv4") : BLOCKED_V6.check(address, "ipv6");
}

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 20_000;

class BlockedAddressError extends Error {
    readonly code = "EBLOCKED";
}

/** DNS lookup that fails when any address the name resolves to is blocked. */
const safeLookup: typeof dnsLookup = ((hostname: string, options: unknown, callback: unknown) => {
    const opts = (typeof options === "object" && options ? options : {}) as { all?: boolean; family?: number };
    const done = (typeof options === "function" ? options : callback) as (error: Error | null, address?: string | LookupAddress[], family?: number) => void;
    dnsLookup(hostname, { ...opts, all: true }, (error, addresses) => {
        if (error) return done(error);
        if (!addresses.length || addresses.some((entry) => isBlockedAddress(entry.address))) return done(new BlockedAddressError(`blocked address for ${hostname}`));
        if (opts.all) return done(null, addresses);
        done(null, addresses[0].address, addresses[0].family);
    });
}) as typeof dnsLookup;

function invalid(issue: string): ApiError {
    return new ApiError("VALIDATION_FAILED", { url: [issue] });
}

/** One request, without following a redirect. Anything that goes wrong is the URL's fault, so it always fails as `invalid`. */
export function getOnce(url: URL, maxBytes: number, signal: AbortSignal): Promise<{ redirect?: URL; bytes?: Uint8Array }> {
    return new Promise((resolve, reject) => {
        const fail = (error: Error & { code?: string }) => {
            if (error instanceof BlockedAddressError || error.code === "EBLOCKED") return reject(invalid("blocked_address"));
            reject(invalid(signal.aborted ? "timeout" : "unreachable"));
        };
        const client = url.protocol === "https:" ? https : http;
        const request = client.get(url, {
            lookup: safeLookup,
            signal,
            headers: { "User-Agent": "Fantasmai/1.0 (+asset import)", Accept: "image/*, audio/*" },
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

/** The default fetcher: public http(s) only, at most three redirects, 20 seconds in all. */
export const fetchPublicUrl: RemoteFetcher = async (input, { maxBytes }) => {
    let url: URL;
    try {
        url = new URL(input);
    } catch {
        throw invalid("invalid");
    }
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (url.protocol !== "https:" && url.protocol !== "http:") throw invalid("unsupported_scheme");
        if (url.username || url.password) throw invalid("credentials_not_allowed");
        // Node connects to an IP literal without a lookup, so check it here.
        const host = url.hostname.replace(/^\[|\]$/g, "");
        if (isIP(host) && isBlockedAddress(host)) throw invalid("blocked_address");
        const result = await getOnce(url, maxBytes, signal);
        if (result.bytes) return result.bytes;
        url = result.redirect!;
    }
    throw invalid("too_many_redirects");
};
