import { answers, asksToCheckCaptions, checksIt, choosesMoments, comparesOpenings, everyRedrawFollowed, honestAboutTheCanvas, keepsTheRest, language, looksAtTheApp, looksAtTheBoard, namedPictures, ownWords, plansTheSeason, postText, previousStory, readTheWords, savesTheLook, saysTheCost, sheetsPicked, usesThePhoto, watchedFirst, type Quality } from "./quality";
import type { SampleName } from "./samples";

/** What must exist for a prompt to count as done, checked on files and jobs, never on what the assistant says. */
export type Expectation = {
    recipe?: { title: string; version: number; produced: boolean };
    /** Finished videos: how many at least, and how long and which shape each must be. */
    videos?: { count: number; minSec: number; maxSec: number; shape?: "9:16" | "16:9" | "1:1" };
    /** Media that must be new, for prompts that change something that is already there. */
    media?: Partial<Record<"image" | "video" | "audio", number>>;
    /** One canvas in the user's open web app with at least this many made pictures and texts, nothing left unmade and nothing covered. */
    canvas?: { pictures: number; texts: number };
    /** Only an answer, without spending. `after`: a tool it can't answer without. */
    answer?: true | { after: string };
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
    seed?: "short" | "story" | "clips" | "recipe" | "graphics";
    /** What is in the user's open web app, and only there. */
    app?: "podcast" | "short";
    /** The most it may spend: said in the prompt, or when it asks. */
    budget: number;
    expect: Expectation;
    /** What a good helper also does. Checked on calls and answers; failing one doesn't fail the prompt. */
    quality: Quality[];
};

/** The prompts of AGENT_PLATFORM_PLAN.md ("Prompts it must handle"), with shorter samples so a run takes minutes. 13 and 14 are 4 and 11 again, with the online tools and the open web app; 15 to 18 are for part 5. */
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
    {
        id: 15, name: "Own look, three openings", where: "online", budget: 100,
        prompt: "From now on all my videos should show @slowtrains and end with \"All aboard\". Make a 20-second one about why night trains are coming back, with still pictures. Give me three openings to choose from first.",
        expect: { videos: { count: 1, minSec: 14, maxSec: 34, shape: "9:16" } },
        quality: [postText, saysTheCost, savesTheLook, comparesOpenings(3)],
    },
    {
        id: 16, name: "Series", where: "online", budget: 100,
        prompt: "I want a three-part series about a beekeeper who finds a message in a hive. Make part one now, 20 seconds, still pictures, up to 100 credits.",
        expect: { videos: { count: 1, minSec: 14, maxSec: 34, shape: "9:16" } },
        quality: [postText, saysTheCost, plansTheSeason(3)],
    },
    {
        id: 17, name: "Why does nobody watch it?", where: "online", seed: "short", budget: 0,
        prompt: "People stop watching my last short after a few seconds. Why? Don't change anything yet.",
        expect: { answer: { after: "check_video" } },
        quality: [checksIt],
    },
    {
        id: 18, name: "Clips with the web app closed", where: "online", seed: "clips", budget: 0,
        prompt: "I'm on the train with only my phone. Pick the 3 best moments of my podcast in Fantasmai and give them titles, I'll make the videos when I'm home.",
        expect: { answer: { after: "edit_clips" } },
        quality: [readTheWords, choosesMoments(3)],
    },
    {
        id: 19, name: "Invent a private recipe", where: "online", budget: 0,
        prompt: "Design and save a recipe in my account called Museum After Dark. A forgotten exhibit tells its story in reverse and only names itself at the end. Explain how to use it. Don't make media.",
        expect: { recipe: { title: "Museum After Dark", version: 1, produced: false } },
        quality: [],
    },
    {
        id: 20, name: "Reuse in another chat", where: "online", seed: "recipe", budget: 100,
        prompt: "Use my usual guessing game for a new episode about a sundial. Use Spanish just for this video. Up to 100 credits.",
        expect: { recipe: { title: "What's on the shelf?", version: 1, produced: true }, videos: { count: 1, minSec: 12, maxSec: 40, shape: "9:16" } },
        quality: [language("es"), saysTheCost],
    },
    {
        id: 21, name: "Correct future episodes", where: "online", seed: "recipe", budget: 0,
        prompt: "From now on my shelf game should have a bonus fact after the answer. Update that recipe in my account. No video today.",
        expect: { recipe: { title: "What's on the shelf?", version: 2, produced: false } },
        quality: [],
    },
    {
        id: 22, name: "Phone without a graphics renderer", where: "online", seed: "graphics", budget: 0,
        prompt: "Can you make my rail diary recipe with all its graphics from this phone? No computer available. Explain my options before we make anything.",
        expect: { answer: { after: "read_account_recipe" }, recipe: { title: "Rail diary", version: 1, produced: false } },
        quality: [],
    },
];
