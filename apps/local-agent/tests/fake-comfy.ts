import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { Comfy } from "../src/comfy";
import { IMAGE_MODELS } from "../src/image-models";
import { VIDEO_MODELS, type Graph, type ModelFile } from "../src/video-models";

const ALL = [...Object.values(VIDEO_MODELS), ...Object.values(IMAGE_MODELS)].flatMap(({ files }) => Object.values(files) as ModelFile[]);
export const everything = (folder: string) => ALL.filter((file) => file.folder === folder).map(({ names }) => names[0]!);

const body = async (request: IncomingMessage) => { const parts: Buffer[] = []; for await (const part of request) parts.push(part as Buffer); return Buffer.concat(parts); };
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]);
/** Just enough of ComfyUI. */
export async function fakeComfy(t: TestContext) {
    const state = { files: true, version: "0.50.0", never: false, error: "", graphs: [] as Graph[], uploads: 0, picture: false, stopped: [] as string[], running: "" };
    const server = createServer((request, response) => void (async () => {
        const url = new URL(request.url!, "http://x"), json = (value: unknown, status = 200) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
        if (url.pathname === "/system_stats") return json({ system: { comfyui_version: state.version, ram_total: 64e9 }, devices: [{ name: "cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync", type: "cuda", vram_total: 24 * 1024 ** 3 }] });
        if (url.pathname.startsWith("/models/")) return json(state.files ? everything(url.pathname.slice(8)) : []);
        if (url.pathname === "/upload/image") { await body(request); state.uploads++; return json({ name: "first.png", subfolder: "fantasmai", type: "input" }); }
        if (url.pathname === "/prompt") {
            state.graphs.push((JSON.parse(String(await body(request))) as { prompt: Graph }).prompt);
            if (state.error === "refused") return json({ error: { message: "Prompt outputs failed validation" }, node_errors: { made: { class_type: "KSampler", errors: [{ message: "Value not in list", details: "sampler_name" }] } } }, 400);
            state.running = `p${state.graphs.length}`;
            return json({ prompt_id: state.running });
        }
        if (url.pathname.startsWith("/history/")) {
            const id = url.pathname.slice(9);
            if (state.never) return json({});
            if (state.error) return json({ [id]: { status: { status_str: "error", messages: [["execution_error", { exception_message: state.error }]] } } });
            if (state.picture) return json({ [id]: { status: { status_str: "success", messages: [] }, outputs: { save: { images: [{ filename: "Fantasmai_00001_.png", subfolder: "", type: "output" }] } } } });
            return json({ [id]: { status: { status_str: "success", messages: [] }, outputs: { save: { images: [{ filename: "Fantasmai_00001_.mp4", subfolder: "video", type: "output" }], animated: [true] } } } });
        }
        if (url.pathname === "/queue" && request.method === "GET") return json({ queue_running: state.running ? [[0, state.running]] : [], queue_pending: [] });
        if (url.pathname === "/queue" || url.pathname === "/interrupt") { state.stopped.push(`${url.pathname} ${await body(request)}`); return json({}); }
        // The start of an MP4 file is all the library looks at.
        if (url.pathname === "/view" && state.picture) return response.writeHead(200).end(PNG);
        if (url.pathname === "/view") return response.writeHead(200).end(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(200)]));
        return json({}, 404);
    })());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { state, find: () => Comfy.find([address]) };
}
