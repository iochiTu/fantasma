import { createWriteStream } from "node:fs";
import { rename, rm, stat, statfs } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { basename, extname } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { isBlockedAddress, safeLookup } from "../../api/src/public-address";
import { UserError, safeName, sniffFile, type Library } from "./library";

const MAX_REDIRECTS = 5;
export const MAX_DOWNLOAD_BYTES = 10 * 1024 ** 3;
/** Left free on the disk. */
const LEAST_FREE_BYTES = 1024 ** 3;
const TOO_LARGE = "That file is larger than 10 GB.";
/** Gives up when nothing arrives for this long. */
const STALL_MS = 30_000;
/** Set by build.mjs; not there when the source runs as it is. */
declare const __CONTACT_URL__: string | undefined;
const contact = typeof __CONTACT_URL__ === "string" ? __CONTACT_URL__ : "";
export const USER_AGENT = `FantasmaiLocal/1.2${contact ? ` (${contact})` : ""}`;

const PAGE_REFUSED = "That link opens a web page, not a file. Use a direct link to the video, image or sound file. If the site offers a download and the user may use it, save the file with your own tools or ask the user to, then call add_local_files.";

function checked(input: string | URL, base?: URL): URL {
    let url: URL;
    try {
        url = new URL(input, base);
    } catch {
        throw new UserError("That isn't a valid link.");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new UserError("Only http and https links can be downloaded. For a file on this computer, use add_local_files.");
    if (url.username || url.password) throw new UserError("Links with a password in them can't be used.");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && isBlockedAddress(host)) throw new UserError("That link points into a private network, so it can't be used.");
    return url;
}

function request(url: URL, signal: AbortSignal, trusted: boolean): Promise<http.IncomingMessage> {
    return new Promise((resolve, reject) => {
        const client = url.protocol === "https:" ? https : http;
        const req = client.get(url, { signal, ...(trusted ? {} : { lookup: safeLookup }), headers: { "User-Agent": USER_AGENT, Accept: "video/*, audio/*, image/*, text/vtt, */*;q=0.5" } }, resolve);
        req.setTimeout(STALL_MS, () => req.destroy(new Error("stalled")));
        req.on("error", (error: Error & { code?: string }) => {
            if (signal.aborted) reject(signal.reason);
            else if (error.code === "EBLOCKED") reject(new UserError("That link points into a private network, so it can't be used."));
            else reject(new UserError(`${url.hostname} couldn't be reached (${error.code ?? error.message}).`));
        });
    });
}

function nameFrom(url: URL, response: http.IncomingMessage): string {
    const header = response.headers["content-disposition"] ?? "";
    const given = /filename\*=(?:UTF-8|utf-8)''([^;]+)/.exec(header)?.[1] ?? /filename="?([^";]+)"?/.exec(header)?.[1] ?? url.pathname.split("/").pop() ?? "";
    let name = given;
    try { name = decodeURIComponent(given); } catch { /* keep it as it is */ }
    return safeName(basename(name, extname(name)), "download");
}

/** Follows a link to where it answers. Unless `trusted`, every address on the way must be public. */
async function answerOf(link: string, signal: AbortSignal, trusted: boolean): Promise<{ url: URL; response: http.IncomingMessage }> {
    let url = trusted ? new URL(link) : checked(link);
    for (let hop = 0; ; hop++) {
        const response = await request(url, signal, trusted), status = response.statusCode ?? 0;
        if (status >= 300 && status < 400 && response.headers.location) {
            response.destroy();
            if (hop >= MAX_REDIRECTS) throw new UserError("That link redirects too many times.");
            url = trusted ? new URL(response.headers.location, url) : checked(response.headers.location, url);
            continue;
        }
        if (status !== 200) {
            response.destroy();
            throw new UserError(`${url.hostname} answered with error ${status}${status === 401 || status === 403 ? ": it doesn't allow this download" : ""}.`);
        }
        return { url, response };
    }
}

const isPage = (response: http.IncomingMessage) => /^(text\/html|application\/xhtml)/i.test(response.headers["content-type"] ?? "");

/** A small file that isn't media, such as a recipe, straight from a public link. Nothing is saved here. */
export async function downloadBytes(link: string, { signal, most }: { signal: AbortSignal; most: number }): Promise<Uint8Array> {
    const { url, response } = await answerOf(link, signal, false), parts: Buffer[] = [];
    let received = 0;
    try {
        if (isPage(response)) throw new UserError("That link opens a web page, not the file itself. Use the link of its download button (on GitHub: \"Raw\" or \"Download\"), or ask the user to save the file and give you its path.");
        for await (const part of response as AsyncIterable<Buffer>) {
            if ((received += part.length) > most) throw new UserError(`That file is larger than ${most / 1024 ** 2} MB.`);
            parts.push(part);
        }
    } catch (error) {
        response.destroy();
        if (signal.aborted) throw signal.reason;
        throw error instanceof UserError ? error : new UserError(`The download from ${url.hostname} stopped (${(error as Error).message}). Try again.`);
    }
    return new Uint8Array(Buffer.concat(parts));
}

/**
 * Saves a public link's file in the downloads folder: public addresses only (checked again on every redirect, and in
 * the connection's own DNS lookup), media files only (by their bytes), at most MAX_DOWNLOAD_BYTES and what the disk has room for. `trusted`: a link our own
 * API gave, which may be on this computer in development.
 */
export async function downloadFile(library: Library, link: string, { signal, name, trusted = false, onProgress }: {
    signal: AbortSignal; name?: string; trusted?: boolean; onProgress?: (progress: number) => void;
}): Promise<string> {
    const { url, response } = await answerOf(link, signal, trusted);
    if (isPage(response)) {
        response.destroy();
        throw new UserError(PAGE_REFUSED);
    }
    const total = Number(response.headers["content-length"]) || 0;
    const refuse = (message: string) => { response.destroy(); throw new UserError(message); };
    if (total > MAX_DOWNLOAD_BYTES) refuse(TOO_LARGE);
    const disk = await statfs(library.downloads).catch(() => undefined);
    if (disk && total + LEAST_FREE_BYTES > disk.bavail * disk.bsize) refuse(`There isn't enough room on this computer's disk for that file (${Math.ceil(total / 1e6)} MB).`);
    const temporary = await library.freePath(library.downloads, `partial-${process.pid}-${Date.now()}`, "part");
    let received = 0;
    const count = new Transform({
        transform(chunk: Buffer, _encoding, done) {
            received += chunk.length;
            if (received > MAX_DOWNLOAD_BYTES) return done(new UserError(TOO_LARGE));
            if (total) onProgress?.(received / total);
            done(null, chunk);
        },
    });
    try {
        await pipeline(response, count, createWriteStream(temporary), { signal });
        const type = await sniffFile(temporary);
        if (!type) throw new UserError((await stat(temporary)).size ? "That link's file isn't a supported video, image, sound or subtitle file." : "That link's file is empty.");
        const path = await library.freePath(library.downloads, name ?? nameFrom(url, response), type.extension);
        await rename(temporary, path);
        return path;
    } catch (error) {
        await rm(temporary, { force: true });
        if (signal.aborted) throw signal.reason;
        throw error instanceof UserError ? error : new UserError(`The download stopped (${(error as Error).message}). Try again.`);
    }
}
