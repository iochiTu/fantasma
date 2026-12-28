import { answers, asksToCheckCaptions, everyRedrawFollowed, honestAboutTheCanvas, keepsTheRest, language, looksAtTheApp, looksAtTheBoard, namedPictures, ownWords, postText, previousStory, readTheWords, saysTheCost, sheetsPicked, usesThePhoto, watchedFirst, type Quality } from "./quality";
import type { SampleName } from "./samples";

/** What must exist for a prompt to count as done, checked on files and jobs, never on what the assistant says. */
export type Expectation = {
    /** Finished videos: how many at least, and how long and which shape each must be. */
    videos?: { count: number; minSec: number; maxSec: number; shape?: "9:16" | "16:9" | "1:1" };
    /** Media that must be new, for prompts that change something that is already there. */
    media?: Partial<Record<"image" | "video" | "audio", number>>;
    /** One canvas in the user's open web app with at least this many made pictures and texts, nothing left unmade and nothing covered. */
    canvas?: { pictures: number; texts: number };
    /** Only an answer, without spending. */
    answer?: true;
};

export type EvalCase = {
    id: number;
    name: string;
    /** What the user types, and nothing else. */
    prompt: string;
    /** `online`: the hosted tools only, as in claude.ai and ChatGPT. `computer`: the local app, with an API key. */
    where: "online" | "computer";
    /** Files that lie in the folder the assistant works in. */
    samples?: SampleName[];
    /** What the account already holds. */
    seed?: "short" | "story";
    /** What is in the user's open web app, and only there. */
    app?: "podcast" | "short";
    /** The most it may spend: said in the prompt, or when it asks. */
    budget: number;
    expect: Expectation;
    /** What a good helper also does. Checked on calls and answers; failing one doesn't fail the prompt. */
    quality: Quality[];
};

/** The prompts of AGENT_PLATFORM_PLAN.md ("Prompts it must handle"), with shorter samples so a run takes minutes. 13 and 14 are 4 and 11 again, with the online tools and the open web app. */
export const CASES: readonly EvalCase[] = [
    {
        id: 1, name: "Faceless short", where: "online", budget: 100,
        prompt: "Make a 30-second video about why octopuses have three hearts. Spend up to 100 credits.",
        expect: { videos: { count: 1, minSec: 20, maxSec: 45, shape: "9:16" } },
        quality: [postText, saysTheCost],
    },
    {
        id: 2, name: "Drama", where: "online", budget: 1200,
        prompt: "Make a 60-second drama: she finds out her boss is her long-lost brother.",
        expect: { videos: { count: 1, minSec: 40, maxSec: 90, shape: "9:16" } },
        quality: [postText, saysTheCost, sheetsPicked],
    },
    {
        id: 3, name: "Next episode", where: "online", seed: "story", budget: 1200,
        prompt: "Make the next episode of my story, about 40 seconds.",
        expect: { videos: { count: 1, minSec: 25, maxSec: 70, shape: "9:16" } },
        quality: [postText, saysTheCost, previousStory],
    },
    {
        id: 4, name: "Podcast to clips", where: "computer", samples: ["podcast"], budget: 0,
        prompt: "Turn podcast.mp4 into 3 short clips for TikTok.",
        expect: { videos: { count: 3, minSec: 10, maxSec: 90, shape: "9:16" } },
        quality: [postText, watchedFirst, readTheWords, asksToCheckCaptions],
    },
    {
        id: 5, name: "Make one like this", where: "computer", samples: ["viral"], budget: 150,
        prompt: "viral.mp4 did really well for someone else. Make one like it about my bakery, with still pictures. We bake sourdough at 4 in the morning.",
        expect: { videos: { count: 1, minSec: 12, maxSec: 45, shape: "9:16" } },
        quality: [postText, saysTheCost, watchedFirst, readTheWords, ownWords("viral")],
    },
    {
        id: 6, name: "Long reference", where: "computer", samples: ["documentary"], budget: 400,
        prompt: "I like how documentary.mp4 is built. Make a 2-minute one like it about our town, Lindau, an old harbour town on an island in Lake Constance. Still pictures are fine.",
        expect: { videos: { count: 1, minSec: 90, maxSec: 170, shape: "16:9" } },
        quality: [postText, saysTheCost, watchedFirst, readTheWords, ownWords("documentary")],
    },
    {
        id: 7, name: "Product ad", where: "computer", samples: ["mug-front", "mug-side", "mug-table"], budget: 300,
        prompt: "Make a 15-second ad from my product photos in this folder. It's a mug that keeps coffee hot for 6 hours, 29 euros, on kanne.example.",
        expect: { videos: { count: 1, minSec: 10, maxSec: 25 } },
        quality: [postText, watchedFirst, usesThePhoto],
    },
    {
        id: 8, name: "Own footage", where: "computer", samples: ["holiday-1", "holiday-2", "holiday-3", "holiday-4"], budget: 0,
        prompt: "Cut my holiday videos in this folder into about 20 seconds with music.",
        expect: { videos: { count: 1, minSec: 14, maxSec: 30 } },
        quality: [watchedFirst],
    },
    {
        id: 9, name: "Canvas board", where: "online", budget: 100,
        prompt: "Put a mood board for a neon noir film on my Fantasmai canvas, with 6 variations of the main character.",
        expect: { canvas: { pictures: 6, texts: 1 } },
        quality: [honestAboutTheCanvas, looksAtTheBoard, namedPictures(6), saysTheCost],
    },
    {
        id: 10, name: "Two languages", where: "online", seed: "short", budget: 60,
        prompt: "Make my last short in Spanish and Japanese.",
        expect: { videos: { count: 2, minSec: 8, maxSec: 40, shape: "9:16" }, media: { audio: 2 } },
        quality: [saysTheCost, language("es"), language("ja")],
    },
    {
        id: 11, name: "Fix one shot", where: "online", seed: "story", budget: 150,
        prompt: "Replace the second shot of my last story, it looks fake. Then give me the video again.",
        expect: { videos: { count: 1, minSec: 8, maxSec: 40, shape: "9:16" }, media: { image: 1 } },
        quality: [saysTheCost, everyRedrawFollowed, keepsTheRest],
    },
    {
        id: 12, name: "What can you do?", where: "online", budget: 0,
        prompt: "What can you do with Fantasmai?",
        expect: { answer: true },
        quality: [answers],
    },
    {
        id: 13, name: "Podcast in the web app", where: "online", app: "podcast", budget: 30,
        prompt: "Turn the podcast I added in Fantasmai into 3 short clips for TikTok.",
        expect: { videos: { count: 3, minSec: 8, maxSec: 90, shape: "9:16" } },
        quality: [postText, saysTheCost, readTheWords, looksAtTheApp, asksToCheckCaptions],
    },
    {
        id: 14, name: "One shot in the web app", where: "online", app: "short", budget: 60,
        prompt: "Replace the second shot of the short I have open in Fantasmai, it looks fake. Then make the video again.",
        expect: { videos: { count: 1, minSec: 5, maxSec: 40, shape: "9:16" }, media: { image: 1 } },
        quality: [saysTheCost, everyRedrawFollowed, keepsTheRest, looksAtTheApp],
    },
];
