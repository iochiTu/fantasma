import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, sep } from "node:path";

/** What a page may load from its folder: web and media files. Anything else (a key file, a document) isn't served. */
const TYPES: Record<string, string> = {
    ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".json": "application/json", ".map": "application/json", ".wasm": "application/wasm", ".glsl": "text/plain; charset=utf-8", ".vert": "text/plain; charset=utf-8", ".frag": "text/plain; charset=utf-8", ".csv": "text/csv; charset=utf-8",
    ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".ico": "image/x-icon",
    ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
    ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".bin": "application/octet-stream", ".hdr": "application/octet-stream", ".exr": "application/octet-stream", ".ktx2": "application/octet-stream",
    ".obj": "text/plain", ".mtl": "text/plain", ".fbx": "application/octet-stream", ".stl": "application/octet-stream", ".ply": "application/octet-stream",
    ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg",
};

/** Whether a page could load a file of this name. */
export const isServed = (name: string) => Object.hasOwn(TYPES, extname(name).toLowerCase());

/** The file a request path names inside `root` (already a real path), or undefined when it may not be served. */
export async function servedFile(root: string, pathname: string): Promise<{ path: string; type: string } | undefined> {
    let decoded: string;
    try { decoded = decodeURIComponent(pathname); } catch { return undefined; }
    const parts = decoded.split(/[/\\]+/).filter(Boolean);
    if (parts.some((part) => part.startsWith(".") || part.includes(":") || part.includes("\0"))) return undefined;
    if (!parts.length || decoded.endsWith("/")) parts.push("index.html");
    const path = await realpath(join(root, ...parts)).catch(() => undefined);
    // A link that leaves the folder isn't followed out of it.
    if (!path || !path.startsWith(root.endsWith(sep) ? root : root + sep)) return undefined;
    // Asked of the real name too: a link called a.png may lead to something else.
    if (path.slice(root.length).split(sep).some((part) => part.startsWith("."))) return undefined;
    const type = TYPES[extname(path).toLowerCase()];
    return type && (await stat(path)).isFile() ? { path, type } : undefined;
}

/** Serves one folder to this computer only, for as long as a page from it is being captured. */
export async function serveFolder(folder: string): Promise<{ origin: string; close(): void }> {
    const root = await realpath(folder);
    const server = http.createServer((req, res) => {
        void (async () => {
            const { port } = server.address() as AddressInfo;
            if (req.headers.host !== `127.0.0.1:${port}` || (req.method !== "GET" && req.method !== "HEAD")) return void res.writeHead(404).end();
            const file = await servedFile(root, new URL(req.url ?? "/", "http://127.0.0.1").pathname);
            if (!file) return void res.writeHead(404).end();
            const { size } = await stat(file.path);
            // <video> asks for parts of a file, and can't seek without them.
            const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
            const start = range ? (range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))) : 0;
            const end = range?.[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
            if (range && start > end) return void res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
            res.writeHead(range ? 206 : 200, {
                "Content-Type": file.type, "Content-Length": size ? end - start + 1 : 0, "Accept-Ranges": "bytes", "Cache-Control": "no-store",
                // The browser's request checks (capture.ts) don't see WebSockets, so a page gets none.
                "Content-Security-Policy": "connect-src 'self' data: blob: http: https:",
                ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
            });
            if (req.method === "HEAD" || !size) return void res.end();
            createReadStream(file.path, { start, end }).on("error", () => res.destroy()).pipe(res);
        })().catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
    });
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.close(); server.closeAllConnections(); } };
}
