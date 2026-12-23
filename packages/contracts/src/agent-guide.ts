import { CAPTION_ANIMATIONS, RENDER_LIMITS, RENDER_SECONDS_PER_CREDIT, SERVER_RENDER_CREDIT_MULTIPLIER } from "./render";

/**
 * What Fantasmai can do, written for AI agents (Claude, ChatGPT, Codex, Cursor…). One text for every way in: the hosted
 * MCP server's and the local agent's `get_guide` tool, and `GET /v1/agent-guide` for custom GPTs and scripts. English,
 * like the tool descriptions. Tests check that it names every tool, so a new tool needs a line here.
 */
export const AGENT_GUIDE_TOPICS = ["overview", "local", "shorts", "stories", "captions", "app", "limits"] as const;
export type AgentGuideTopic = (typeof AGENT_GUIDE_TOPICS)[number];

/** `hosted`: only the cloud tools. `local`: the agent on the user's computer, without an account. `both`: that agent with an API key. */
export type AgentGuideMode = "hosted" | "local" | "both";

const HOSTED_TOOLS = `## Cloud tools (need a Fantasmai account; they spend its credits)
- Account: get_account (balance), list_models (models, lengths, sizes, prices), estimate_cost (price before starting).
- Make media: generate_image, generate_video (one clip of a few seconds), generate_speech (a voiceover).
- Uploads: upload_image, upload_audio (a public link or base64, up to 20 MB; not video).
- Shorts: draft_short (an idea becomes 3-8 shots), render_video (joins the account's files into one MP4).
- Stories: create_story, draft_story_script, draft_story_shots, make_story_sheet, list_stories, get_story, make_story_keyframe, make_story_voice_line, make_story_clip, render_story_animatic, render_story.
- Jobs and files: get_generation (follow a job), list_generations, cancel_generation, delete_asset.`;

const LOCAL_TOOLS = `## Local tools (run on the user's own computer; no account, no credits, nothing uploaded)
- add_local_files: use videos, images, audio or subtitle files that are already on this computer, or a whole folder.
- find_free_videos: search openly licensed videos (Wikimedia Commons), with their licence and author.
- download_media: save a video, image, audio or subtitle file from a direct public link.
- list_local_media, view_local_media (look at frames of a video or an image), remove_local_media.
- render_local_video: trim and join everything into one MP4 with captions, voiceovers and music, using this computer's Chrome or Edge.
- get_local_job (follow a download or render), cancel_local_job.`;

const BRIDGE_TOOLS = `## Between the cloud and this computer (need an API key)
- save_to_computer: bring a generated image, clip or voiceover here.
- render_local_story: render a cloud story here instead of on the server.
- upload_local_file: send ONE local image or audio file to the account, when a cloud model needs it (a first frame, a reference). It leaves the computer, so tell the user first.`;

const topics: Record<AgentGuideTopic, (mode: AgentGuideMode) => string> = {
    overview: (mode) => `# Fantasmai for agents
Fantasmai makes images, short clips, narrated shorts and multi-scene stories, and finishes them as captioned MP4s for TikTok, Instagram Reels, YouTube Shorts and landscape video. You plan and write; the tools make and join the media.

${[...(mode === "hosted" ? [] : [LOCAL_TOOLS]), ...(mode === "local" ? [] : [HOSTED_TOOLS]), ...(mode === "both" ? [BRIDGE_TOOLS] : [])].join("\n\n")}

## Which to use
${mode === "hosted" ? `- You are connected to the hosted server, which can't see files on the user's computer or take videos. For their own footage, online videos and free rendering, they can connect the local agent (Fantasmai web app, account menu, Agents & API, "On this computer") in Claude Code, Codex, Claude Desktop or Cursor. In the web app they can also add footage by hand in Shorts ("Add my video").`
        : `- Do everything on this computer that can be done here: files, downloads, looking at footage, joining, captions, music and rendering.
- ${mode === "both" ? "Use the cloud only to generate something new (an image, clip or voice), then save_to_computer and finish with render_local_video. Prefer render_local_video and render_local_story over render_video and render_story, which use the server and cost credits." : "Generating new AI images, clips or voices needs an API key, which isn't set. Tell the user they can create one in the Fantasmai web app (account menu, Agents & API) and put it in this server's FANTASMAI_API_KEY and FANTASMAI_API_URL settings. Everything else works without it."}`}
- Write scripts, hooks and captions yourself when you can; it is free.

More: call get_guide with a topic: ${AGENT_GUIDE_TOPICS.filter((topic) => topic !== "overview").join(", ")}.`,

    local: (mode) => mode === "hosted" ? `# Working on the user's computer
The hosted server you are connected to has no local tools. The local agent does: it is a small program (one file, needs Node.js 22+ and Chrome or Edge) that Claude Code, Codex, Claude Desktop and Cursor start on the user's computer. Setup is in the Fantasmai web app: account menu, Agents & API, "On this computer". ChatGPT and claude.ai in a browser can't start local programs.` : `# Working on the user's computer
1. Get the material.
   - The user's files: add_local_files with full paths or a folder. Files stay where they are and are never changed or uploaded.
   - Online videos: find them with find_free_videos or your own web search, then download_media with a DIRECT file link (.mp4, .webm, .mov…). A page that plays a video (YouTube, TikTok, Instagram) is not a file link and is refused.
   - Rights: use only videos the user owns, that are openly licensed, or that they have permission to use. Pass license, author and pageUrl to download_media so the credit is kept, and give the user the "credits" list from the finished render to put in their post.
2. Look before you cut: view_local_media shows you frames with their times, so you can pick what to use and write captions that match the picture. You can't hear the sound; ask the user what is said, or use their subtitle file.
3. render_local_video with clips in order. Each clip: media (id), startSec/endSec to trim, caption, voice (audio id), sound (keep its own sound), crossfade. Stills need durationSec.
4. get_local_job with waitSeconds until it is "succeeded". The result has the MP4's path on this computer.

Example: a 30 s real clip, then two AI clips
  { "aspectRatio": "9:16", "frameMode": "fill", "clips": [
    { "media": "m_talk", "endSec": 30, "sound": true, "caption": "I tried this for 30 days" },
    { "media": "m_ai1", "voice": "m_line1", "sound": false, "caption": "Here is what changed", "crossfade": true },
    { "media": "m_ai2", "voice": "m_line2", "sound": false, "caption": "Would you try it?" } ] }`,

    shorts: (mode) => `# Short videos (TikTok, Reels, Shorts)
- Shape: 9:16, 15-60 s, 3-8 shots of 3-6 s. Hook in the first 2 seconds, one idea, end with a question or a loop.
- Write the shots yourself${mode === "local" ? "." : ", or draft_short turns an idea into shots with prompts, captions and lengths."}
${mode === "local" ? "- Pictures: the user's footage, free videos and images. Voice: an audio file the user recorded.\n- render_local_video joins it all." : `- Pictures: generate_video with aspectRatio "9:16" (check durationsSec and resolutions in list_models), or generate_image for cheaper stills that slowly zoom. Start the shots at the same time, each with its own idempotencyKey.
- Consistency: make one image first and pass it as firstFrameAssetId or in referenceAssetIds.
- Voice: generate_speech for each line, and make the shot at least as long as its line.
- Follow each job with get_generation and waitSeconds.
- Join: ${mode === "both" ? "save_to_computer for each result, then render_local_video (free, stays here)." : "render_video with clips in order, each with its voiceAssetId, then captions, captionStyle and music. Pass renderOn \"server\" when you need a download link."}`}
- Finish by giving the user the video, a post caption, 4-6 hashtags${mode === "local" ? "" : " and the credits spent"}.`,

    stories: (mode) => mode === "local" ? `# Stories
Multi-scene stories with a fixed cast are made with the cloud tools, which need an API key. Without one, build the story from local files with render_local_video.` : `# Stories and series (several scenes, recurring characters)
1. create_story (9:16 unless told otherwise), then draft_story_script (logline, cast, locations, scenes), then draft_story_shots for each scene.
2. make_story_sheet for the main characters and places, so they look the same in every shot.
3. For each shot: make_story_keyframe, make_story_voice_line (if it has a line), then make_story_clip once the keyframe is done. A "continue" shot starts from the end of the clip before it, so make that one first.
4. render_story_animatic is a quick preview from stills. ${mode === "both" ? "render_local_story renders the preview or the finished story on this computer, free." : "render_story makes the finished video."}
5. Next episode: create_story with previousStoryId keeps the cast, places and style.
get_story shows every shot and which takes are ready. Editing a story's text by hand is done by the user in the apps.`,

    captions: (mode) => `# Captions
- captionStyle: position (bottom, center, top), size (small, medium, large), color, outlineColor, animation (${CAPTION_ANIMATIONS.join(", ")}) and highlightColor. For social video: { "position": "center", "size": "large", "animation": "pop", "color": "#FFFFFF", "highlightColor": "#FFE600" }.
- Keep a caption to about 90 characters; "\\n" breaks a line.
- captions: a list of { text, startSec, endSec } on the finished video's timeline.
${mode === "hosted" ? "" : `- In render_local_video, a clip's "caption" is shown for exactly that clip, with no time to work out.
- subtitles: a .srt or .vtt file added with add_local_files or download_media. On a clip ("subtitles") its times follow that clip and its trim; on the whole video its times are the finished video's.
`}- Fantasmai doesn't transcribe speech. For what a real person says, ask the user, use a subtitle file, or use your own transcription tool if you have one.
- watermark: the creator's @handle in the top-left corner.`,

    app: () => `# What the user can do in the Fantasmai app
You can't open or change these screens, but you can tell the user where to go.
- Home and Shorts Studio: Easy Mode (Idea & Style, Story & Cast, Preview & Export) or Pro Studio (script, storyboard, timeline). AI or handwritten scripts, templates, caption styles, built-in music and sound effects, "Add my video" for their own footage with "Keep original sound", three alternative hooks, lip-sync for speaking shots, and series episodes. Exports are made in their browser.
- Stories: script, cast and look, storyboard, voice lines, clips, and a timeline with trims, transitions and music. "From your phone" brings in stories kept in the account, including the ones you made.
- Canvas: an infinite board for images, videos and notes, with its own assistant panel.
- Create: single images, videos and speech.
- Assets: their files, kept in that browser. They can drag a video you rendered from its folder into Assets or a short.
- Topics & news: trends and video ideas in the sidebar, filtered by genre.
- Cloud storage (account menu): the files the account keeps, their size and cost, and deleting them.
- Agents & API (account menu): API keys with credit caps, connected apps, this agent's setup, and "Render agents' videos in this browser".
- Use your own API keys: canvas, Create and Stories on the user's own providers, without Fantasmai credits.
- Phone app: Quick Clip, Short Story, Stories, Image Studio and the account's Library.
- Buying credits, deleting the account, and backups are done by the user in the app. Posting to social networks is done by the user or your own tools.`,

    limits: (mode) => `# Limits and costs
- A finished video: up to ${RENDER_LIMITS.maxDurationSec} s, ${RENDER_LIMITS.clips} clips, ${RENDER_LIMITS.captions} captions, 720p or 1080p, 16:9, 9:16 or 1:1, 30 fps MP4.
${mode === "hosted" ? "" : `- Local renders and downloads are free. A local file may be up to 2 GB. One render runs at a time.
- Local rendering needs Google Chrome or Microsoft Edge. Windows and macOS work; Chrome on Linux usually can't make the sound track.
`}${mode === "local" ? "" : `- Generating costs credits: held when a job starts, charged only for what succeeds. Check estimate_cost and tell the user before a large batch.
- Joining in the cloud costs ${SERVER_RENDER_CREDIT_MULTIPLIER} credits per started ${RENDER_SECONDS_PER_CREDIT} s on the server, or 1 in the user's open web app.
- Files kept in the account use its cloud storage. Past a free amount they can cost credits every 30 days: get_account shows storage.usedBytes and, when storage has a price, storage.pricing. Tell the user before uploading files there, and offer to delete_asset the ones they no longer need. Files on their computer cost nothing.
- Pass an idempotencyKey to every paid call, so trying again never pays twice.
- Prompts and generated media are checked for safety. If something is refused, change the request; don't look for a way around it.
`}- Never put real people into made-up situations, or use footage, music or voices the user has no right to.
- Finished videos that contain AI-generated media are labelled as AI-generated in the file. Also tell the user to use the platform's AI label when they post.`,
};

/** The guide for one topic, or all of it with "all". */
export function agentGuide(topic: AgentGuideTopic | "all" = "overview", mode: AgentGuideMode = "hosted"): string {
    return topic === "all" ? AGENT_GUIDE_TOPICS.map((name) => topics[name](mode)).join("\n\n") : topics[topic](mode);
}
