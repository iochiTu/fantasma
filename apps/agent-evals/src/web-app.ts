import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endBrowser, findBrowser, trackBrowser } from "../../local-agent/src/browser";
import { DevTools } from "../../local-agent/src/devtools";
import { ROOT, plainEnv } from "./tools";

/** A port that was free a moment ago: the practice server has to know the web app's address before it starts. */
export async function freePort(): Promise<number> {
    const server = http.createServer();
    await new Promise<void>((resolve) => { server.listen(0, "localhost", resolve); });
    const { port } = server.address() as AddressInfo;
    await new Promise((resolve) => { server.close(resolve); });
    return port;
}

export type WebApp = { close(): Promise<void> };

/**
 * The user's side of a prompt about their canvas: the real web app, open in a browser without a window, signed in as the practice
 * account, with "Let my assistants use this browser" on.
 */
export async function openWebApp({ port, apiUrl, user }: { port: number; apiUrl: string; user: string }): Promise<WebApp> {
    const address = `http://localhost:${port}`, web = join(ROOT, "apps/web"), profile = await mkdtemp(join(tmpdir(), "fantasmai-tab-"));
    const vite = join(createRequire(join(web, "package.json")).resolve("vite/package.json"), "../bin/vite.js");
    const server = spawn(process.execPath, [vite, "--port", String(port), "--strictPort"], {
        cwd: web, stdio: ["ignore", "ignore", "pipe"],
        // As "web-dev-sign-in" in .claude/launch.json: there is no Supabase, the session is put into the page.
        env: plainEnv({ VITE_SUPABASE_URL: "http://127.0.0.1:59999", VITE_SUPABASE_PUBLISHABLE_KEY: "dev-sign-in-only", VITE_API_URL: apiUrl }),
    });
    let browser: ChildProcess | undefined, problem = "";
    server.stderr.on("data", (chunk: Buffer) => { problem = (problem + chunk.toString()).slice(-1500); });
    const close = async () => {
        await endBrowser(browser, profile);
        server.kill();
    };
    try {
        for (let tries = 0; !await fetch(address).then(({ ok }) => ok, () => false); tries++) {
            if (tries > 120 || server.exitCode !== null) throw new Error(`The web app didn't start: ${problem}`);
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
        browser = spawn(await findBrowser(), [
            "--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--mute-audio",
            "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--window-size=1440,900", "about:blank",
        ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: true });
        trackBrowser(browser);
        const page = new DevTools(browser), id = `dev:${user}`;
        const session = {
            access_token: `dev_${user}`, refresh_token: "none", token_type: "bearer", expires_in: 864_000, expires_at: Math.floor(Date.now() / 1000) + 864_000,
            user: { id, email: `${user}@dev.local`, aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
        };
        const kept = { "fantasmai:auth": JSON.stringify(session), [`fantasmai:appLink:${id}`]: "1", [`fantasmai:welcomed:${id}`]: "1" };
        await page.openTab();
        await page.send("Page.enable");
        await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `for (const [key, value] of Object.entries(${JSON.stringify(kept)})) localStorage.setItem(key, value);` });
        await page.send("Page.navigate", { url: `${address}/canvas` });
        return { close };
    } catch (error) {
        await close();
        throw error;
    }
}
