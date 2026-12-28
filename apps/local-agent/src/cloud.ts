import { openAsBlob } from "node:fs";
import { readFile } from "node:fs/promises";
import { MCP_PATH, assetResponseSchema, storageStatusSchema, type Asset, type StorageStatus, type StoryRecord } from "@fantasmai/contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { UserError } from "./library";

/** The account's side: the hosted MCP tools passed through, and the few REST routes local work needs. Only with an API key. */
export class Cloud {
    private client?: Promise<Client>;
    private tools?: Tool[];
    private app?: string;
    /** Why the cloud tools are missing, for the guide. */
    problem?: string;

    constructor(private readonly apiUrl: string, private readonly apiKey: string) {
        const url = new URL(apiUrl);
        // The key would be readable on the way over plain http, except to this same computer (development).
        if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("FANTASMAI_API_URL must start with https://");
    }

    static fromEnv(env: NodeJS.ProcessEnv): Cloud | null {
        // Claude Desktop passes "${user_config.api_key}" as it is while the user has left that field empty.
        const setting = (value: string | undefined) => { const text = value?.trim(); return text && !text.startsWith("${") ? text : undefined; };
        const key = setting(env.FANTASMAI_API_KEY), url = setting(env.FANTASMAI_API_URL)?.replace(/\/+(mcp\/?)?$/, "");
        // The address alone is what an installed file brings along: everything on this computer works without a key.
        if (!key) return null;
        if (!url) throw new Error("FANTASMAI_API_KEY needs FANTASMAI_API_URL too, the address of the Fantasmai server.");
        return new Cloud(url, key);
    }

    private connect(): Promise<Client> {
        this.client ??= (async () => {
            const client = new Client({ name: "fantasmai-local", version: "1.0.0" });
            await client.connect(new StreamableHTTPClientTransport(new URL(`${this.apiUrl}${MCP_PATH}`), { requestInit: { headers: { Authorization: `Bearer ${this.apiKey}` } } }));
            return client;
        })();
        this.client.catch(() => { this.client = undefined; });
        return this.client;
    }

    /** The hosted tools, or none while the account can't be reached: the local ones go on working. */
    async listTools(): Promise<Tool[]> {
        if (this.tools) return this.tools;
        try {
            const { tools } = await (await this.connect()).listTools(undefined, { timeout: 10_000 });
            this.problem = undefined;
            return this.tools = tools;
        } catch (error) {
            this.problem = ((error as { code?: unknown }).code === 401 || /401|unauthor/i.test(String(error))) ? "The API key was refused. It may be wrong, expired or revoked." : `${this.apiUrl} couldn't be reached.`;
            console.error("[fantasmai] cloud tools unavailable:", this.problem);
            return [];
        }
    }

    async callTool(name: string, args: Record<string, unknown> | undefined): Promise<CallToolResult> {
        try {
            // Hosted tools wait up to 50 s for a job.
            return await (await this.connect()).callTool({ name, arguments: args }, undefined, { timeout: 120_000 }) as CallToolResult;
        } catch (error) {
            this.client = undefined;
            throw new UserError(`Fantasmai's server couldn't be reached (${error instanceof Error ? error.message : String(error)}). A paid call may still have started: check list_generations, or repeat it with the same idempotencyKey.`);
        }
    }

    private async rest(path: string, init: RequestInit = {}): Promise<unknown> {
        const response = await fetch(`${this.apiUrl}${path}`, { ...init, headers: { ...init.headers as Record<string, string>, Authorization: `Bearer ${this.apiKey}` }, signal: init.signal ?? AbortSignal.timeout(120_000) })
            .catch(() => { throw new UserError("Fantasmai's server couldn't be reached."); });
        const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
        if (!response.ok) throw new UserError(body.error?.message ?? `Fantasmai's server answered with error ${response.status}.`);
        return body;
    }

    async asset(id: string): Promise<Asset> {
        return assetResponseSchema.parse(await this.rest(`/v1/assets/${encodeURIComponent(id)}`)).asset;
    }

    /** The web app's address, as the server knows it. */
    async webApp(): Promise<string | undefined> {
        this.app ??= (await this.callTool("get_account", {})).structuredContent?.webApp as string | undefined;
        return this.app;
    }

    async story(id: string): Promise<StoryRecord> {
        return (await this.rest(`/v1/stories/${encodeURIComponent(id)}`) as { story: StoryRecord }).story;
    }

    /** What the account keeps and what that costs; undefined when the server is older than this. */
    async storage(): Promise<StorageStatus | undefined> {
        return storageStatusSchema.parse(await this.rest("/v1/storage"));
    }

    /** Sends an image or audio file, or an MP4 (read from disk as it goes, with its `name`). */
    async upload(path: string, contentType: string, name?: string): Promise<Asset> {
        if (contentType === "video/mp4") {
            return assetResponseSchema.parse(await this.rest("/v1/assets/video", {
                method: "POST", body: await openAsBlob(path), signal: AbortSignal.timeout(15 * 60_000),
                headers: { "Content-Type": contentType, ...(name ? { "X-File-Name": encodeURIComponent(name.slice(0, 200)) } : {}) },
            })).asset;
        }
        return assetResponseSchema.parse(await this.rest("/v1/assets", { method: "POST", body: await readFile(path), headers: { "Content-Type": contentType } })).asset;
    }
}
