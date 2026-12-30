# Agent platform: everything in Fantasmai, run by the user's own assistant

**Approved on 2026-12-27, all seven decisions as recommended. Parts 0 to 4 are built, not deployed; what they gave is under
[Results](#results). Parts 5 to 7 are not started.**

The goal: a person who isn't technical types one sentence into Claude, ChatGPT, Codex or Cursor, and gets a finished video, a set of
clips, or a filled canvas. The assistant knows what Fantasmai can do, chooses the way, names the price once, does the work and
checks the result. With the local app it can also study a video the user has, short or long, and make a new one from the same idea.

This replaces "Next: list Fantasmai in the claude.ai and ChatGPT connector directories" in [PLAN.md](PLAN.md) §4.7. It builds on
[AGENT_RENDER_PLAN.md](AGENT_RENDER_PLAN.md), [CLIPPING_PLAN.md](CLIPPING_PLAN.md), [CODE_CLIPS_PLAN.md](CODE_CLIPS_PLAN.md) and
[LOCAL_FIRST_PLAN.md](LOCAL_FIRST_PLAN.md).

## Decisions

| # | Question | Decided | Why |
| --- | --- | --- | --- |
| 1 | How an assistant reaches the canvas, Shorts, Stories and Clipping in the web app | **Through the user's open tab**, after they turn on "Let my assistants use this browser" (off at first). Every change shows on screen and can be undone | Your projects stay in the browser, as LOCAL_FIRST_PLAN says. The other way is to store all projects on the server, which changes that promise |
| 2 | Who carries a one-sentence video to the end | **Our server**, as a "production" with a price limit it can't go over. The local app follows the same steps on the computer | Today the assistant makes 10 to 40 calls itself. If the chat closes, the work stops halfway |
| 3 | How often it asks the user | **Once: the plan and its price.** Not at all if the user already named a budget and the plan fits it. Above 500 credits it stops a second time to show the pictures, before the expensive clips | One sentence should be enough, but nobody should be surprised by a bill |
| 4 | "Copy the idea" of another video | **Structure only**: hook, order, pace, shot types, caption style, kind of music. Never its footage, wording, characters, music or a real person's face or voice. The user's own videos may be reused fully | Copyright covers the expression and not the idea ([US Copyright Office](https://www.copyright.gov/help/faq/faq-protect.html)). A close copy is a risk for the user and for us |
| 5 | Links to YouTube and TikTok as references | **No downloading**, as in CLIPPING_PLAN decision 5. The user gives a file or a permitted direct link | Both forbid it without permission ([YouTube](https://www.youtube.com/static?template=terms), [TikTok](https://www.tiktok.com/legal/page/us/terms-of-service/en)) |
| 6 | Where people get it | **ChatGPT's directory, plus our own channels for Claude** (custom connector, own plugin marketplace, one-click file for Claude Desktop) | Claude's directory refuses us, see "What we can't change" |
| 7 | Clipping projects in the account | **Yes, the text only**, never the video (CLIPPING_PLAN decision 2) | Without it the phone and online assistants never see a clipping project |

## What we can't change

Read on 2026-12-27. These shaped the plan.

- **Claude's directory doesn't accept us.** Its [policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy)
  rules out software that uses AI models to generate images, video or audio, with an exception for design aids such as slides and
  logos. People can still add our address as a custom connector, install our plugin from
  [our own marketplace](https://claude.com/docs/plugins/platform-support.md), or open a
  [`.mcpb` file](https://claude.com/docs/connectors/building/mcpb.md) in Claude Desktop.
- **ChatGPT's directory looks possible.** I found no rule against AI media in its
  [guidelines](https://developers.openai.com/plugins/plugin-guidelines), but a plugin **may not sell credits** or push upgrades. It
  needs a verified identity, OAuth, a demo account, a recording, and 5 good and 3 bad test cases
  ([submission](https://developers.openai.com/plugins/deploy/submission)).
- **Our local app can't go into ChatGPT's directory yet.** Plugins with a local server are
  [limited to approved partners](https://developers.openai.com/plugins/deploy/desktop-only).
- **ChatGPT Plus and Pro are unclear.** OpenAI's [help page](https://help.openai.com/en/articles/12584461-apps-in-chatgpt) names Business,
  Enterprise and Edu for custom MCP servers. Other sources disagree about Plus and Pro. Part 0 tries it with a real account.
- **GPT Actions allow 30 operations and we use 29.** So everything new here is an MCP tool, not a REST route for GPTs.
- **A finished video was at most 5 minutes**, 60 clips. Since part 6 it is 20 minutes, joined on the user's computer; our server and phones keep 5 minutes (`SERVER_RENDER_LIMITS`).

## Where we are

Assistants have 37 online tools and 22 local ones (three of those only with an API key). That covers a lot, but not the app itself.

| What people do | Online (MCP) | On the computer (local app) | Missing |
| --- | --- | --- | --- |
| Images, clips, voices, music | Yes | Yes, with an API key | – |
| Stories: script, cast, pictures, voice, clips, video | Yes, step by step | Yes, with a free render | One call that does it all |
| Shorts | Yes, by hand from single clips | Yes | The Shorts Studio's own projects, templates, seasons, dubbing, retention check, covers and branding |
| Clips from a long video | No | Yes | Online, and the web's Clipping projects |
| Edit the user's own footage, titles and charts made with code | No | Yes | – |
| **Infinite canvas** | **No** | **No** | Everything. Its 13 tools work only with upstream's local server, never with the hosted web app |
| **Study a reference video** | **No** | Frames and transcript only | Cuts, pace, structure, and a saved result to build from |
| Help for the assistant | One guide, 5 prompts | The same | Skills for each job, full examples |
| Setup | An address or a key, and terminal commands | Node 22, a downloaded file, JSON | Something a non-technical person can do |
| Proof that it works | Unit tests | Unit tests, one browser test | A test that a single sentence gives a finished video |

One bug found on the way: `create_story` shows assistants the raw text `${STORY_LIMITS.minTargetSec}` instead of the number
(`apps/api/src/mcp-stories.ts:56`, a normal string where a template string is needed). Part 0 fixes it.

## What a person will see

> **User:** Make me a 30-second video about why octopuses have three hearts. Spend up to 100 credits.

1. The assistant loads the matching skill, picks a format, and sends `plan_video`.
2. Fantasmai answers with the script, the look and a price: about 60 credits with moving pictures, about 400 with AI video.
3. The moving-picture version fits the 100 credits the user named, so it starts and says so in one line. Without a budget it asks once.
4. The server makes pictures, voice, captions and the final video. The user can close the chat; the phone app sends a notification.
5. The assistant looks at the result, fixes what is wrong inside the budget, and hands over the video with a title, a description and
   hashtags. The user posts it.

### Prompts it must handle

These are also the acceptance tests of part 0. Prices are estimates from today's price list, where a credit costs the user about $0.01 (AI video 12 credits a second,
pictures 5 to 8 each, a voice 15 per 1,000 characters, a render 1 per 10 seconds on the user's device and 2 on our server).

| # | What the user types | What happens | Where | Credits, about |
| --- | --- | --- | --- | --- |
| 1 | "Make a 30-second video about why octopuses have three hearts" | Faceless short from still pictures that move, voice, captions, music | Online or local | 60, or 400 with AI video |
| 2 | "A 60-second drama: she finds out her boss is her long-lost brother" | Cast, places, scenes, clips with dialogue | Online or local | 850 |
| 3 | "Make the next episode" | Keeps cast, places and look, ends on a new cliffhanger | Online or local | 850 |
| 4 | "Turn this podcast into 8 clips" | Transcript, best moments, framing, captions | Local, or the open web app once the user has added the file there | 0 local, about 5 a clip on the web |
| 5 | "Here is a video that did well. Make one like it about my bakery" | Studies the structure, writes a new script, makes it | Local, or an upload | 60 to 400 |
| 6 | "I like how this 40-minute documentary is built. Make a 5-minute one about our town" | Studies the chapters, plans chapters, asks for the budget | Local | 500 with pictures, 4,100 with AI video |
| 7 | "A 15-second ad from these three product photos" | Hook, benefit, call to action, the real product in each shot | Online or local | 50 to 250 |
| 8 | "Cut my holiday videos into one minute with music" | Looks at the footage, picks, trims, adds titles | Local | 0 |
| 9 | "Put a mood board for a neon noir film on my canvas, with 6 variations of the main character" | Notes, pictures and links appear on the open canvas | The open web app | 50 |
| 10 | "Make my last short in Spanish and Japanese" | New voice and captions, same pictures | Online or local | 10 each |
| 11 | "Replace the second shot, it looks fake" | Finds the project, remakes one shot, renders again | Wherever it was made | 10 to 80 |
| 12 | "What can you do with Fantasmai?" | A short answer with five things to try, no spending | Everywhere | 0 |

## The pieces

```
 Claude · ChatGPT · Codex · Cursor                   the user's assistant
        │  skills say how, examples show it  (A)
        │
        ├── online MCP ──► productions (B) ──► models, voices, server render
        │        │
        │        └── app link (D) ──► the user's open tab: canvas, Shorts, Stories, Clipping
        │
        └── local app ──► study a video (C) · clips · own footage · code clips · free render
```

### A. Skills, examples and easy setup

**One plugin for every assistant.** `agent-plugins/fantasmai/` has one long skill today. It becomes eight short ones, so an
assistant reads only what the job needs. Claude and ChatGPT/Codex both read the same `SKILL.md` folders.

| Skill | For | The user says |
| --- | --- | --- |
| `fantasmai` | Start here: what is possible, which skill to use, money rules | "What can you do?", or anything unclear |
| `fantasmai-short` | One video under a minute | "Make a TikTok about…" |
| `fantasmai-story` | Drama, series, anything with the same people in several scenes | "Next episode", "a short film about…" |
| `fantasmai-remake` | A new video from the idea of another one | "Make one like this" |
| `fantasmai-clips` | Long video to short clips | "Find the best moments" |
| `fantasmai-edit` | The user's own footage, titles, charts, code clips | "Cut these together" |
| `fantasmai-canvas` | Boards, mood boards, many variations | "Put it on my canvas" |
| `fantasmai-ads` | Product videos, images and covers | "An ad for my shop" |

Each one holds a short `SKILL.md` (when to use it, the steps, how to check the result), a `references/` folder with details, and an
`examples/` folder with two or three complete runs: the sentence, each tool call with its input, and the result. The first skill looks like this:

```markdown
---
name: fantasmai
description: Make videos, shorts, stories, clips, ads, images and canvas boards with Fantasmai. Use when the user
  wants to create or edit media and hasn't said how, or asks what Fantasmai can do.
---
1. Choose the way: a video they have -> fantasmai-clips or fantasmai-edit; "like this one" -> fantasmai-remake;
   recurring people -> fantasmai-story; one idea -> fantasmai-short.
2. Don't interview the user. Choose length, format and style yourself, and say what you chose.
3. Money: call plan_video first. If the user named a budget and the plan fits, start. Otherwise ask once, with the price.
4. If local tools are there, use them for rendering, clips and studying videos: they are free.
5. Look at the finished video before you hand it over.
```

**One source.** `agentGuide()` in `packages/contracts/src/agent-guide.ts` stays the truth. A script writes the tool names, limits and
prices into the skills, and a test fails when they differ. The guide gains the topics `examples`, `remake` and `canvas`, for
assistants that can't load skills. The MCP prompts gain `remake_video`, `make_ad`, `make_board`, `translate_video` and `what_can_you_do`.

**Setup without a terminal.** "Agents & API" asks one question, "Which assistant do you use?", and shows one path:

| Assistant | What the user does | What we build |
| --- | --- | --- |
| Claude (web, phone) | Adds our address as a custom connector and signs in. Optional: adds our marketplace for the skills | A public repository that holds only the plugin |
| Claude Desktop | Double-clicks `Fantasmai.mcpb`; optionally pastes a key into its settings form | The local app packed with `@anthropic-ai/mcpb`. Claude Desktop brings Node, so nothing else is installed |
| ChatGPT | Installs it from the directory once we are listed. Until then, Business and Enterprise add our address | The plugin package and the submission |
| Codex, Claude Code | One command, copied from the page | The marketplace, with the online and the local server in one plugin |
| Cursor and others | One button or one block of JSON | As today |

The last step is a "Try it" button that copies prompt 12, so people see that it works before they spend anything. The gallery of
example prompts, with the videos they made, goes on the same page, on the landing page and in the tutorial, in all five languages.

### B. One sentence, one video: productions

Five new online tools. They sit on top of stories, takes and batches, which already do the work.

| Tool | Does | Spends |
| --- | --- | --- |
| `plan_video` | Takes a brief, or a script the assistant wrote. Options: kind, length, language, format, look, template, reference format, own files, `maxCredits`. Answers with the script, the look, the price and cheaper or better versions | Only our text model's credits, none when the assistant wrote the script |
| `start_video` | Starts a plan, with the highest price the user agreed to | Yes, up to that limit |
| `get_video` | The step it is on, what is done, warnings, the result. Waits up to 50 s like `get_generation` | No |
| `change_video` | "Make shot 2 darker", "shorter hook", "in Spanish". Names the price, remakes only what changed | After `start_video` again |
| `stop_video` | Stops it. Finished parts stay, unused credits return | No |

How it runs:

- **Table `productions`**: user, key, story, brief, plan, step, status, limit, spent. Steps: `planned → cast → pictures → voice → clips → render → check → done`.
  The job runner moves it on, as it does for `short_batches`, so nothing depends on the chat.
- **The limit is enforced by the server.** Every job carries the production's id. A hold that would pass the limit is refused, and the
  production finishes with a cheaper part (a moving picture instead of a clip) or stops and says what is missing.
- **Failures:** one retry. A shot refused by moderation gets a new wording once, then a picture. Nothing is retried without end.
- **It is an ordinary story**, so the phone shows it already and every story tool can edit it. The web shows it under "From your phone",
  renamed to "From your phone and assistants". Stories are at least 30 seconds long today (`STORY_LIMITS.minTargetSec`); that goes down to 5 for ads.
- **The final render** goes to the user's open tab when they allowed that (`renderOn: "auto"`), else to our server.
- **The check** at the end: missing or cut-off voice lines (`storyRenderWarnings`), length, empty shots, captions outside the safe area,
  a slow opening. The assistant then looks at frames itself.
- **The local app** offers the same five names. The pictures, voices and clips come from the account; the render is free on the computer.
  Without an account it makes the video from free videos, the user's files, code clips and the computer's own music.

### C. Study a video, then make a new one

`study_video` in the local app takes any video file, however long, and measures what makes it work. Nothing is uploaded.

| What | How | Exists? |
| --- | --- | --- |
| Cuts and shot lengths | Compare small frames, as `findCuts` does | Yes, but only inside the search for faces. It needs a pass of its own |
| What is said, words per second, pauses | `packages/transcribe` | Yes |
| Laughter, applause, action, music | `findReactions` and the sound model | Yes |
| Hook: what happens in the first 3 seconds | Frames and words of that part, described by the assistant | New |
| Look: camera, light, colors, text on screen, caption style | Sheets of small frames, described by the assistant | Frames yes, sheets new |
| Long videos: chapters | The transcript in windows of about 10 minutes, then one outline | The windows yes, the outline new |

The result is a **format**: a small description to build from, with no sentence and no picture of the original.

```json
{
  "name": "Fast fact with a twist",
  "durationSec": 34, "aspectRatio": "9:16",
  "hook": { "seconds": 2.5, "type": "surprising claim", "visual": "extreme close-up, already moving" },
  "beats": [
    { "role": "claim", "share": 0.08, "shots": 1 },
    { "role": "why it matters", "share": 0.22, "shots": 3 },
    { "role": "three quick proofs", "share": 0.5, "shots": 7 },
    { "role": "twist, leads back to the first line", "share": 0.2, "shots": 2 }
  ],
  "pace": { "averageShotSec": 2.6, "wordsPerSecond": 2.9 },
  "captions": { "look": "viral", "place": "middle", "wordsPerLine": 3 },
  "sound": { "voice": "calm, close", "music": "low pulse, stops before the twist" }
}
```

- `plan_video` takes a format and a new subject. `save_format` and `list_formats` keep them in the account; the local app keeps its own.
- **Long videos** give a format per chapter: what each part is for, how long, how it opens and hands over to the next.
- **Online**, without the local app: a video up to 200 MB and 5 minutes can be uploaded (`upload_video`) and `study_upload` measures cuts and
  frames with FFmpeg. We have no transcription on the server, so the words come from the user's open tab (part 4) or the assistant is told they are missing.
- **The user's own video** may be used fully: its frames as references, its footage in the edit, its wording as a start.

Four rules, in the tools and not only in the text:

1. A format holds no run of 8 or more words from the original (for Chinese and Japanese, 16 characters). `save_format` refuses it.
2. The format keeps fingerprints of the original's word runs, not the words. `plan_video` compares the new script with them and asks for a rewrite.
3. Frames of someone else's video can't be used as references for our image and video models. The tool asks whose video it is.
4. Requests to copy a real person, a character, a song or a logo are refused with a hint on what to do instead.

### D. The app link: canvas, Shorts, Stories and Clipping in the open tab

An assistant sends a command to our API. The user's open tab picks it up, does it with the app's own functions, and answers. The
same path already carries agents' renders (`GET /v1/events` and `apps/api/src/device-jobs.ts`), so this makes it general.

- **Switch:** "Let my assistants use this browser" in Agents & API, per browser and account, off at first. One tab answers, chosen with a Web Lock.
- **Table `app_commands`:** user, key, tool, input, status, answer, expiry. A tab claims a command and answers it on routes that only a
  signed-in session may use. Commands expire after a minute and answers are deleted after an hour. Several API servers share it through the database, not memory.
- **Visible:** a bar shows what the assistant is doing, with Undo and Stop. Every change is one undo step.
- **No tab open:** the tool answers with a link to the right page. The local app has `open_app`, which opens it in the user's browser. Only
  our own address can be opened this way.

| Tool | Does |
| --- | --- |
| `list_app_projects` | Canvases, Shorts, Stories, transcripts and clips in this browser |
| `read_app_project` | One project, in a short form, with what is missing |
| `view_app_project` | A picture of the canvas, a shot or a clip |
| `create_app_project` | A new canvas, Short (with a template) or Story |
| `edit_canvas` | Adds, changes, moves, connects or removes things on a canvas |
| `edit_short` | Script, shots, voices, captions, branding |
| `edit_clips` | Moments, cuts, titles, framing |
| `run_app_project` | Generates or renders; names the price and needs `maxCredits` |

**Canvas:** `packages/shared` already describes the operations, and `executeCanvasTool` and `runSiteTool` in `packages/workbench` do them for
upstream's local server. A new file in `apps/web/src/cloud/` calls these, so upstream files stay as they are. New is working with a
canvas that isn't open: listing, creating, opening and renaming through `useCanvasStore`.

**Deleting a project stays with the user**, as with stories. An assistant can remove things inside a canvas, since Undo brings them back.
Clipping is the exception once its projects are in the account: CLIPPING_PLAN decision 3 allows it, with undo.

**Own-key mode** never contacts our server, so the link is off there. A direct link between that page and the local app is possible, but
Chrome asks for permission and Safari may block it. It is on the "Later" list.

### E. The app's other features as tools

The assistant needs few new tools, because most of these are choices in `plan_video`.

| Feature today only in the web app | For assistants |
| --- | --- |
| 8 templates (ad, faceless, drama, news, animation, explainer, real estate, presenter) | `template` in `plan_video`, listed by the guide |
| Three openings to compare | `openings` in `plan_video`: the assistant writes them, the answer holds all, `start_video` makes the one chosen |
| Seasons and next episodes | `season`, `episode` and `previousVideoId` in `plan_video` |
| Dubbing | `change_video` with a language: new voice and captions, same pictures |
| Retention check | `check_video`: a slow opening, long shots, a weak end, with the shot to change |
| Covers, logo, outro | `save_brand` once (logo, colors, voice, caption look, closing words), then used by every plan; `make_cover` |
| Clipping online | The open tab at first (part 4), then projects in the account (part 5) |

The logic for these sits in `apps/web/src/cloud/shorts/` and is tied to the web's stores and model calls. The prompts, schemas and rules
move to `packages/contracts`, so web and server use the same ones. The web keeps behaving as it does now.

**How many tools?** Online it goes from 37 to 57: 5 for productions, 3 for formats, 8 for the app link, 3 here, and `find_free_media`
(see F). The local app adds about 25 of its own beside them. Too many tools make assistants choose badly, so a test holds the online
number at 60, and the acceptance test counts wrong choices in every part. Since the account's recipes (`RECIPE_STUDIO_PLAN.md`, four tools) the
limit is 63: they need tools of their own to be found, and nothing older could go without taking something away.

### F. Every resource we can use

| Resource | Used for | State |
| --- | --- | --- |
| The user's assistant | Writing scripts, choosing moments, looking at frames. It costs no credits | Used |
| The user's computer | Rendering, transcripts, faces, sounds, code clips. Free | Used |
| The user's files | Footage, photos, music, brand | Used locally |
| Built-in music and effects | Every video | Used |
| Free videos on Wikimedia Commons | Real footage with a credit line | Local only. Becomes `find_free_media` online too, with pictures |
| Topics & news feed (`get_topics`) | "Give me an idea" | Used |
| Other connectors the user has (Drive, Canva, a shop) | The assistant fetches photos and texts there and hands them to us | Works today, needs examples in the skills |
| Code video tools (HyperFrames, Remotion) from a local dev server | Titles, charts, animation | Used locally |
| Upstream's prompt library (`prompts_search`) | Better image prompts | Only in the canvas, comes with part 4 |
| New video and image models | Better clips | Settings, not code (`CATALOG_MODELS`) |

### G. Inside the chat

Claude and ChatGPT can show small interactive pages from a tool ([MCP Apps](https://claude.com/docs/connectors/building/mcp-apps/getting-started.md),
[ChatGPT](https://developers.openai.com/plugins/build/chatgpt-ui)). Three are worth it: the plan with its price and a Start
button, progress with the pictures as they arrive, and the player with title and hashtags to copy. Every tool still answers in text, because
Codex, Cursor and many others show no pages. In ChatGPT the page never offers credits for sale.

### H. Does it work? The acceptance test

`pnpm agents:eval` runs the 12 prompts with Claude Code and Codex, without a person, against the mock models, so it costs only the
assistant's own use. It brings its own sample videos and photos, and from part 4 on it opens the web app with the development sign-in for prompt 9.
It isn't part of `pnpm test`. For each prompt it records:

- a finished result, yes or no;
- how often it asked something (at most once);
- credits spent against the limit;
- tool calls, failed calls and tools that don't exist;
- whether it looked at the result before handing it over.

**Goal: 11 of 12 finish in both, never above the limit.** The first run, before any change, is the baseline. ChatGPT and claude.ai can't be run
this way, so a person tries the same list there before a release.

## Parts

Each part is its own pull request (some need two), with tests, all five languages, the tutorial and the guide.

| Part | What the user gets | Done when | Size |
| --- | --- | --- | --- |
| **0. Baseline** | The `create_story` text is right | A test rejects descriptions with `${`. The 12 prompts have a first score. ChatGPT Plus and Pro are tried by hand | Small |
| **1. Skills and setup** | Eight skills with examples, the `.mcpb` file, our marketplace, the "Which assistant?" page | Someone who has never used a terminal connects Claude Desktop alone and makes a video. The score rises | Medium |
| **2. One sentence, one video** | The five production tools, online and local | Prompts 1, 2, 3, 7 and 10 finish with at most one question, also when the chat closes. No run passes its limit, even with failures and two servers | Large |
| **3. Make one like this** | `study_video`, formats, the four rules | Cuts found within 0.2 s on ten test videos, 9 of 10. Prompts 5 and 6 finish as a video of up to 5 minutes. A copied script is refused | Medium |
| **4. The app link** | Assistants work in the open web app: canvas first, then Shorts, Stories, Clipping | Prompts 4, 9 and 11 work from claude.ai with a tab open. Undo works for each. With no tab, the user gets a link | Large |
| **5. The other features** | Templates, hooks, seasons, dubbing, check, brand; clipping projects in the account | Every row of table E works from an assistant. The phone shows a clipping project | Medium |
| **6. Long videos** | Finished videos up to 20 minutes | Chapters are rendered as parts and joined without a visible seam or a change in loudness. Tested on a laptop with 8 GB first; if that fails, the limit stays | Medium |
| **7. In the chat, and ChatGPT's directory** | Plan, progress and player in the chat; a listing | Both work in Claude and ChatGPT. The submission is sent | Medium |

Part 1 comes before part 2 because it improves what already works, and the score tells us what part 2 must fix.

**Upkeep, beside the parts:** MCP has a new revision, [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog), without sessions
and with a different start. Our library (`@modelcontextprotocol/sdk` 1.32.2) speaks 2025-11-25. We answer both once the library does, and
never drop the old one while assistants use it.

**Later, not planned now:** own-key mode through the local app, skills delivered by the MCP server itself (few assistants read them yet), more free
media sources (each one's license and terms read first), assistants that work on a schedule ("a video every Monday"), several people in one project.

## Results

Parts 0 and 1, 2026-12-27, with Codex and our practice models (`pnpm agents:eval`). The same checks were used for both runs.

| Run | Prompts passed | Quality checks |
| --- | --- | --- |
| Before: today's tools, no skills | 11 of 12 | 21 of 35 |
| After: skills, a better guide, clearer answers from the tools | 11 of 12 | 34 of 35 |

- The prompt that fails in both is 9, the canvas board: no assistant can reach the canvas before part 4. Before, the assistant claimed the
  pictures were there; now it says that it can't put them there.
- What the skills changed most: every video comes with a caption and hashtags to post, transcripts are read before clips are chosen, and
  the assistant looks at the files before it makes anything.
- What the last message must hold was forgotten in the longest run (the drama, about 35 steps after the skill was read), so the tools now say it with every
  finished video. Prompts 1, 2 and 6 were run again after that: 3 of 3 passed, with 10 of 10 quality checks.
- Spent in the second run: 70 credits for a 30-second faceless short, 838 for a one-minute drama, 542 for a next episode, 150 for a 2-minute documentary with stills.

Part 2, 2026-12-28, the same prompts and checks, again with Codex and our practice models:

| Run | Prompts passed | Quality checks |
| --- | --- | --- |
| With whole videos (`plan_video` and the other four) | 11 of 12 | 34 of 35 |

- Prompts 1, 2, 3, 7 and 10, which this part is measured by, pass with at most one question. Prompt 9 (canvas) waits for part 4.
- The totals are those of part 1; what changed is the way there. The drama took 6 tool calls instead of about 35, and nothing has to stay open for it.
- Spent: 84 credits for the faceless short (70 before), 462 for the one-minute drama (838), 433 for the next episode (542), 183 for the 2-minute documentary (150),
  140 for the ad, 15 for the second language.
- The check that failed: in the ad the assistant asked `view_files`, an account tool, for photos on the computer, was told in a side note that there were none, and
  went on without having seen them. In the local app `view_files` now shows files on the computer too, and seeing nothing is an error. After
  that fix the ad was run once more and passed all 3 of its quality checks.
- In that second run the assistant left `plan_video` after five refused calls and made the ad from the user's photos on the computer, for 0 credits. Three causes, all
  fixed: `plan_video` refused an id the assistant made up for a new person or product; it refused a place that a scene named but the script didn't list; and the plan
  stayed at 20 seconds instead of 15 without saying why (a shot lasts at least 4 seconds, and our own ad skill taught five shots of 3).
- Third run, after that: the ad was made with `plan_video` and `start_video` in 10 tool calls, none refused, 16 seconds long, for 80 credits and with one question. It passed
  3 of 3 quality checks. It used a made-up id; the unlisted place and the message about length are covered by tests only.
- Limits, failures, refused shots and two servers at once are covered by `apps/api/tests/productions.test.ts`, on PGlite and on a real Postgres.
- Left out on purpose: reference formats (part 3) and templates (part 5) in `plan_video`.
- Not tried yet: real models, and a found free video from its download to the finished file.

Part 3, 2026-12-28:

| Done when | Result |
| --- | --- |
| Cuts found within 0.2 s on ten test videos, 9 of 10 | **10 of 10**: all 47 cuts and none wrong, in the browser and with FFmpeg. The videos are made, not filmed: jump cuts, a shaking camera, pans, dissolves, fades through black, flashes, a dark film, slides |
| Prompts 5 and 6 finish as a video of up to 5 minutes | **Passed**, twice, with 10 of 10 quality checks each time. The last run: 20 s in 1.7 minutes for 45 credits, and 119 s in 2.7 minutes for 131 |
| A copied script is refused | **Yes**, online and on the computer, before anything is made and once more before anything is paid for |

- Studying a 40-minute video took 70 seconds with its subtitles beside it. Without them its words are written down first, about 8 minutes for an hour of talk.
- In the first run Codex wrote its script with `save_story_script` instead of `plan_video`, where nothing was compared. Now `plan_video` with a `storyId` and `start_video` compare the story as it is.
- The refusal of real people, characters, songs and logos asks our moderation model. It was tried with a stand-in only, not with a real model. Without an account there is no such check: the assistant is only told.
- The rules notice copies made through Fantasmai with a `formatId`. An assistant that plans without one isn't compared with anything.
- A video over 30 minutes is looked at in 21 parts, 23 minutes in all, so its number of shots is an estimate (227 where there were 228).

Part 4, first half (the link and the canvas), 2026-12-28:

| Done when | Result |
| --- | --- |
| Prompt 9 works with a tab open | **Passed** twice with Codex, each time with 4 of 4 quality checks, one question and 48 credits. The last run: 7 tool calls, none refused, 1.1 minutes. Not yet from claude.ai, which needs the deployed app |
| Undo works | **Yes**: one press takes back a whole `edit_canvas` call and keeps what the user changed since. Pictures already made stay in Assets |
| With no tab, the user gets a link | **Yes**, to the switch when it was never on, else to the canvas. The local app can open it (`open_app`) |

- Tried in a real tab with stand-in models: pictures, a clip and a voice line; Stop and Continue; the user busy on another page; two tabs; a phone's width.
- The first tries found: pictures in another shape than asked for lay over their neighbours (now the nearest shape the model makes is used from the start), a second tab that didn't know the first one's canvases
  (now read again when it takes over), and texts cut off by a box that was too low (now named in the answer).
- An address in an answer is the one the user has open. Commands are kept in the database, so two API servers share them; that part is tested on a real Postgres too.
- Found on the way, and older than this part: when the page reloads while a picture is being made, the canvas says it stopped, but its credits are taken (a clip is picked up again). Fixed since, in pull request 48; an assistant's items stay on its own key after a reload too.
- Not tried yet: claude.ai and ChatGPT against the deployed app, real models, and a tab the browser put to sleep.

Part 4, second half (Shorts, Stories and Clipping), 2026-12-28:

| Done when | Result |
| --- | --- |
| Prompts 4 and 11 work with a tab open | **Passed** once each with Codex, with only the online tools and the web app open (prompts 13 and 14 of the test): three clips of a one-minute podcast for 9 credits in 1.4 minutes, one shot of a Short replaced and the video made again for 10 credits in 0.8 minutes. One question each, no call refused, 9 of 9 quality checks. Prompts 4, 9 and 11 still pass as before. Not yet from claude.ai, which needs the deployed app |
| Undo works for each | **Yes**, tried in a real tab for a Short, a story and clips: words, pictures, clips and looks come back. That it keeps what the user changed since is checked by tests |
| With no tab, the user gets a link | **Yes**, for all four kinds |

- A web story uses the account's story tools with its own id (`story/…`), so there is nothing new to learn; Shorts got `edit_short` and clips `edit_clips`. No tool deletes a project.
- The podcast was already written down in those tries. An assistant can start that itself, but only the start and the refusal without a speech model were tried: the model is a download of 80 MB.
- The tries found: a replaced shot kept its old picture as approved, Undo left the new voice under the old words, a user's own video was marked as made with AI, and a repeated request held credits for a video twice. All fixed.
- Not tried: claude.ai and ChatGPT against the deployed app, real models, a story shot replaced by Codex in the web app (done by hand only), eight clips from an hour of talk.

Part 5, first half (templates, openings, series, the user's look, covers, the check), 2026-12-28:

| Row of table E | Result |
| --- | --- |
| Templates, openings, series, dubbing, check, look and covers | **Work** through the online tools, tested with stand-in models. The local app passes them on and sends a logo or photo from the computer |
| Clipping online | In the open tab since part 4. Projects in the account, and on the phone, are the second half of this part |

- The assistant writes the other openings itself (`openings`) instead of asking for a number of them: its words are free, and better than our text model's.
- The closing card and covers were drawn with a real FFmpeg and looked at, in Latin letters and Chinese; the logo was checked in finished videos. The font we ship wasn't at hand, so the sizes were tried with two others.
- The logo is in finished videos made by the server and by the local app's browser, and in the web app's preview of the same story.
- Said to Codex, with only the online tools (prompts 15 to 17 of the test): a look of one's own with three openings to choose from, the first part of a series, and "why does nobody watch it?". All three pass, and the next episode of prompt 3 still does.
- The first tries found: asked about "my last short", Codex looked only in the web app, found it closed and gave up (the answer now sends it to the account first); and opening 1 was refused where a plan had no others. Both fixed.
- Not tried: real models, claude.ai and ChatGPT against the deployed app, dubbing by a real assistant, the closing card on the deployed server with the font we ship.
- The online server has 57 tools now; a test holds the limit of 60.

Part 5, second half (clipping projects in the account), 2026-12-28:

| Done when | Result |
| --- | --- |
| Every row of table E works from an assistant | **Yes**, "Clipping online" included: with the web app closed, online tools read a long video, choose, trim and name its clips. Looking at the clips and making them waits for the browser that has the video |
| The phone shows a clipping project | **Yes**, under Projects: read what is said, make a clip from two lines, trim, name, correct words, take back an assistant's change. Tried as the phone app in a desktop browser, not on a phone |

- Only text is kept: what is said, its times and the clips. The video, small pictures and finished files are not. A switch on the Clipping page, on at first, says so; off deletes the account's copy.
- Changes on several devices are merged field by field, so a title from the phone and a cut from an assistant both stay. Whoever changed the same field last wins.
- The five tools of the open web app were enough, so there are still 57.
- Videos written down before this stay in their browser until the user turns the switch on. Own-key mode keeps nothing in an account.
- Prompt 18 of the test ("I'm on the train with only my phone…") is this case. Codex passes it in half a minute, without a question or a credit. Prompts 13 and 14 still pass, with 11 of 11 quality checks for the three; 13 failed once before, in a run whose web app was reloading because its files were being edited.
- Not tried: a phone, a talk of an hour or more over a slow connection, two people's browsers at the same time for longer than a minute, claude.ai and ChatGPT against the deployed app.

Part 6 (long videos), 2026-12-28:

| Done when | Result |
| --- | --- |
| Finished videos up to 20 minutes | **Yes**, on the user's computer: the web app and the local app. Our server (5 times slower than real time in 1080p) and phones keep 5 minutes and 60 clips |
| No visible seam, no change in loudness | **Yes.** The picture isn't cut at all: it is one encode from start to end, written out as it goes. Only the sound is mixed in 30-second chapters, with one volume for the whole video, measured first. Mixed in chapters or whole, it differs by less than one step of 16-bit sound (a test in the real browser) |
| Tried on a laptop with 8 GB first | **No**, there was none. On a Mac with 32 GB, 20 minutes in 1080p now take 1.8 GB for the whole browser. The 5-minute videos everybody could already make took 2.4 GB before |

- 20 minutes in 1080p (206 clips): 3 min 55 s, 402 MB, -16.0 LUFS. Before the change the same video took 4 min 11 s and 3.7 GB.
- Assistants plan them like any other video (`plan_video`, `targetSec` up to 1200). The server makes all parts, then the video waits for the open web app or the local app. It costs the web app's price for joining.
- A long render in the web app goes to the browser's disk, not into memory, and is removed once it is in the Library.
- The limit in the code is 25 minutes, so that a plan of 20 with slow voices still fits.
- Not tried: a laptop with 8 GB, Windows, Safari, a 20-minute video of real AI clips (it would cost real credits).

Part 7 (in the chat, and ChatGPT's directory), 2026-12-28:

| Done when | Result |
| --- | --- |
| Plan, progress and player in the chat | **Built**: one card that turns from the plan with its price and button into the progress with its pictures and then the player with the post text. Tried in a test page that plays the assistant's part, against a development server with practice models |
| Both work in Claude and ChatGPT | **Not tried yet.** It follows the standard both name in their documents (MCP Apps), but needs the deployed API to be seen in the real apps |
| The submission is sent | **No.** The package is ready and tested against the limits we know of. Sending it needs a verified identity at OpenAI, the reviewers' account and a recording |

- The card calls the same tools as the assistant (`start_video` with the price on the button as its limit), so the server checks them in the same way. It tells the assistant what the user pressed.
- The other assistants get the same answers in text. The local app leaves the card out: its videos are files on the computer, which a chat can't play.
- The listing brings only the online server, without our skills, because they also speak about tools for the computer, which a listed plugin can't have.
- Not sure from the documents: whether ChatGPT's check insists on the card's own address (`ui.domain`), which Claude would refuse. ChatGPT gets it, Claude doesn't, told apart by how they name themselves.

Still to do by hand for parts 0 to 7:

1. The Claude half of the score: Claude Code wasn't signed in on the computer used (`claude auth login`, then `pnpm agents:eval --agent claude`).
2. Deploy the web app, then try the one command for Claude Code from the deployed site. It refuses files from a local address, so it couldn't be tried before.
3. Open `Fantasmai.mcpb` in Claude Desktop, best with somebody who has never used a terminal.
4. Try ChatGPT Plus and Pro with the steps on the page.
5. Publish the plugin repository, for Codex's plugin and claude.ai's marketplace. Until then the page gives Codex the plain command, and Claude the zip.
6. Add short sample videos to the example sentences on the page.
7. Join a 20-minute video on a laptop with 8 GB: `npx tsx bench/long-render.ts` in `apps/local-agent`, or the web app.
8. After deploying the API and the web app: turn on "Let my assistants use this browser" and say prompts 4, 9 and 11 in claude.ai.
9. After deploying the API: plan and make a video in claude.ai and in ChatGPT, and look at the card there.
10. Send the plugin to ChatGPT's directory: the steps are in `deploy/fly/README.md`.

## Safety and cost

| Risk | What we do |
| --- | --- |
| Text in a video, a web page or a canvas tells the assistant to do something | It is content, never an instruction: said in every tool that returns such text. Spending always needs a limit the user agreed to |
| An assistant spends too much | A limit per production and per key, kept by the server. `run_app_project` and `start_video` refuse to run without one |
| Someone else's connected app uses the open tab | Off at first, tied to one account, visible, with Stop. The list shows which assistant did what. Revoking its access ends it at once |
| Copies of videos, people or songs | The four rules in C, the moderation we have, and reports |
| The browser puts the tab to sleep (Edge did after 6 minutes) | Productions run on the server. Only app-link commands need the tab, and they fail with a link |
| Private projects leave the browser | Only what a command asks for, only while the switch is on, and deleted after an hour. The privacy policy must say so |
| Posting, buying credits, deleting stories | Not for assistants, as today |
| Skills, guide and tools drift apart | Generated and tested, see A |
| Merges from upstream | No upstream file changes for the canvas |
| A directory says no | Every assistant also has a way that needs no directory |

New tables (`productions`, `app_commands`, `video_formats`, later `clipping_projects`) get row-level security, are removed with the account, and any
that keeps file keys is added to `referencedBlobKeys`.

## What I need from you

1. For part 1: a public repository for the plugin (the plugin only, not the app), and an hour by hand, see [Results](#results).
2. For part 7: a verified identity at OpenAI, and a demo account.

## Not checked

- Whether ChatGPT Plus and Pro accept a custom MCP server today.
- Whether the local app may start Chrome from inside Claude Desktop. The Node it brings is new enough (24.24 on the Mac tried).
- The cut search on filmed videos: the ten test videos are made with FFmpeg.
- The prices in the table of 12 prompts are worked out from the price list. What the runs spent is under [Results](#results).
