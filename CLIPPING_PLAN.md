# Clipping: long videos into short clips

**Draft of 2026-12-23. Part 0 (the test) is done: go ahead, with the changes under "Part 0 result". Transcripts, clip finding and export are built (see "Built first" under it).**

A new section beside Shorts and Stories. The user adds a long video (podcast, interview, stream, lesson), and gets short vertical
clips with captions, framed on whoever is speaking. An agent can do every step the user can.

It follows what Crayo offers (its own pages, read 2026-12-23), with three differences we keep: the video stays on the user's
computer, clips can be mixed with AI clips (MiniMax H3) and clips made with code, and an agent can run all of it.

## Decisions to approve

| # | Question | Recommended | Why |
| --- | --- | --- | --- |
| 1 | Name | **Clipping**, route `/clipping` | "Clips" already means a step in Shorts and Stories |
| 2 | Where the project lives | **Its text in the account, the video on the user's device** | An agent, the web and the phone must see the same project. The text is the transcript, moments and edits. In own-key mode everything stays in the browser |
| 3 | What agents may do | **Everything, deleting projects included**. The source video is never deleted, and every change can be undone | You asked for agents to manage it all. Stories keep manual edits for the user; this section doesn't |
| 4 | Price | Transcribing and framing: **free** (the user's device). Finding moments with our model: **the text credits it uses**, free when the agent reads the transcript and picks. Export: **as today** (local agent free, web and phone 1 credit per started 10 s) | A 45 s clip costs 5 credits, about $0.05 at the smallest pack. Crayo's entry plan works out at $0.12 a clip |
| 5 | YouTube, TikTok, Twitch and Kick links | **No.** Files, and direct links as today | Copyright and those sites' terms. The user confirms they may use the video |

Decision 2 changes [LOCAL_FIRST_PLAN.md](LOCAL_FIRST_PLAN.md), which keeps web work in the browser only. A transcript is what people
said, so the privacy policy must name it, and account deletion must remove it.

## What we take from Crayo

| Crayo | Here | Part |
| --- | --- | --- |
| AI captions, 56 languages | Transcript with a time for every word; any language the model reads. Checked first in our five | 1 |
| Search every transcript | `search_transcript`, and a search box | 1 |
| Find Viral Moments (5 to 50, length, focus, kind) | The same choices, ranked, with a reason for each | 1 |
| Clip Cutter (up to 50 ranges) | Mark ranges on the timeline or in the transcript, with I and O keys | 1 |
| AutoClip (one pass) | One button, and one tool: `auto_clip` | 2 |
| AI Reframe | Follow the speaker, one fixed speaker, split, blurred background, whole frame; editable by hand | 2 |
| Templates, remix, batch rotation | 6 templates first; up to 5 on one batch; "Make another version" | 2 |
| Titles | A hook title on the first seconds, editable (built 2026-12-26) | 2 |
| Caption styles, keyword pop, per-line edits | More styles, words per line, highlighted keywords, fixing a word keeps its time | 2 |
| Editor: split, trim, reorder, undo | On the clip's own timeline | 2 |
| Silence and filler removal (other clippers) | One switch, each cut can be undone | 2 |
| Editor: zooms, speed, transitions, color | As below | 4 |
| Cutaways (b-roll) with ducking | From the Library, free videos, code clips, **or an AI clip generated for that sentence** | 4 |
| Speech enhancer | Noise removal on the device | 4 |
| API and MCP | All of it, from part 1 | 1–4 |
| Phone app | Review and edit first, then the phone's own videos | 3 |
| Footage library | Search free videos (Wikimedia Commons, as the local agent does) | 4 |
| Live clipping of Twitch and Kick | Not planned: servers running all the time, and those sites' terms | – |
| Face swap, voice changer, subtitle remover, downloaders | Not planned: impersonation and copyright | – |

Auto-posting isn't in Crayo either. It would help Shorts and Stories as well, so it belongs in a plan of its own.

## How it works

```
video file ──► sound ──► transcript ──► moments ──► clip edits ──► MP4s
 (on the device)  (on the device)   (agent or our model)  (user or agent)  (on the device)
                          └──────── project text, in the account ───────┘
```

1. **Add.** The device notes the file's name, length, size and a fingerprint (its size and a hash of its first and last MiB). The video isn't uploaded.
2. **Transcribe.** The device reads the sound in pieces, never the whole file in memory, and a speech model gives words with times.
3. **Find.** The agent reads the transcript itself, or our text model reads it in overlapping windows of about 10 minutes and names
   sentences. Code, not the model, turns those into times, moves the cuts to sentence ends and pauses, drops overlaps and ranks.
   The score is shown as a guess: we have no view counts to support a promise.
4. **Edit.** Every clip is a list of kept ranges of the source plus settings. Nothing is cut until export.
5. **Export.** `packages/story-render` makes the MP4 where the video is.

If a project is opened on another device or browser, its text is all there, and the app asks for the video once and checks its fingerprint.

### The project

`packages/contracts/src/clipping.ts`, used by every app:

| Part | Holds |
| --- | --- |
| `source` | name, length, size, fingerprint, shape, and which devices have it |
| `transcript` | language, sentences, and per word: text, start, end, speaker if known. Stored apart, since an hour is about 9,000 words |
| `moments` | start, end, title, hook, reason, score, `suggested` / `kept` / `skipped` |
| `clips` | kept ranges, title, caption edits and style, framing, template, overlays, music, exports |
| `version` | as Stories: a stale change gets a "changed" error. The last 20 states are kept for undo, with who made each change |

Edits are small named operations (`trim`, `split`, `remove_range`, `set_caption_text`, `set_framing`, `apply_template`…) applied by one pure,
tested function. The buttons and the agent's tools send the same operations, so an agent can't do something the app can't show.

### Speech recognition

Whisper in the browser ([Transformers.js](https://huggingface.co/docs/transformers.js) 4.3.2), the same code in the web app and in the local
agent's headless browser. Part 0 decided the rest:

- **Two passes.** The base model reads the whole video, for search and for finding moments. The small model reads the chosen
  clips again, for captions people will see. The user can also ask for the small model everywhere.
- **On the processor, in two workers,** with compressed models (77 MB and 249 MB). That was faster than this PC's built-in graphics.
- **Cut at quiet points,** in pieces of at most 28 s, without overlap. Read the sound a minute at a time.
- **Skip parts without speech, and drop repeated text.** Music makes Whisper repeat itself. Text that compresses more than 2.4 times is discarded.
- **Move every word 0.17 s earlier.** The lateness was steady across languages.
- **Chinese and Japanese:** tell the library the language ourselves, or it returns phrases instead of words. Turn Traditional characters into Simplified when the
  user's Chinese is Simplified. Break caption lines between words (`Intl.Segmenter`), and at pauses first.
- **Phone, and computers that can't:** only the sound goes to a speech provider through a new `transcribe` protocol in `packages/model-gateway`, charged in credits, after asking.
  Not OpenAI's `whisper-1`: it is the only one of [their models](https://developers.openai.com/api/docs/guides/speech-to-text) said to give word times, and it shuts down on 2027-02-26.
- We host the models ourselves, so users' addresses don't go to another site, and show the size before downloading.
- **Page settings:** the web's security policy must allow WebAssembly (`'wasm-unsafe-eval'` in `deploy/fly/web-security-headers.conf`), and so must the local agent's page. Using several processor cores in
  one worker also needs cross-origin isolation, which the web app doesn't have (its sign-in pop-ups rely on `same-origin-allow-popups`). Without it, four
  one-core workers were nearly as fast but used 4.2 GB, so part 1 must find a better way (isolating only the page that transcribes, or fewer workers).

### Framing

[MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker) looks at a few frames a second and also says how open each mouth is, which hints at who is speaking.
A pure function turns that into a camera path: hold still, move only when the speaker leaves a safe area, cut when the speaker changes.
No face, a screen recording or a small webcam corner keeps the whole frame on a blurred background.
(Built with the smaller face detector instead; see "Built next" under the parts.) It is 3.8 MB, and the library is Apache-2.0. Only the chosen clips are looked at, not the whole video. The picture is also searched in zoomed halves, since smaller faces are missed otherwise.
Cuts in the source need a proper detector: the test's simple one took camera moves for cuts.

### Rendering

Additions to the renderer that the web, the phone and the local agent share:

| Addition | Part | Now |
| --- | --- | --- |
| Captions that carry their words' real times | 1 | Done (`words` on a caption) |
| Crop that moves over time; split and blurred layouts | 2 | Center crop or black bars |
| More than 60 pieces, for silence removal | 2 | `RENDER_LIMITS.clips` is 60: with more pauses, the longest go |
| "AI-generated" tag only when AI media was used | 2 | Web renders always carry it, which is wrong for real footage |
| Zoom, speed, transitions, color | 4 | Crossfade only |

Our server doesn't render these projects: it doesn't have the video. `render_video` keeps working as it does, and refuses these new
settings with a clear error instead of leaving them out.

## Agents

Tools have the same names and answers locally and in the cloud. The guide (`agent-guide.ts`) gets a `clipping` topic.

| Tool | Does |
| --- | --- |
| `create_clip_project` | From a local file, a direct link, or a video in the account |
| `list_clip_projects`, `get_clip_project` | Status, moments, clips, where the video is |
| `get_transcript`, `search_transcript` | By time range or words, so an agent needn't read three hours |
| `find_moments` | Our model picks: how many, how long, focus. Agents may pick by themselves instead |
| `edit_clip_project` | A list of the operations above, all or none, with the version |
| `preview_clip` | Still frames of a clip as it will look, for the agent to check |
| `export_clips` | Some or all, in one or more templates; followed like other jobs |
| `auto_clip` | All of it in one call |
| `undo_clip_change`, `delete_clip_project` | |

The local agent also gets `transcribe_media` for any file, which fills the gap that it can't hear speech today.

**Where the work runs**

| The user has | What happens |
| --- | --- |
| Claude Code, Codex, Claude Desktop or Cursor with the local agent | Everything on the computer, no browser tab needed. Works without an account; the project is then a file in `~/Fantasmai` |
| ChatGPT, or claude.ai in a browser | Editing and finding work at any time. Transcribing, previews and exports wait for the user's open web app, as agent renders do now (`renderOn: "device"`, off until the user turns it on) |
| Neither open | The tool says which device has the video and what to open. It never uploads it on its own |

Example: "Take yesterday's podcast, make 8 clips about pricing, use my template, and put an AI shot of a rocket over the funniest line."

`GET /v1/openapi.json` is close to the 30 operations GPT Actions allow, so the REST routes get a document of their own (`/v1/openapi/clipping.json`),
and the test that compares it with `KEY_ROUTES` covers both.

## Web

A sidebar entry after Shorts, a Home mode ("Clip a long video"), and projects in the sidebar list. Files in `apps/web/src/cloud/clipping/`.

1. **Add:** drop a video, choose its language, and Auto or Step by step. Confirm the right to use it.
2. **Moments:** a ranked list beside the player and the transcript. Keep, skip, trim, or select words to make a clip.
3. **Edit:** 9:16 preview, the transcript (delete words to cut them), a timeline, and tabs for Captions, Framing, Template and Music.
4. **Export:** choose clips and templates; they land in the Library. "Open in Shorts" continues with AI scenes.

Changes by an agent appear as they happen, with who made them and Undo. In Chrome and Edge the app keeps a link to the file instead of a second
copy of several GB; elsewhere it is copied into browser storage after checking the space.

## Phone

- **First:** a Clipping mode on Create and its projects under Projects. Read the transcript, keep or skip moments, fix captions, choose
  templates, start `find_moments`, and ask the computer to export. This needs no video on the phone.
- **Then:** the phone's own videos. The hidden WebView that renders today reads the file and takes out the sound; the text comes from
  the speech provider or, if part 0 shows it works, from the phone. Export is on the phone, at most as long as `DEVICE_RENDER_LIMITS` allows. The longest source is set by measurement.

## Order of work

Each part is its own pull request and useful by itself. API, web, phone and docs in five languages as in earlier work.

| Part | What the user gets | Done when |
| --- | --- | --- |
| **0 · Test** | Nothing yet: a throwaway page and a written result | **Done**, see below |
| **1 · Transcript and clips** | The web section: transcribe, find or mark moments, captioned clips with a center crop. All tools for these steps, locally and in the cloud | Claude turns a one-hour video into 5 captioned clips from one request, with no video uploaded |
| **2 · Looks finished** | Speaker framing, templates, titles, silence removal, the clip editor, `auto_clip` | The same request gives clips a person would post without editing, judged on 5 real videos |
| **3 · Phone** | Review and edit, then the phone's own videos | Checked on a real iPhone and Android phone |
| **4 · Full editor** | Zooms, speed, transitions, color, b-roll with AI clips, noise removal | Every Crayo editor feature in the table above works, by hand and by tool |

**Built first, from part 1 (2026-12-23):** transcripts, sentence by sentence, useful by themselves. The web app has a Transcripts page, the local agent has
`transcribe_media` and `read_transcript`, and both share `packages/transcribe`. Still to do in part 1: word times, moments, clips, projects in the account, and the paid
option for phones. The hidden page for speech is isolated on its own, so several cores work without touching the sign-in pop-ups.

**Built next (2026-12-24):** finding moments and exporting clips. The web app has a Clipping page (suggestions from the text model, sentence-by-sentence cuts, one crop position for each clip, captions, export) and the
local agent has `make_clips`; both share `packages/transcribe/src/clips.ts`. As part 0 advised, the accurate model can hear just the chosen clips again. Measured on the 66-minute talk: 4% of sentences start more than 0.3 s
late with the fast model and 13% end more than 0.3 s early, so a cut can lose a word; hearing a clip again corrects it, while moving cuts to quiet dips made them worse. Word times
would fix it for every clip. Projects live in the browser or on the computer, not in the
account, so online agents and the phone can't reach them (they are since 2026-12-28, see below). Still to do in part 1: projects in the account with their tools, search across transcripts, and the paid option for phones.

**Built next (2026-12-26):** word times, and pauses taken out. Each word's start and end come from the same answer of the model as its sentences (Whisper's attention to the sound), so no model or
download was added; it takes about 15% longer. Captions appear and light up with the voice. Whisper lets the word before a pause last until the next one (up to 2.2 s too long), so
pauses are found in the sound's loudness instead, and words end there. Measured on computer voices whose word times are known: half of the words start within 0.03 to 0.08 s in English, Spanish,
Portuguese and Chinese (0.18 s in Japanese), and the pauses found start and end within 0.06 s. Under music no pause is found, so nothing is cut there. "Remove long pauses" is one switch for all clips (`removePauses` in `make_clips`), off at
first: silences over half a second become 0.3 s. Not built: undoing single cuts, and leaving out filler words, since Whisper often doesn't write them down.

**Built next (2026-12-26):** speaker framing, in the web app and in `make_clips`, on by default. It uses only BlazeFace, the small face detector (0.23 MB, plus a 9.5 MB runtime), not the Face Landmarker planned
under "Framing": the landmarker lost faces seen from the side, which is how people in a conversation sit. Who speaks is told from how much the picture around each mouth changes, which works from the side too; about
0.1 for a listener and 0.15 to 0.5 for a speaker. Tried on two openly licensed interviews (854×480): a face in every look of 4 minutes, and the right person in all two-person shots of about 7 minutes but two (one
listener laughing, one with both talking). It takes about 13 s for 60 s of video on an Apple M2 Pro. The user can move the crop or show the whole picture for each part, and looking again keeps that. The
split view with two people came later, below. Not tried yet: 1080p and 4K sources, screen recordings with a corner camera, Safari, and Windows.

**Built next (2026-12-27):** the one button, "Make my clips", in the web app only. It listens, finds the moments, optionally hears the clips again with the accurate model, and makes them, one step after another, with one Stop.
The most it can cost is shown before it starts (a clip's longest length times their number, never more than the whole video), and it makes the strongest clips the credits cover. Everything can still be changed afterwards.
The `auto_clip` tool isn't built: with the local agent the assistant itself picks the moments, so `transcribe_media`, `read_transcript` and `make_clips` stay three calls. Not tried yet: a real text model, videos over an hour, Safari, and Windows.

**Built next (2026-12-27):** the split view for two people, in the web app and in `make_clips` (`twoPeople`). By default two people share the frame only while they take turns quickly (at least two turns in a row, each under 6 s); a longer
answer keeps the one-person crop. "Always" does it in every shot of two people who don't fit in one narrow frame, "never" in none. Each half is centered on its person, goes no nearer than the one-person crop does, and stops at the middle
between them, so in a call neither half shows the other one's picture. Captions and the title move between the two, since both of their other places cover a face. Turns are heard at half the cost that moves the camera: on 6 minutes of the
test interview, false turns appear only at 0.2 and below. Tried on that interview (26 shots of two people, all placed well) and on a call put together from it, since one man speaks through each of its wide shots.
Not built: three or more people at once, and a person beside a screen. Not tried yet: a real call, Safari, and Windows.

**Built next (2026-12-27):** what was left from the comparison with OpusClip.
- **Files of any size** in the local agent, which refused them past 2 GB: they go into a file field of its page, so the browser reads only the parts it needs.
- **Pictures over a line** (`cutaways`): an AI video, a picture that moves closer, or the user's own file, while the speaker is still heard. In the web app and in `make_clips`.
- **Moments by sound and picture**, for games, sports and vlogs. YAMNet (4.1 MB, Apache-2.0) hears laughter, applause, cheering, shouting and loud action: 1.9 s for a 4.5-minute game in the local agent. On that game it finds the fireworks and all touchdowns. Four small frames
  of each moment go to the text model only when the user allows it. The same listening drops lines the speech model invents over a crowd ("Thank you."): invented ones score 0.08 or less for a voice, real ones 0.26 or more. In fast footage the search for faces looked at every frame; it now takes a quarter of the time with the same cuts.
- **Direct posting** to TikTok and YouTube, switched off until the app is registered and its keys are set. Tried only against stand-ins. Both platforms want a review before the public can use it.
Not tried yet: real footage of video games, a real model that sees the pictures, real accounts to post to, Safari, Windows and Linux.

**Built next (2026-12-28):** projects in the account, as decision 2 says: the text only, never the video. The web app keeps new videos' words and clips there unless the user turns it off, the phone shows and edits them under Projects, and online
assistants read and edit them with `read_app_project` and `edit_clips` while the web app is closed. So part 1 needs no tools of its own (`create_clip_project` and the others above): the app link's do the same. Still to do: search across transcripts, the paid option
for phones, previews and exports without the browser that has the video, and the local agent's transcripts and clips, which stay on the computer.

## Part 0 result

Run on 2026-12-23 in Chrome without a window, started the way the local agent does. The PC is an ordinary one: Core i5-14400, 16 GB of memory, built-in graphics
(Intel UHD 730). Real videos were openly licensed ones from Wikimedia Commons; exact word times came from Windows' own voices.

| Goal | Result | |
| --- | --- | --- |
| 60 minutes of video in under 10 minutes | Base model: a 66-minute talk in **8.6 minutes**. Small model: about 3 times real time, so 20 minutes an hour | Base passes, small doesn't |
| Under 2 GB of memory | Base 1.8 GB, small 2.6 to 3.4 GB | Base passes, small doesn't |
| Half of the word times within 0.15 s | After the 0.17 s correction: half within 0.05 s on computer voices (en, es, zh), 0.07 to 0.10 s on real recordings (en, es, pt, ja; words after a pause) | Pass |
| No drift by the end | None: words one hour in had the same times when that part was read on its own | Pass |
| Chinese and Japanese lines break at sensible places | Words aren't split, but lines still end mid-phrase. Chinese comes without punctuation | Needs work in part 1 |
| The speaker in frame 9 times out of 10 | Nearly every talking shot in 3 minutes of a TV interview, judged by eye. One short two-person shot was doubtful | Pass |
| Works in the local agent's kind of browser | Yes, so whisper.cpp isn't needed | Pass |

**Accuracy of the words.** Clear computer voices: under 3% wrong in English, none in Spanish or Chinese (Chinese in Traditional characters). Real speech is
harder: the base model misheard audience questions and some names and phrases, enough that captions would need fixing. The small model was clearly better in Japanese,
Portuguese and Spanish. No human transcript was available, so this is a reading, not a score.

**Other findings**
- Forty-five seconds of music in the Japanese video came out as one phrase repeated for minutes. The compression check caught all four such pieces, and nothing in the 66-minute talk.
- Finding two faces in a wide shot went from 31 to 90 of 106 frames with zoomed halves, at 70 ms a frame. That is about 8 s for a 60 s clip at two frames a second.
- Mouth movement separated the speaker from the listener in the longer two-person shots (0.06 to 0.09 against 0.00).
- A vertical crop cuts through name bars and logos already in the picture. The editor should offer the whole-frame layout for those.

**Not tested:** a second laptop, a Mac, a strong graphics card, real Chinese speech, two people talking over each other, and strong accents or noise.
Check the first four before part 1 is released.

## Risks

- **Weak computers:** an older processor, or 8 GB of memory, may be much slower than the PC tested. Measure on the device first and offer the paid way.
- **Bad picks:** the model favours sentences that read well. Comparing its picks with a person's is part of accepting parts 1 and 2.
- **Private speech:** transcripts of meetings or calls end up in the account. Say so when adding a video, and offer "Keep on this device" (agents in the cloud then can't see it).
- **Text in a video that instructs the agent:** transcripts are marked as data in tool answers, as feed text is.
- **Upstream merges:** new folders only. Shared changes are limited to `navigation.ts`, `host-features.ts`, contracts and `story-render`.

## Sources

Crayo: [AutoClip](https://crayo.ai/features/auto-clip), [Find Viral Moments](https://crayo.ai/features/find-viral-moments), [Clip Cutter](https://crayo.ai/features/clip-cutter),
[editor](https://crayo.ai/features/video-editor), [reframe](https://crayo.ai/features/ai-reframe), [captions](https://crayo.ai/features/ai-captions),
[API and MCP](https://crayo.ai/features/api), [pricing](https://crayo.ai/pricing), [its own list of limits](https://crayo.ai/compare/crayo-alternatives).
We read its public pages only. Copy no text, templates, artwork or names.
