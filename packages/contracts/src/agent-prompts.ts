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
const HAND_OVER = "Finish by giving me the video, a post caption, 4-6 hashtags and the credits spent. I post it myself.";

export const AGENT_PROMPTS: readonly AgentPrompt[] = [
    {
        name: "make_short", title: "Make a short video", needs: "cloud",
        description: "One idea becomes a finished 9:16 short with voice, captions and music.",
        args: [{ name: "idea", description: "What the video is about", required: true }, { name: "seconds", description: "Length in seconds (default 30)" }, { name: "language", description: "Language of voice and captions" }],
        text: ({ idea, seconds, language }, local) => `Use Fantasmai to make a vertical short video (9:16, about ${about(seconds, "30")} seconds${language ? `, in ${language}` : ""}) about: ${about(idea, "ask me for the idea")}

1. Read get_guide topic "shorts". Write the script yourself: a hook in the first 2 seconds, 4-8 shots, one spoken line and one caption each. Show it to me with the price (estimate_cost) and wait for my yes.
2. Make the pictures, look at them with view_files, and fix weak ones before paying for clips.
3. Make the voice lines and clips, then join everything with captions and music (${local ? "save_to_computer, then render_local_video" : "render_video"}).
4. Look at the finished video yourself. ${HAND_OVER}`,
    },
    {
        name: "make_story", title: "Make a story or drama episode", needs: "cloud",
        description: "Several scenes with the same characters, from idea to finished video.",
        args: [{ name: "idea", description: "Premise, characters and ending", required: true }, { name: "previous_story", description: "Title of the episode before it" }],
        text: ({ idea, previous_story: previous }, local) => `Use Fantasmai to make a multi-scene vertical story: ${about(idea, "ask me for the premise")}
${previous ? `It is the next episode after "${previous}": find that one with list_stories and pass previousStoryId.\n` : ""}
Read get_guide topic "stories" and follow it. Write the script yourself with save_story_script and show it to me with the price of everything (missingCredits). Then draw a sheet for each main character, pick it, and make the keyframes. Show me the stills and the price of the clips before making them (make_story_takes with estimateOnly). Then make voice lines and clips, add music and captions, and finish with ${local ? "render_local_story" : "render_story"}. ${HAND_OVER}`,
    },
    {
        name: "clip_long_video", title: "Cut a long video into shorts", needs: "local",
        description: "The best moments of a talk, podcast or stream become captioned vertical clips. Free, on this computer.",
        args: [{ name: "video", description: "Path of the video, or a direct link to it", required: true }, { name: "clips", description: "How many clips (default 5)" }],
        text: ({ video, clips }) => `Use Fantasmai on this computer to cut this video into about ${about(clips, "5")} short vertical clips with captions: ${about(video, "ask me for the file")}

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
