import { randomInt } from "node:crypto";
import type { AspectRatio, LocalModelNeed } from "@fantasmai/contracts";
import { z } from "zod";
import { Comfy, type MadeKind } from "./comfy";
import { findGraphics } from "./graphics";
import { IMAGE_MODELS, MAX_LOCAL_REFERENCES, type LocalImageModel } from "./image-models";
import { UserError, type LocalMedia } from "./library";
import { licenceQuestion, type Computer, type Studio } from "./performance";
import { LOCAL_VIDEO_MODELS, VIDEO_MODELS, filesGb, nearestShape, newEnough, type Graphics, type LocalVideoModel, type ModelFile, type StudioModel } from "./video-models";

/** AI pictures and video clips made on the user's own graphics card: nothing leaves the computer, and it costs no credits. */

/** Cards don't change while the app runs; ComfyUI is opened and closed. */
export function studioHere(find: () => Promise<Comfy | undefined> = () => Comfy.find()): () => Promise<Studio> {
    let card: Promise<Graphics | undefined> | undefined;
    return async () => {
        const [comfy, own] = await Promise.all([find().catch(() => undefined), card ??= findGraphics().catch(() => undefined)]);
        const graphics = comfy?.graphics === "processor" ? undefined : comfy?.graphics ?? own;
        return { ...(graphics ? { graphics } : {}), comfyui: Boolean(comfy) };
    };
}

export const localVideoInput = {
    prompt: z.string().trim().min(1).max(4000).describe("One shot: who or what, doing what, where, the light, how the camera moves. minimax-h3 also makes the sound: say what is heard, and put spoken words in quotation marks."),
    image: z.string().min(1).optional().describe("A picture the clip starts from (its first frame), by id."),
    lastImage: z.string().min(1).optional().describe("minimax-h3 only: a picture it ends on."),
    aspectRatio: z.enum(["16:9", "9:16", "1:1"]).optional().describe("Default: the picture's shape, else 9:16."),
    seconds: z.number().min(1).max(15).optional().describe("Default 5. wan-2.2 makes 2 to 5 seconds, minimax-h3 5 to 15."),
    size: z.enum(["draft", "full"]).optional().describe("draft is 480p and about three times as fast: good for trying out. Default full, or draft on a computer that is slow at this."),
    model: z.enum(LOCAL_VIDEO_MODELS).optional().describe("Default: the one the user chose."),
    seed: z.number().int().min(0).max(4_294_967_295).optional().describe("The same seed and words give the same clip. Leave it out for a new one."),
};

/** What is needed of a picture a model works from. */
export type Picture = Pick<LocalMedia, "path" | "contentType" | "width" | "height">;
/** `sound` false: a silent clip, also from a model that makes the sound. */
export type AiClipRequest = { prompt: string; image?: Picture; lastImage?: Picture; aspectRatio?: AspectRatio; seconds?: number; size?: "draft" | "full"; sound?: boolean; seed?: number; name: string };
type Ready<Model = LocalVideoModel> = { model: Model; comfy: Comfy };
type OrAnswer<Model> = { ready: Ready<Model>; answer?: undefined } | { ready?: undefined; answer: Record<string, unknown> };
type Work = { signal: AbortSignal; onProgress(progress: number): void };
type SavedClip = { id: string };

const howToDownload = ({ template }: StudioModel) => `In ComfyUI: Templates, search for "${template}", open it, and press Download for each file it says is missing.`;
const OTHER_WAY = { video: "generate_video (the account, for credits), free videos, or a page you draw", picture: "generate_image (the account, for credits), the user's own pictures, or a page you draw" };
const theirMove = (kind: MadeKind) => `Tell the user in plain words and wait until they say it is done. Don't install programs or download models for them unless they ask you to. If they don't want this, use another way: ${OTHER_WAY[kind]}.`;
const listed = (files: ModelFile[]) => files.map(({ url, folder, gb }) => ({ file: url.split("/").pop(), url, folder: `ComfyUI/models/${folder}`, gb }));
const stop = (answer: Record<string, unknown>) => ({ answer: { started: false, ...answer } });

/** ComfyUI, open and with all of a model's files, or what the user has to do first. */
async function openFor(spec: StudioModel, kind: MadeKind, find: () => Promise<Comfy | undefined> = () => Comfy.find()): Promise<{ comfy: Comfy; answer?: undefined } | { comfy?: undefined; answer: Record<string, unknown> }> {
    const { name, leastComfyUI, files } = spec, comfy = await find();
    if (!comfy) return stop({
        needs: "ComfyUI",
        next: `ComfyUI isn't open. It is the free program that runs ${name} on the graphics card. If they have it: open it and leave it open. If not: install it from https://www.comfy.org/download, open it, then download the model (${filesGb(files)} GB, once). ${howToDownload(spec)} ${theirMove(kind)} Then call this again.`,
    });
    if (!newEnough(comfy.version, leastComfyUI)) return stop({ needs: `ComfyUI ${leastComfyUI} or newer`, next: `ComfyUI ${comfy.version} is too old for ${name}. Ask the user to update it (Manager, Update ComfyUI, then start it again), then call this again.` });
    const { missing } = await comfy.models(files);
    if (missing.length) return stop({ needs: listed(missing), next: `ComfyUI is open, but ${name} isn't downloaded yet (${Math.ceil(missing.reduce((sum, { gb }) => sum + gb, 0))} GB are missing). ${howToDownload(spec)} ${theirMove(kind)} Then call this again.` });
    return { comfy };
}

/** The same for the web app, which has the words itself (website.ts). */
export async function needsOf({ leastComfyUI, files }: StudioModel, comfy: Comfy | undefined): Promise<LocalModelNeed | undefined> {
    if (!comfy) return { what: "comfyui" };
    if (!newEnough(comfy.version, leastComfyUI)) return { what: "update", version: leastComfyUI };
    const { missing } = await comfy.models(files);
    return missing.length ? { what: "files", gb: Math.ceil(missing.reduce((sum, { gb }) => sum + gb, 0)), files: missing.map(({ url, folder, gb }) => ({ file: url.split("/").pop()!, folder, gb })) } : undefined;
}

/** The files a graph names, read again when its turn comes. */
async function filesFor({ name, files: wanted }: StudioModel, comfy: Comfy) {
    const { files, missing } = await comfy.models(wanted);
    if (missing.length) throw new UserError(`${name}'s files are no longer all in ComfyUI: ${missing.map(({ names }) => names[0]).join(", ")}.`);
    return files;
}

export class AiClips {
    constructor(private readonly deps: {
        computer: Computer;
        save(name: string, make: (path: string) => Promise<unknown>): Promise<SavedClip>;
        find?: () => Promise<Comfy | undefined>;
    }) {}

    /** What is needed to start, or what to answer instead: a question or the next step of setting up. */
    async ready(asked?: LocalVideoModel): Promise<OrAnswer<LocalVideoModel>> {
        const { computer } = this.deps, chosen = (await computer.choices())?.aiClips;
        if (!chosen) {
            const { computer: { graphics, comfyui }, services } = await computer.advice();
            return stop({
                computer: { graphics: graphics ?? "no suitable graphics card was found", comfyui: comfyui ? "open" : "not open" }, options: services.aiClips.options, recommended: services.aiClips.recommended,
                next: `Nothing has started. Making AI clips on this computer keeps its graphics card busy for minutes and needs many GB, so it is the user's decision. ${services.aiClips.options.some(({ choice, works }) => choice !== "off" && works !== "no") ? "Tell them in a few words what is possible here, which model you would take and why, and ask once." : "It isn't strong enough for any of them: say so, and offer another way (generate_video in the account, free videos, or a page you draw)."} Save the answer with choose_local_services (aiClips), then call this again.`,
            });
        }
        if (chosen === "off" && !asked) throw new UserError("The user chose not to make AI clips on this computer. With an account, generate_video makes them online for credits. If they want it here after all, change it with choose_local_services (aiClips).");
        const model = asked ?? chosen as LocalVideoModel;
        if (!await computer.accepted(model)) return stop({ next: licenceQuestion(model) });
        const { comfy, answer } = await openFor(VIDEO_MODELS[model], "video", this.deps.find);
        if (!comfy) return { answer };
        return { ready: { model, comfy } };
    }

    /** What doesn't fit the model, said before anything is queued. */
    check(model: LocalVideoModel, { seconds = 5, lastImage }: Pick<AiClipRequest, "seconds" | "lastImage">): void {
        const { name, mostSec, lastFrame } = VIDEO_MODELS[model];
        if (seconds > mostSec) throw new UserError(`${name} makes clips of at most ${mostSec} seconds. Make several and join them, or ask for a shorter one.`);
        if (lastImage && !lastFrame) throw new UserError(`${name} can't end on a given picture. Leave lastImage out.`);
    }

    async make({ model, comfy }: Ready, request: AiClipRequest, { signal, onProgress }: Work): Promise<Record<string, unknown> & SavedClip> {
        this.check(model, request);
        const { computer, save } = this.deps, spec = VIDEO_MODELS[model], began = Date.now();
        const { image, lastImage } = request, shape = request.aspectRatio ?? (image?.width && image.height ? nearestShape(image.width, image.height) : "9:16");
        const option = (await computer.advice()).services.aiClips.options.find(({ choice }) => choice === model);
        const size = request.size ?? (option?.works === "well" ? "full" : "draft"), [width, height] = spec.sizes[size][shape], frames = spec.frames(Math.max(spec.leastSec, request.seconds ?? 5));
        const seed = request.seed ?? randomInt(2 ** 32);
        const files = await filesFor(spec, comfy);
        const [firstFrame, lastFrame] = [image && await comfy.upload(image.path, image.contentType), lastImage && await comfy.upload(lastImage.path, lastImage.contentType)];
        const graph = spec.graph({ prompt: request.prompt, width, height, frames, seed, firstFrame, lastFrame }, files);
        // Sound nobody asks for isn't decoded either: ComfyUI runs only what the saved file needs.
        if (request.sound === false) delete graph.clip.inputs.audio;
        const made = await comfy.run(graph, { signal, onProgress });
        const clip = await save(request.name, (path) => comfy.save(made, path, signal)), full = spec.sizes.full[shape];
        // A draft counts for as much of a full clip as it has of its picture.
        await computer.measured(model, (frames / 24) * ((width * height) / (full[0] * full[1])), Date.now() - began);
        return { ...clip, model: spec.name, size, seed, tookSec: Math.round((Date.now() - began) / 1000), ...(spec.credit ? { credit: spec.credit } : {}) };
    }
}

export const localImageInput = {
    prompt: z.string().trim().min(1).max(4000).describe("What the picture shows, in full sentences: who or what, where, the light, the style. With references, say what to keep and what changes, and name them in their order (\"the woman from image 1 in the kitchen from image 2\")."),
    references: z.array(z.string().min(1)).min(1).max(MAX_LOCAL_REFERENCES).optional().describe(`Up to ${MAX_LOCAL_REFERENCES} pictures it follows, by id: a person, product, place or style that must stay the same, or one picture to change.`),
    aspectRatio: z.enum(["16:9", "9:16", "1:1"]).optional().describe("Default: the first reference's shape, else 9:16. Make it the video's shape."),
    seed: z.number().int().min(0).max(4_294_967_295).optional().describe("The same seed, words and references give the same picture. Leave it out for a new one."),
};
export type AiPictureRequest = { prompt: string; references: Picture[]; aspectRatio?: AspectRatio; seed?: number; name: string };

export class AiPictures {
    constructor(private readonly deps: {
        computer: Computer;
        save(name: string, make: (path: string) => Promise<unknown>): Promise<SavedClip>;
        find?: () => Promise<Comfy | undefined>;
    }) {}

    async ready(): Promise<OrAnswer<LocalImageModel>> {
        const { computer } = this.deps, chosen = (await computer.choices())?.aiPictures;
        if (!chosen) {
            const { computer: { graphics, comfyui }, services: { aiPictures: { options, recommended } } } = await computer.advice(), possible = options.some(({ choice, works }) => choice !== "off" && works !== "no");
            return stop({
                computer: { graphics: graphics ?? "no suitable graphics card was found", comfyui: comfyui ? "open" : "not open" }, options, recommended,
                next: `Nothing has started. Making AI pictures on this computer uses its graphics card and needs many GB, so it is the user's decision. ${possible ? "Tell them in a few words what is possible here, and ask once." : `It isn't strong enough: say so, and offer another way (${OTHER_WAY.picture}).`} Save the answer with choose_local_services (aiPictures), then call this again.`,
            });
        }
        if (chosen === "off") throw new UserError("The user chose not to make AI pictures on this computer. With an account, generate_image makes them online for credits. If they want it here after all, change it with choose_local_services (aiPictures).");
        const { comfy, answer } = await openFor(IMAGE_MODELS[chosen], "picture", this.deps.find);
        return comfy ? { ready: { model: chosen, comfy } } : { answer };
    }

    async make({ model, comfy }: Ready<LocalImageModel>, { prompt, references, aspectRatio, seed = randomInt(2 ** 32), name }: AiPictureRequest, { signal, onProgress }: Work): Promise<Record<string, unknown> & SavedClip> {
        const { computer, save } = this.deps, spec = IMAGE_MODELS[model], began = Date.now(), [first] = references;
        const [width, height] = spec.sizes[aspectRatio ?? (first?.width && first.height ? nearestShape(first.width, first.height) : "9:16")];
        const files = await filesFor(spec, comfy), uploaded: string[] = [];
        for (const { path, contentType } of references) uploaded.push(await comfy.upload(path, contentType));
        const made = await comfy.run(spec.graph({ prompt, width, height, seed, references: uploaded }, files), { signal, onProgress, kind: "picture" });
        const picture = await save(name, (path) => comfy.save(made, path, signal));
        await computer.measured(model, 1, Date.now() - began);
        return { ...picture, model: spec.name, seed, tookSec: Math.round((Date.now() - began) / 1000) };
    }
}
