import type { ChildProcess } from "node:child_process";
import type { Readable, Writable } from "node:stream";

type Message = { id?: number; method?: string; params?: Record<string, unknown>; sessionId?: string; result?: Record<string, unknown>; error?: { message: string } };

/**
 * Talks to a browser this server started, over the two pipes it was given (`--remote-debugging-pipe`): unlike a debugging
 * port, nothing else on the computer can connect to it.
 */
export class DevTools {
    private nextId = 1;
    private readonly waiting = new Map<number, { resolve(result: Record<string, unknown>): void; reject(error: Error): void }>();
    private readonly listeners = new Map<string, (params: Record<string, unknown>) => void>();
    private readonly input: Writable;
    private rest: Buffer[] = [];
    private sessionId?: string;

    constructor(child: ChildProcess) {
        this.input = child.stdio[3] as Writable;
        const output = child.stdio[4] as Readable;
        output.on("data", (data: Buffer) => this.read(data));
        const close = () => this.close(new Error("The browser closed"));
        output.on("close", close).on("error", close);
        this.input.on("error", close);
    }

    /** Messages are JSON, each ended by a zero byte; a frame's picture comes in many pieces. */
    private read(data: Buffer) {
        for (let end = data.indexOf(0); end >= 0; end = data.indexOf(0)) {
            const message = JSON.parse(Buffer.concat([...this.rest, data.subarray(0, end)]).toString("utf8")) as Message;
            this.rest = [];
            data = data.subarray(end + 1);
            if (message.id !== undefined) {
                const waiting = this.waiting.get(message.id);
                this.waiting.delete(message.id);
                if (message.error) waiting?.reject(new Error(message.error.message));
                else waiting?.resolve(message.result ?? {});
            } else if (message.method) this.listeners.get(message.method)?.(message.params ?? {});
        }
        if (data.length) this.rest.push(data);
    }

    private close(error: Error) {
        for (const { reject } of this.waiting.values()) reject(error);
        this.waiting.clear();
    }

    on(method: string, listener: (params: Record<string, unknown>) => void) {
        this.listeners.set(method, listener);
    }

    send<Result = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<Result> {
        const id = this.nextId++;
        return new Promise<Result>((resolve, reject) => {
            this.waiting.set(id, { resolve: resolve as (result: Record<string, unknown>) => void, reject });
            this.input.write(`${JSON.stringify({ id, method, params, ...(this.sessionId ? { sessionId: this.sessionId } : {}) })}\0`);
        });
    }

    /** Opens a tab; what is sent from then on goes to it. */
    async openTab(url = "about:blank") {
        const { targetId } = await this.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
        this.sessionId = (await this.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true })).sessionId;
        if (url !== "about:blank") await this.send("Page.navigate", { url });
    }

    /** Runs an expression in the page and gives its (awaited) value. */
    async evaluate<Value>(expression: string): Promise<Value> {
        const { result, exceptionDetails } = await this.send<{ result: { value: Value }; exceptionDetails?: { text: string; exception?: { description?: string } } }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
    }
}
