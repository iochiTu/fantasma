import type { BuiltinBgmId } from "./builtin-audio";
import type { AspectRatio, SpeechVoice } from "./catalog";
import type { ProductionKind, ProductionVersion } from "./productions";

/**
 * The templates of the web's Shorts and of plan_video's `template` (AGENT_PLATFORM_PLAN.md, part 5): how a video of that sort looks and
 * sounds, and what each of its shots is for. The web fills them with example texts of its own (`templates.ts` there); an assistant, or
 * our text model, writes the shots about the user's subject.
 */
export const VIDEO_TEMPLATES = {
    ad: { style: "minimal", voice: "friendly-man", beats: ["reveal", "detail", "offer"], roles: ["product"] },
    faceless: { style: "documentary", voice: "calm-woman", beats: ["hook", "clear", "sort", "focus", "result"], roles: [] },
    drama: { style: "cinematic", voice: "calm-woman", beats: ["arrival", "reply", "clue", "denial", "twist"], roles: ["lead", "partner"] },
    news: { style: "documentary", voice: "wise-woman", beats: ["headline", "source", "context", "impact", "outlook"], roles: [] },
    animation: { style: "anime", voice: "patient-man", beats: ["spark", "chase", "fall", "rescue", "glow"], roles: ["hero"] },
    explainer: { style: "minimal", voice: "friendly-man", beats: ["question", "frame", "sequence", "demo", "recap"], roles: [] },
    realEstate: { style: "documentary", voice: "calm-woman", beats: ["exterior", "living", "kitchen", "bedroom", "tour"], roles: ["property"] },
    presenter: { style: "minimal", voice: "calm-woman", beats: ["welcome", "overhead", "tip", "comparison", "signoff"], roles: ["host"] },
} as const satisfies Record<string, { style: string; voice: SpeechVoice; beats: readonly string[]; roles: readonly string[] }>;

export type VideoTemplateId = keyof typeof VIDEO_TEMPLATES;
export const VIDEO_TEMPLATE_IDS = Object.keys(VIDEO_TEMPLATES) as [VideoTemplateId, ...VideoTemplateId[]];

/** What a template means for a whole video: its kind (which sets what isn't said here), and what each shot does, for whoever writes it. */
export const VIDEO_TEMPLATE_PLANS: Record<VideoTemplateId, {
    kind: ProductionKind; targetSec: number; aspectRatio: AspectRatio; version?: ProductionVersion; music?: BuiltinBgmId;
    /** For the assistant: when to take it. */
    for: string;
    /** One for each beat, in order. */
    shots: readonly string[];
    rules: string;
}> = {
    ad: {
        kind: "ad", targetSec: 15, aspectRatio: "9:16", for: "a product",
        shots: ["the product appears out of the dark or into the frame, with a question", "one detail up close, in use", "the product by itself, with the offer and where to get it"],
        rules: "Use only the facts given: invent no price, number, review or discount.",
    },
    faceless: {
        kind: "short", targetSec: 30, aspectRatio: "9:16", version: "pictures", for: "tips and how-tos without anybody in the picture",
        shots: ["the mess or problem, seen from above", "step one", "step two", "step three", "the same view as shot 1, solved"],
        rules: "No people, hands or faces in any picture.",
    },
    drama: {
        kind: "drama", targetSec: 30, aspectRatio: "9:16", for: "two people and a twist",
        shots: ["one arrives with a reproach", "the other answers, seen from the opposite side", "a small object that doesn't fit, up close", "the other avoids the answer", "the twist, on a face"],
        rules: "Two people take turns: dialogue, one speaker a shot, at most 12 words.",
    },
    news: {
        kind: "short", targetSec: 30, aspectRatio: "9:16", music: "storytime", for: "something that happened",
        shots: ["what happened", "who says so", "what it was like before", "whom it changes something for", "what happens next"],
        rules: "Only facts from the brief, with the source named in shot 2. Pictures are illustrations, never made-up footage of the event.",
    },
    animation: {
        kind: "short", targetSec: 30, aspectRatio: "9:16", music: "anime", for: "a small tale with one drawn hero",
        shots: ["the hero loses something", "the chase", "it falls where nobody goes", "the hero has an idea", "everything is better than before"],
        rules: "One hero in every shot, told by a narrator.",
    },
    explainer: {
        kind: "explainer", targetSec: 30, aspectRatio: "16:9", for: "how something works",
        shots: ["the question, with the object on a table", "the first building block", "how the blocks follow each other", "it works", "what to try or remember"],
        rules: "One idea a shot, shown with simple things. State only facts you are sure of.",
    },
    realEstate: {
        kind: "short", targetSec: 30, aspectRatio: "16:9", music: "minimal", for: "a home to sell or rent, best with the user's photos",
        shots: ["the way to the entrance", "the living room", "the kitchen", "a bedroom", "outside again, with how to book a viewing"],
        rules: "Show the user's own photos as they are (pictureAssetId). Invent no size, price or view.",
    },
    presenter: {
        kind: "short", targetSec: 30, aspectRatio: "9:16", for: "one person explaining something",
        shots: ["the presenter with the object, asking a question", "the object from above, nobody in the picture", "the presenter shows the trick", "both versions side by side, nobody in the picture", "the presenter's advice"],
        rules: "One presenter in cast, in shots 1, 3 and 5.",
    },
};

/** Beats that hold still in the web's version, since something is read or compared in them. */
export const STILL_BEATS: ReadonlySet<string> = new Set(["offer", "source", "outlook", "question", "frame", "sequence", "recap", "comparison"]);

/** The template in words, for the text model that writes a script from the brief. */
export function templateNote(id: VideoTemplateId): string {
    const { shots, rules } = VIDEO_TEMPLATE_PLANS[id];
    return `Exactly ${shots.length} shots in this order: ${shots.map((shot, index) => `${index + 1}. ${shot}`).join("; ")}. ${id === "drama" ? "" : "Every shot has a voiceover line of at most 14 words, no dialogue. "}${rules}`;
}

/** Every template in a line of its own, for assistants. */
export const templateList = () => VIDEO_TEMPLATE_IDS.map((id) => {
    const { for: use, targetSec, aspectRatio, shots, rules } = VIDEO_TEMPLATE_PLANS[id];
    return `- ${id} (${use}; ${targetSec} s, ${aspectRatio}): ${shots.map((shot, index) => `${index + 1}. ${shot}`).join("; ")}. ${rules}`;
}).join("\n");
