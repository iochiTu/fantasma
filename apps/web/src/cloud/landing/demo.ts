import type { LandingImage } from "./phone";

/**
 * The examples in the landing page's assistant demo. Each step names the tool an assistant really calls for it (tested against
 * the agent guide), so the demo can't promise something the MCP servers don't do. `clips` runs on the user's computer: the
 * online server can't see their video.
 */
export const DEMOS = [
    { id: "series", image: "reel-character", line: "cloud.landing.how.post.sample", objectPosition: "center", tools: ["save_story_script", "make_story_sheet", "make_story_takes", "render_story"] },
    { id: "ad", image: "reel-ad", line: "cloud.landing.phones.ad.line", objectPosition: "center", tools: ["estimate_cost", "generate_image", "generate_speech", "render_video"] },
    { id: "clips", image: "clip-source", line: "cloud.landing.features.clipping.lineTwo", objectPosition: "85% center", tools: ["transcribe_media", "read_transcript", "view_local_media", "make_clips"] },
] as const satisfies readonly { id: string; image: LandingImage; line: string; objectPosition: string; tools: readonly string[] }[];

export type DemoId = (typeof DEMOS)[number]["id"];
