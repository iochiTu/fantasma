import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, mkdtemp, open, rm, stat } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DevTools } from "./devtools";
import type { HostEvent } from "./host-protocol";
import { UserError } from "./library";

/** The page's own field for files (`localFiles` in packages/transcribe). */
const FILE_FIELD = "fantasmai-files";

/** The browser stopped answering for this long: give up. The page says it is alive every 5 s. */
const SILENCE_MS = 90_000;
const START_MS = 45_000;

function candidates(): string[] {
    const env = process.env;
    if (process.platform === "win32") {
        const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((root): root is string => Boolean(root));
        return ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe"].flatMap((path) => roots.map((root) => join(root, path)));
    }
    if (process.platform === "darwin") {
        return ["Google Chrome", "Microsoft Edge"].flatMap((name) => ["/Applications", join(homedir(), "Applications")].map((root) => `${root}/${name}.app/Contents/MacOS/${name}`));
    }
    return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable", "/opt/google/chrome/chrome"];
}

/** The computer's Chrome or Edge, or the one FANTASMAI_BROWSER names. */
export async function findBrowser(): Promise<string> {
    const chosen = process.env.FANTASMAI_BROWSER;
    for (const path of chosen ? [chosen] : candidates()) {
        if (await access(path).then(() => true, () => false)) return path;
    }
    throw new UserError(chosen ? `There is no browser at ${chosen} (FANTASMAI_BROWSER).` : "Google Chrome or Microsoft Edge is needed on this computer to read and render videos. Install one, or set FANTASMAI_BROWSER to its full path.");
}

const running = new Set<ChildProcess>();
/** Notes a browser, so it ends with this server. */
export const trackBrowser = (child: ChildProcess) => { running.add(child); };

/** Ends a browser and deletes its empty profile. */
export async function endBrowser(child: ChildProcess | undefined, profile: string) {
    if (child && child.exitCode === null && child.pid !== undefined) {
        const exited = new Promise((resolve) => child.once("exit", resolve));
        child.kill();
        await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))]);
    }
    if (child) running.delete(child);
    // Windows lets go of the profile's files a moment after the browser ends.
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => undefined);
}

/** Ends every browser this server started (when it stops). */
export function stopBrowsers() {
    for (const child of running) child.kill();
}

type PageEvent = { type: string };
type Done<Event> = Extract<Event, { type: "done" }>;
export type HostRun<Event extends PageEvent = HostEvent> = {
    page: string;
    /** The page's own headers, for one that needs others than the render page. */
    headers?: Record<string, string>;
    /** A `HostJob` for the render page, a `SpeechJob` for the speech page. */
    job: object;
    /** Where each file the job names is. */
    paths: ReadonlyMap<string, string>;
    /** The pictures an "encode" job is made of, in order; each is asked for once. */
    picture?(index: number): Promise<Uint8Array>;
    /** The page's other files, by their path under it. */
    extra?(path: string): { type: string; body: string } | { type: string; path: string } | undefined;
    /** What to tell the user about an error the page reports; undefined for the usual text. */
    explain?(error: { code: string; message: string }): string | undefined;
    /** Where a render's MP4 goes. */
    outputPath?: string;
    signal?: AbortSignal;
    /** Everything the page says but errors; "done" comes last. */
    onEvent(event: Event): void;
};

const RENDER_HEADERS = { "Content-Security-Policy": "default-src 'self' blob: data:; script-src 'unsafe-inline' blob:; worker-src blob:" };

/**
 * Does one job in the computer's browser, without a window and with an empty profile of its own (none of the user's
 * browsing, sign-ins or extensions). The page is served on 127.0.0.1 under a random path, and only while the job runs. The
 * files the job names are put in a file field of the page, as if the user had chosen them: the browser reads the parts it
 * needs where they are on disk, so their size doesn't matter and nothing is copied. `file/<id>` serves one whole, for a
 * browser that may not open it itself.
 */
export async function runInBrowser<Event extends PageEvent = HostEvent>({ page, headers = RENDER_HEADERS, job, paths, picture, extra, explain, outputPath, signal, onEvent }: HostRun<Event>): Promise<Done<Event>> {
    signal?.throwIfAborted();
    const browser = await findBrowser();
    const profile = await mkdtemp(join(tmpdir(), "fantasmai-local-"));
    const output = outputPath ? await open(outputPath, "w") : undefined;
    const token = randomBytes(24).toString("hex");
    let settle!: { resolve(event: Done<Event>): void; reject(error: unknown): void };
    const finished = new Promise<Done<Event>>((resolve, reject) => { settle = { resolve, reject }; });
    finished.catch(() => undefined);

    let timer: NodeJS.Timeout;
    const expect = (ms: number, message: string) => {
        clearTimeout(timer);
        timer = setTimeout(() => settle.reject(new UserError(message)), ms);
    };
    const heard = () => expect(SILENCE_MS, "The browser stopped answering while it worked. Try again, with 720p or fewer clips if it keeps happening.");

    const send = (path: string, res: http.ServerResponse) => {
        const stream = createReadStream(path);
        stream.on("data", heard);
        stream.on("error", () => res.destroy());
        stream.pipe(res);
    };
    let devtools: DevTools | undefined;
    const server = http.createServer((req, res) => {
        void (async () => {
            const url = new URL(req.url ?? "/", "http://127.0.0.1");
            const [, given, name = "", id] = url.pathname.split("/");
            // The Host check stops a web page from reaching this through a name that resolves to 127.0.0.1.
            if (given !== token || req.headers.host !== `127.0.0.1:${(server.address() as AddressInfo).port}`) return void res.writeHead(404).end();
            res.setHeader("Cache-Control", "no-store");
            heard();
            if (req.method === "GET" && name === "") {
                res.writeHead(200, { ...headers, "Content-Type": "text/html; charset=utf-8" }).end(page);
            } else if (req.method === "GET" && name === "job") {
                res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(job));
            } else if (req.method === "GET" && name === "files") {
                const { result } = await devtools!.send<{ result: { objectId?: string } }>("Runtime.evaluate", { expression: `document.getElementById("${FILE_FIELD}")` });
                await devtools!.send("DOM.setFileInputFiles", { files: [...paths.values()], objectId: result.objectId });
                res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify([...paths.keys()]));
            } else if (req.method === "GET" && name === "file") {
                const path = paths.get(decodeURIComponent(id ?? ""));
                if (!path) return void res.writeHead(404).end();
                res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": (await stat(path)).size });
                send(path, res);
            } else if (req.method === "GET" && name === "picture" && picture) {
                // Drawing one may take a while: the wait counts as work, not silence.
                const waiting = setInterval(heard, 5_000);
                try { res.writeHead(200, { "Content-Type": "application/octet-stream" }).end(await picture(Number(id))); } finally { clearInterval(waiting); }
            } else if (req.method === "PUT" && name === "output" && output) {
                let position = Number(url.searchParams.get("position"));
                for await (const chunk of req as AsyncIterable<Buffer>) {
                    await output.write(chunk, 0, chunk.length, position);
                    position += chunk.length;
                }
                res.writeHead(204).end();
            } else if (req.method === "POST" && name === "event") {
                const chunks: Buffer[] = [];
                for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
                const event = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Event | { type: "error"; code: string; message: string };
                res.writeHead(204).end();
                if (event.type === "error") {
                    const error = event as { code: string; message: string };
                    settle.reject(new UserError(explain?.(error) ?? (error.code === "unsupported" ? "This computer's browser can't make MP4 videos (it needs H.264 and AAC encoding). Update Chrome or Edge; on Linux, Chrome usually can't." : `The browser couldn't finish: ${error.message}`)));
                } else {
                    onEvent(event as Event);
                    if (event.type === "done") settle.resolve(event as Done<Event>);
                }
            } else if (req.method === "GET" && extra) {
                const file = extra(decodeURIComponent(url.pathname.slice(token.length + 2)));
                if (!file) return void res.writeHead(404).end();
                res.writeHead(200, { ...headers, "Content-Type": file.type });
                if ("path" in file) send(file.path, res);
                else res.end(file.body);
            } else res.writeHead(404).end();
        })().catch((error: unknown) => {
            if (!res.headersSent) res.writeHead(500);
            res.end();
            settle.reject(error);
        });
    });

    const onAbort = () => settle.reject(signal!.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    let child: ChildProcess | undefined;
    try {
        await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
        expect(START_MS, "The browser didn't start. Close it and try again, or set FANTASMAI_BROWSER to another Chrome or Edge.");
        child = spawn(browser, [
            "--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync",
            "--disable-component-update", "--disable-background-networking", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--mute-audio", "about:blank",
        ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: true });
        trackBrowser(child);
        child.once("error", (error) => settle.reject(new UserError(`The browser couldn't be started (${error.message}).`)));
        child.once("exit", (code) => settle.reject(new UserError(`The browser closed before it finished (code ${code}).`)));
        devtools = new DevTools(child);
        void devtools.openTab(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${token}/`).catch((error: unknown) => settle.reject(error));
        return await finished;
    } finally {
        clearTimeout(timer!);
        signal?.removeEventListener("abort", onAbort);
        server.close();
        server.closeAllConnections();
        await output?.close();
        await endBrowser(child, profile);
    }
}
