import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const HERE = fileURLToPath(new URL("../", import.meta.url));
/** The local app, as the web app serves it. `run.ts` builds it first. */
export const LOCAL_APP = `${ROOT}apps/local-agent/dist/fantasmai-local.mjs`;

/** Runs a program to its end and gives its output; its last words when it fails. */
export function run(command: string, args: string[], options: { cwd?: string } = {}): Promise<string> {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"] });
        let out = "", problem = "";
        child.stdout.on("data", (chunk: Buffer) => { out += chunk.toString(); });
        child.stderr.on("data", (chunk: Buffer) => { problem = (problem + chunk.toString()).slice(-1500); });
        child.on("error", reject);
        child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${command} ended with ${code}: ${problem}`))));
    });
}

export const seconds = async (file: string) => Number(await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]));

/** Only what a program needs: nothing of this session's own keys and settings reaches the assistant being tested. */
export function plainEnv(more: Record<string, string> = {}): Record<string, string> {
    const kept = ["PATH", "USER", "LOGNAME", "SHELL", "LANG", "TMPDIR", "SystemRoot", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "TEMP", "TMP", "PROGRAMFILES", "PROGRAMFILES(X86)"];
    return { HOME: homedir(), ...Object.fromEntries(kept.flatMap((name) => (process.env[name] ? [[name, process.env[name]!]] : []))), ...more };
}
