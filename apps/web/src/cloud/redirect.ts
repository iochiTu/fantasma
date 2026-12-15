/** Schemes through which a navigation runs script or reaches local data: never an OAuth app's way back. */
const UNSAFE_SCHEMES = new Set(["javascript:", "data:", "vbscript:", "file:", "blob:", "filesystem:", "about:"]);

/**
 * Whether the consent screen may send the browser to an OAuth app's redirect address: http(s) or an app's own
 * scheme (`cursor://…`), never one that would run code on this page, which holds the session. Apps register their
 * own addresses (dynamic registration is on), so the address is not trusted. `URL` lowercases the scheme and drops
 * the leading spaces and control characters browsers ignore.
 */
export function isSafeRedirect(url: string): boolean {
    try {
        return !UNSAFE_SCHEMES.has(new URL(url).protocol);
    } catch {
        return false;
    }
}
