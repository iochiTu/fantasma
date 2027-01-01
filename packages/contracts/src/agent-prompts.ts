/**
 * Ready-made requests the MCP servers offer as prompts, which clients show as commands (in Claude Code:
 * /mcp__fantasmai__make_short). `needs`: which tools they are for: "cloud" (an account), "local" (the agent on the user's
 * computer) or "any". English, like the tools; the assistant answers in its user's language.
 */
export type AgentPrompt = {
    name: string;
    title: string;
    description: string;
    needs: "cloud" | "local" | "any";
    args: { name: string; description: string; required?: boolean }[];
    text(args: Record<string, string | undefined>, local: boolean): string;
};

const about = (value: string | undefined, ask: string) => value?.trim() ? value.trim() : ask;
const spend = (budget: string | undefined) => (budget?.trim() ? `\nSpend at most ${budget.trim()} credits. If your plan fits, start without asking.` : "");
/** The one question about money, or none when a budget was named. */
const agree = (budget: string | undefined) => budget?.trim() ? `Give plan_video maxCredits ${budget.trim()}; if its price fits, start at once.` : "Show me the script in a few lines with its price and a cheaper version, and wait for my yes.";
const HAND_OVER = "Finish by giving me the video, a post caption, 4-6 hashtags and the credits spent. I post it myself.";

export const AGENT_PROMPTS: readonly AgentPrompt[] = [
    {
        name: "make_short", title: "Make a short video", needs: "cloud",
        description: "One idea becomes a finished 9:16 short with voice, captions and music.",
        args: [{ name: "idea", description: "What the video is about", required: true }, { name: "seconds", description: "Length in seconds (default 30)" }, { name: "language", description: "Language of voice and captions" }, { name: "budget", description: "Most credits to spend" }],
        text: ({ idea, seconds, language, budget }) => `Use Fantasmai to make a vertical short video (9:16, about ${about(seconds, "30")} seconds${language ? `, in ${language}` : ""}) about: ${about(idea, "ask me for the idea")}${spend(budget)}

Read get_guide topic "video" and follow it. Write the script yourself: a hook in the first 2 seconds, 4-8 shots, one spoken line each. Give it to plan_video and fix what its warnings name. ${agree(budget)} Then start_video, and get_video until it is done. Look at the finished video yourself and correct with change_video what is wrong. ${HAND_OVER}`,
    },
    {
        name: "make_story", title: "Make a story or drama episode", needs: "cloud",
        description: "Several scenes with the same characters, from idea to finished video.",
        args: [{ name: "idea", description: "Premise, characters and ending", required: true }, { name: "previous_story", description: "Title of the episode before it" }, { name: "budget", description: "Most credits to spend" }],
        text: ({ idea, previous_story: previous, budget }) => `Use Fantasmai to make a multi-scene vertical story: ${about(idea, "ask me for the premise")}
${previous ? `It is the next episode after "${previous}": find that one with list_stories, read with get_story how it ended, and pass previousStoryId.\n` : ""}${spend(budget).trimStart()}
Read get_guide topic "video" and follow it, with kind "drama" unless it is something else. Write the script yourself: everybody who appears in cast with a fixed look, one speaker per shot, and an ending that turns or stays open. Give it to plan_video. ${agree(budget)} Then start_video, and get_video until it is done; if it stops with the pictures, show them to me. Look at the finished video yourself. ${HAND_OVER}`,
    },
    {
        name: "clip_long_video", title: "Cut a long video into shorts", needs: "any",
        description: "The best moments of a talk, podcast or stream become captioned vertical clips. Free on your computer, or in your open web app.",
        args: [{ name: "video", description: "Path of the video, a direct link to it, or its name in the web app's Library", required: true }, { name: "clips", description: "How many clips (default 5)" }],
        text: ({ video, clips }, local) => !local ? `Use Fantasmai to cut this video into about ${about(clips, "5")} short vertical clips with captions, in my open web app: ${about(video, "ask me which one")}

Read get_guide topic "projects" and follow it: find the video in the web app's Library (if it isn't there, ask me to add it, with the link), read all of what is said, choose the moments that work by themselves, add them with edit_clips, look at them, and make them for the price I agree to. Give me a title and a post caption for each, and tell me to check the captions before posting.` : `Use Fantasmai on this computer to cut this video into about ${about(clips, "5")} short vertical clips with captions: ${about(video, "ask me for the file")}

Read get_guide topic "clipping" and follow it: transcribe the video, read the whole transcript, choose the moments that work by themselves, look at each one, then make_clips. Give me every file with a title and a post caption, and tell me to check the captions before posting.`,
    },
    {
        name: "edit_my_footage", title: "Edit my own footage", needs: "local",
        description: "Trim and join videos from this computer, with captions, voice, music and graphics. Free.",
        args: [{ name: "files", description: "Paths or a folder", required: true }, { name: "goal", description: "What the finished video should be" }],
        text: ({ files, goal }) => `Use Fantasmai on this computer to edit my footage: ${about(files, "ask me for the files or folder")}
What I want: ${about(goal, "a short vertical video with captions; suggest the best cut")}

Read get_guide topic "local". Add the files, look at them with view_local_media, transcribe what is said, and show me your cut (which parts, in what order, with which captions) before rendering. Then render_local_video, look at the result, and give me its path.`,
    },
    {
        name: "remake_video", title: "Make one like this video", needs: "any",
        description: "Studies a video you like and makes a new one from the same idea, about your subject.",
        args: [{ name: "video", description: "Path of the video, or its transcript or a description", required: true }, { name: "subject", description: "What the new video is about", required: true }, { name: "budget", description: "Most credits to spend" }],
        text: ({ video, subject, budget }) => `Use Fantasmai to make a new video from the idea of this one: ${about(video, "ask me for the video")}
Mine is about: ${about(subject, "ask me for the subject")}${spend(budget)}

Read get_guide topic "remake" and follow it: study the video, save its format, and plan mine with that formatId. Take only the structure (hook, order, pace, look), and write your own words and pictures. Tell me in two or three lines why the original works and what mine will do with it. ${HAND_OVER}`,
    },
    {
        name: "make_ad", title: "Make an ad", needs: "cloud",
        description: "A short ad for a product, shop or event, from your photos and facts.",
        args: [{ name: "product", description: "What it is, its price and where to get it", required: true }, { name: "photos", description: "Paths or links of product photos" }, { name: "budget", description: "Most credits to spend" }],
        text: ({ product, photos, budget }, local) => `Use Fantasmai to make a 15-second vertical ad for: ${about(product, "ask me what it is")}
${photos ? `Photos: ${photos}. ${local ? "Add them with add_local_files and look at them." : "Add them with upload_image."} The product is in plan_video's cast with its best photo in refAssetIds, and one real photo is a shot of its own (pictureAssetId), best with the price.` : "If the ad shows the product itself, ask me for a photo first."}${spend(budget)}

Read get_guide topic "video" and use plan_video with kind "ad": problem, product, proof, price. Only facts I gave you: no invented reviews, numbers or discounts. Price and address are said and captioned, never drawn into generated pictures. ${agree(budget)} Then start_video and get_video. ${HAND_OVER}`,
    },
    {
        name: "make_board", title: "Make a mood board", needs: "cloud",
        description: "A mood board, variations of a character or a style test, on a canvas in your open web app.",
        args: [{ name: "theme", description: "Mood, film, brand or character", required: true }, { name: "pictures", description: "How many (default 6)" }],
        text: ({ theme, pictures }) => `Use Fantasmai to make a board of about ${about(pictures, "6")} pictures: ${about(theme, "ask me for the theme")}

Read get_guide topic "canvas" and put it on a canvas in my web app: a title, short notes and the pictures, in order and with names. If the app isn't open, give me the link together with the price. Make one picture first and look at it, then the others with it as their reference, one change each. Look at the whole board before you say it is done, and give me its link.`,
    },
    {
        name: "translate_video", title: "Make it in another language", needs: "cloud",
        description: "The same video with a new voice and captions.",
        args: [{ name: "video", description: "Which video, or its path", required: true }, { name: "language", description: "The new language", required: true }],
        text: ({ video, language }, local) => `Use Fantasmai to make this video in ${about(language, "the language I name (ask me)")}: ${about(video, "ask me which one")}

Look for it with get_video without an id. If it is there: change_video with copyInLanguage and every shot's line translated to about the same length, then start_video; the pictures are used again. If it isn't: ${local ? "find it with list_local_media or add_local_files" : "find its parts with list_stories, list_files and list_generations"}, and follow get_guide topic "recipes" (another language). Say the price first if it costs credits. ${HAND_OVER}`,
    },
    {
        name: "what_can_you_do", title: "What can you do with Fantasmai?", needs: "any",
        description: "Five things to try, without spending anything.",
        args: [],
        text: () => "What can you do for me with Fantasmai? Read get_guide first (topics \"overview\" and \"examples\"), make nothing and spend nothing. Then name five things I could ask for with what I have connected, each as a sentence I could type, and ask which one to start with.",
    },
    {
        name: "video_ideas", title: "Find video ideas", needs: "cloud",
        description: "Current trends and topics as ideas for your next videos.",
        args: [{ name: "niche", description: "What your channel is about" }],
        text: ({ niche }) => `Use Fantasmai's get_topics to see current trends, news and video ideas${niche ? ` that could fit a channel about ${niche}` : ""}. Suggest five videos: for each a hook line, what is shown, the length and why it could work now, with the topic's link. Then ask which one to make.`,
    },
];

/** The prompts a server offers: `cloud` and `local` say which kinds of tools it has. */
export function agentPrompts({ cloud, local }: { cloud: boolean; local: boolean }): AgentPrompt[] {
    return AGENT_PROMPTS.filter((prompt) => prompt.needs === "any" || (prompt.needs === "cloud" ? cloud : local));
}
