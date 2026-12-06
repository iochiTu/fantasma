import { runPluginCommand } from "./plugins.js";
import path from "node:path";
import { homedir } from "node:os";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import open from "open";
import { startLocalServer, type LocalWeb } from "@infinite-canvas/server";
import { startMcpServer } from "@infinite-canvas/server/server/mcp";
import { DEFAULT_PORT, saveConfig } from "@infinite-canvas/server/config";
import { StorageError } from "@infinite-canvas/shared/storage-data";

export async function runCli(web: LocalWeb, entryUrl: string) {
    const desktop = process.env.INFINITE_CANVAS_DESKTOP_HOST === "1" && typeof process.send === "function";
    try {
        const { values, positionals } = parseArgs({
            allowPositionals: true,
            options: { registry: { type: "string" }, "data-dir": { type: "string", default: path.join(homedir(), ".infinite-canvas", "workspace") }, port: { type: "string", default: String(DEFAULT_PORT) }, open: { type: "boolean" }, "skip-plugins": { type: "boolean" }, help: { type: "boolean", short: "h" }, debug: { type: "boolean" } },
        });
        if (values.help) {
            console.log("Usage: infinite-canvas serve [--data-dir <folder>] [--port <port>] [--open] [--skip-plugins]\n       infinite-canvas mcp\n       infinite-canvas plugin add|update|remove|enable|disable|list|registry\n\nserve starts the canvas and keeps its data in the folder; mcp connects to a running service.\n--skip-plugins skips starting third-party plugins this time; data and enabled choices are kept, and you can turn plugins back on one by one in plugin settings.\nRequires Node.js 22 or later. Press Ctrl+C to stop the service.");
        } else if (positionals[0] === "plugin") {
            await runPluginCommand(positionals.slice(1), path.resolve(values["data-dir"]), values.registry);
        } else if (positionals.length === 1 && positionals[0] === "mcp") {
            await startMcpServer();
        } else if (positionals.length === 0 || positionals.length === 1 && positionals[0] === "serve") {
            const port = Number(values.port);
            if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("INVALID_PORT");
            const development = entryUrl.endsWith(".ts");
            const dataDirectory = path.resolve(values["data-dir"]);
            const mcp = development ? { command: process.execPath, args: ["--import", import.meta.resolve("tsx"), fileURLToPath(entryUrl), "mcp"] } : { command: process.execPath, args: [fileURLToPath(entryUrl), "mcp"] };
            const urlFile = path.join(dataDirectory, ".canvas.url");
            const service = await startLocalServer({ dataDirectory, web, port, skipThirdPartyPlugins: values["skip-plugins"], mcp: development ? mcp : undefined }).catch(async (error) => {
                // 同一目录已有服务在运行时直接复用它，不再启动第二个进程。
                if (desktop || !(error instanceof StorageError && error.code === "WORKSPACE_LOCKED")) throw error;
                const url = await readFile(urlFile, "utf8").catch(() => "");
                if (!url || !await fetch(`${url}/health`).then((response) => response.ok, () => false)) throw error;
                return url;
            });
            if (typeof service === "string") {
                console.log(`Infinite Canvas is already running; using the existing service\nOpen: ${service}\nData folder: ${dataDirectory}`);
                if (values.open) await open(service).catch(() => console.error("Couldn't open the browser automatically. Copy the address above to open it."));
                return;
            }
            try {
                await writeFile(urlFile, service.url);
                saveConfig({ url: service.url });
            } catch (error) {
                await service.close();
                throw error;
            }
            const stop = () => { void service.close().catch(() => { console.error("Something went wrong while saving on stop. Keep the data folder and try again."); process.exitCode = 1; }).finally(() => { if (desktop && process.connected) process.disconnect(); }); };
            process.once("SIGINT", stop);
            process.once("SIGTERM", stop);
            if (desktop) {
                process.once("disconnect", stop);
                if (!process.connected) { await service.close(); return; }
                process.send!({ type: "ready", url: service.url }, (error: Error | null) => { if (error) stop(); });
                return;
            }
            console.log(`Infinite Canvas\nOpen: ${service.url}\nData folder: ${dataDirectory}\nMCP address: ${service.url}/mcp`);
            console.log(JSON.stringify({ mcpServers: { "infinite-canvas": mcp } }, null, 2));
            if (values.open) await open(service.url).catch(() => console.error("Couldn't open the browser automatically. Copy the address above to open it."));
        } else {
            throw new Error("INVALID_COMMAND");
        }
    } catch (error) {
        const code = error instanceof Error && "code" in error ? error.code : error instanceof Error ? error.message : "";
        const messages: Record<string, string> = {
            EADDRINUSE: "The port is already in use. Stop the program using it, or choose another port with --port.",
            ENOENT: "Files needed to start are missing. Check that the installation is complete.",
            INVALID_PORT: "The port must be a whole number from 1 to 65535.",
            INVALID_COMMAND: "Unknown command. Run infinite-canvas --help for usage.",
        };
        const message = error instanceof StorageError ? error.message : messages[String(code)] ?? "Couldn't start the canvas. Check the command arguments and the data folder permissions.";
        console.error(message);
        if (desktop && process.connected) process.send!({ type: "failed", code: String(code) }, () => { if (process.connected) process.disconnect(); });
        process.exitCode = 1;
    }
}
