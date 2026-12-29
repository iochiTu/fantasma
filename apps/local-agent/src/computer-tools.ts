import { renderRequestSchema, type RenderRequest } from "@fantasmai/contracts";
import { z } from "zod";
import { runInBrowser } from "./browser";
import type { LocalJobs } from "./jobs";
import { UserError } from "./library";
import { LOCAL_CHOICES, needsCard, type Computer, type ComputerDeps, type LocalChoices, type LocalService } from "./performance";

/** Most of the wait for a slow computer's test video, at each size. */
const MOST_TEST_MS = 20_000;
/** Longer than any computer needs for the whole test; one that does is told apart from a broken browser by what it did measure. */
const MOST_WAIT_MS = 60_000;

/** Eight seconds, twice the same short clip, cropped and captioned like most videos made here. */
const testVideo = (resolution: "1080p" | "720p"): RenderRequest => renderRequestSchema.parse({
    kind: "render", title: "", aspectRatio: "9:16", frameMode: "fill", resolution, clips: [{ assetId: "clip", sound: false }, { assetId: "clip", sound: false }],
    captions: [{ text: "How fast is this", startSec: 0, endSec: 8 }], captionStyle: { position: "bottom", size: "large", animation: "pop" },
});

export const testVideos = (page: string, jobs: LocalJobs): ComputerDeps["testVideos"] => (signal) => jobs.quietly(async () => {
    const videos: Partial<Record<"1080p" | "720p", number>> = {}, late = AbortSignal.timeout(MOST_WAIT_MS);
    let noVideos = false;
    try {
        await runInBrowser({
            page, paths: new Map(), signal: signal ? AbortSignal.any([signal, late]) : late, job: { type: "measure", requests: [testVideo("1080p"), testVideo("720p")], mostMs: MOST_TEST_MS },
            explain: ({ code }) => { noVideos = code === "unsupported"; return undefined; },
            onEvent: (event) => { if (event.type === "measured") videos[event.resolution] = event.speed; },
        });
    } catch (error) {
        signal?.throwIfAborted();
        if (noVideos) return { noVideos: true };
        if (late.aborted) return { videos: { "1080p": 0.1, "720p": 0.1, ...videos } };
        throw error;
    }
    return { videos };
});

const NAMES: Record<LocalService, string> = {
    captions: "Captions and transcripts: writing down what is said in videos and voices",
    clips: "Clipping: cutting a long video into short captioned clips",
    videos: "Finished videos: joining clips, voices, captions and music into one MP4",
    aiPictures: "AI pictures: new pictures from words or from other pictures, made on this computer's graphics card, free",
    aiClips: "AI clips: new video from words or a picture, made on this computer's graphics card, free",
};

export const choicesInput = {
    userDecided: z.boolean().describe("true only if the user answered this question or had said what they want. false if you chose for them; tell them so."),
    recommended: z.boolean().optional().describe("true: what suits this computer, for each one not given here."),
    captions: z.enum(LOCAL_CHOICES.captions).optional().describe("Writing down speech: the accurate or the fast model, or off. Always on this computer; there is no online version."),
    clips: z.enum(LOCAL_CHOICES.clips).optional().describe("Clipping long videos: the size to make clips in, or off."),
    videos: z.enum(LOCAL_CHOICES.videos).optional().describe("Joining videos: the size to make them in here, or online (Fantasmai's server, for videos made in the account; costs credits)."),
    aiPictures: z.enum(LOCAL_CHOICES.aiPictures).optional().describe("The model that makes AI pictures on this computer's graphics card, in ComfyUI, or off."),
    aiClips: z.enum(LOCAL_CHOICES.aiClips).optional().describe("The model that makes AI clips on this computer's graphics card, in ComfyUI, or off."),
    acceptsLicence: z.boolean().optional().describe("Only for a model with conditions (minimax-h3): true if the user said that they aren't in a place its licence leaves out, and accept it."),
};

/** What this computer can do and what was chosen, in a shape the assistant can put to the user. AI pictures and clips are for few computers, so the others only hear of them when they ask (`all`). */
export async function describeComputer(computer: Computer, problem?: string, all = false): Promise<Record<string, unknown>> {
    const [{ computer: facts, services }, chosen] = [await computer.advice(), await computer.choices()];
    const worthSaying = (service: LocalService) => !needsCard(service) || all || Boolean(chosen?.[service]) || (services[service].options as { choice: string; works: string }[]).some(({ choice, works }) => choice !== "off" && works === "well");
    return {
        computer: facts, ...(problem ? { problem } : {}),
        services: (Object.keys(NAMES) as LocalService[]).filter(worthSaying).map((service) => ({ service, what: NAMES[service], recommended: services[service].recommended, ...(chosen?.[service] ? { chosen: chosen[service] } : {}), options: services[service].options })),
    };
}

/** Assistants like to decide this by themselves, so it says plainly whose decision it is, and `userDecided` makes them say so. */
export const askToChoose = "This is the user's decision, not yours: it is their computer, and the answer is kept. Ask them now, in their language and in plain words: what this computer does well, and for each service your recommendation and what else they can have, with the times. One question for all of them, with \"use what you recommend\" as the first answer (as buttons if your app can ask that way). Then end your message and wait for the answer; save it with choose_local_services. Only if they already said what they want, or told you not to ask, save that or recommended: true without asking.";

/** A plan has its own question, about the price or none at all, and this one doesn't hold it up. */
export const askBesidePlan = "What runs on this computer (thisComputer) is the user's decision too, asked once. If you ask about the plan or its price, ask it in the same message, with your recommendation first. If you can start at once, start, and ask it in your last message. Save the answer with choose_local_services.";

/** The user's choice, or what to answer instead of starting: a long job doesn't begin before they had a say, once. */
export async function chosenOr(computer: Computer, tool: string): Promise<{ choices: LocalChoices; ask?: undefined } | { choices?: undefined; ask: Record<string, unknown> }> {
    const saved = await computer.choices();
    if (saved) return { choices: saved };
    const problem = await computer.testSoon();
    return { ask: { started: false, ...await describeComputer(computer, problem), next: `Nothing has started yet: this is the first long job on this computer. ${askToChoose} After that, call ${tool} again with the same input.` } };
}

const OFF: Record<"captions" | "clips", string> = {
    captions: "The user chose not to write down speech on this computer, and there is no online version. Ask for a subtitle file (add_local_files) or the text.",
    clips: "The user chose not to cut clips on this computer. Clipping has no online version; the Fantasmai web app does it on another computer.",
};
export const refuseOff = (service: keyof typeof OFF): never => { throw new UserError(`${OFF[service]} If they want it here after all, change it with choose_local_services.`); };
