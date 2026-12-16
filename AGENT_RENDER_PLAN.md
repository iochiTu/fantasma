# Agent renders on the user's computer

**Approved 2026-12-16. All parts are built and checked locally; nothing is deployed.**

Agents (Claude, ChatGPT, Cursor, scripts) ask for renders through our MCP, and our server makes them. This plan lets the
user's own open web tab make them instead and keep the video in the web Library. It answers part of the question left open
in [LOCAL_FIRST_PLAN.md](LOCAL_FIRST_PLAN.md) and [IMPROVEMENT_PLAN.md](IMPROVEMENT_PLAN.md): where agent renders run.

| Part | What the user gets | State |
| --- | --- | --- |
| 0 · Hidden-tab check | Proof that a tab in the background can do this | Passed in Chrome and Edge, until the browser unloads the tab. Safari not tested |
| 1 · API and MCP | Nothing visible: the server can hand a render to a browser | Built |
| 2 · Web app | `render_video` renders in the open tab and lands in the Library | Built |
| 3 · Stories and agent files | Story renders too, and agents' clips, images and speech arrive in the Library | Built |

## Why

- A 300 s 720p story took 730 s of one CPU core on the server and a 300 s 1080p one 1,505 s. The browser made the 1080p one
  in 57 s on an M2 Pro ("Render load measurements").
- The web app keeps its work in the browser, but agents' videos stay on our server until the user copies them with
  "From your phone".

## What happens

1. The user turns on **Render agents' videos in this browser** (Settings → Agent setup, or account menu → Agents & API).
2. An agent calls `render_video`, `render_story` or `render_story_animatic`. The API checks it, moderates its text and holds the credits, as today.
3. If a browser with the setting on is connected, the job waits for it. Otherwise the server renders it, as today.
4. The tab claims the job, downloads its files, renders and saves the MP4 to the Library.
5. The tab reports that it finished. The credits are charged, and the agent's `get_generation` says the video is in the
   user's Library on that computer.

Generating clips, images and speech doesn't change: it runs at the providers, through our server, with our keys. With the setting
on, the web app also copies what agents made to the Library.

## Decisions

| Question | Decided | Why |
| --- | --- | --- |
| On by default? | **No.** Set per browser and account | It uses the user's computer, and agents that expect a download link would stop getting one |
| No tab open? | **The server renders it** | The agent's work never gets stuck. An agent can ask to wait for the browser instead |
| Can the agent get a link? | **Only from a server render** (`renderOn: "server"`) | The file never reaches us. Uploading it on request can come later |
| Price | **Same credits** as a server render | Already decided for browser renders |
| Keep the server copy of agents' clips (part 3)? | **Yes** | Agents still need them for later renders |

## Design

### Who renders

`render_video`, `render_story`, `render_story_animatic` and their REST routes take an optional `renderOn`:

| Value | Meaning |
| --- | --- |
| `auto` | A connected browser with the setting on, else the server. The default for API keys and connected apps |
| `device` | Wait for a browser, for up to 2 hours. Then the job fails and nothing is charged |
| `server` | As today. The default for the apps' own sessions, so the phone's server renders never go to a browser |

The default is worked out when the job is created, not written into the request, so resending an older request with the same
`Idempotency-Key` still matches.

### A job waiting for a browser

It is an ordinary render job with `provider = "browser"` (`BROWSER_RENDER_PROVIDER`), so limits, credit caps, cancelling,
the admin portal and account deletion already cover it. The runner gets one new branch for that provider, before it looks
for an adapter (`JobRunner.step`); without it these jobs would fail as `MODEL_UNAVAILABLE`.

| State | Job status | What moves it on |
| --- | --- | --- |
| Waiting | `queued` | A claim. With `auto`, the server takes it after 60 s unclaimed, or 10 minutes if that browser is busy with another render |
| Rendering | `running` | Progress reports renew a 3-minute lease (`job_tasks.next_at`, as server renders do) |
| Lease lost | back to `queued` | `auto`: the server takes it. `device`: waits again, and fails after 3 losses |
| Done | `succeeded` | Charged once, with no server file |

Moving to the server changes the job's and its task's provider to `render` and restarts the 30-minute deadline. A tab that
reports back after losing its job is refused and discards its video, so nothing is charged twice.

### Knowing which browser is connected

The tab opens `GET /v1/events?renderDevice=<id>&renderMax=720p|1080p`. The stream exists, but the web doesn't use it yet.

- While it is open, the API refreshes a row in a new `render_devices` table on each 20 s ping and sends any waiting job. This
  works with several API servers, where the in-process events alone would not.
- A stream is needed because the web's job polling stops while its tab is hidden, which is when agents are usually working.
- An open connection doesn't prove that the page is awake. That is why an unclaimed job still moves on after 60 s.
- API keys may read `/v1/events`, so `renderDevice` has to be refused for them explicitly.

### New routes

Sessions only. They stay out of `KEY_ROUTES`, so keys and connected apps can't reach them.

| Route | Does |
| --- | --- |
| `POST /v1/renders/device/:id/claim` | One browser wins. Answers the render request and fresh links to its files |
| `POST /v1/renders/device/:id/progress` | Renews the lease. Says if the job was canceled |
| `POST /v1/renders/device/:id/finish` | Completes and charges |
| `POST /v1/renders/device/:id/release` | The browser can't do it: `auto` goes to the server |

### What agents and apps see

- A job gains an optional `render: { on: "device" | "server" }`. A finished device render has empty `results`.
- The tool descriptions and MCP instructions say this, and say to use `renderOn: "server"` when a link is needed.
- **No new error codes.** Installed apps check error codes against a fixed list and would reject a job with an unknown one.
  Failures use `RENDER_FAILED`, including running out of time (`expireJob` records `PROVIDER_FAILED` today).

### In the web app

- **One tab per browser** listens and renders, chosen with a Web Lock. One render runs at a time.
- It reuses `renderMedia`, the wake lock and the warning before closing. Files are read from the claim's links instead of the
  Library, and aren't saved there.
- The video is saved with the source "Agents" and the server job's id, so a retry doesn't save it twice.
- The top bar shows the render with its progress and **Stop**. A message links to the video when it is done.
- Own-key mode never connects. It makes no requests to Fantasmai.

## Parts

### 0 · Hidden-tab check

Before building, render a 60 s story in a hidden tab in Chrome, Edge and Safari, started by an event from the server:
right after hiding the tab, and after an hour hidden. The renderer works in a Web Worker without page timers, so it should
keep its speed, but browsers may freeze or discard idle tabs.

**Go on if** Chrome and Edge finish both. If only the one-hour case fails, go on and tell users to keep the tab visible.
If hidden tabs can't render at all, stop and reconsider a local app.

**Results** (Windows 11, i5-14400, UHD 730, Chrome 158 and Edge 159, no developer tools attached):

| Story | Tab | Chrome | Edge |
| --- | --- | --- | --- |
| 60 s, 720p | visible | 11.8 s | 11.0 s |
| 60 s, 720p | hidden | 12.3 s | 12.3 s |
| 300 s, 1080p | hidden | 122 s (briefly visible twice) | 116 s |

- The pictures matched the visible render, and events reached the hidden tab within 2 ms.
- The longest wait between progress reports was 10.6 s, well inside the 3-minute lease.
- A window that is only covered by another one counts as hidden too.
- The check rendered but didn't save. Saving then turned out to hang in a hidden tab: Chrome doesn't load a `<video>`
  there, and the workbench measures videos with one. `saveFile` (`stories/files.ts`) stores files without it.
- **Open:** Safari, which needs a Mac.

**After an hour hidden**, with about 3 of 16 GB of memory free:

- **Edge failed.** It unloaded the tab 6 minutes after it was hidden behind another one, most likely to save memory, so the render
  an hour later never reached it. A Web Lock and an open connection don't prevent this.
- **Chrome is not proven.** Its window came into view several times, so its render (14.7 s) only followed 6 minutes hidden. A plain
  second tab behind it kept running for an hour.

As decided above, we went on and tell users, in the setting's text. Unloading the real app's tab on purpose in Edge showed what
happens then: its connection ends, and once the tab is loaded again it copies the files it missed and makes the renders that still
wait, each charged once. An `auto` render that nobody claims within a minute goes to the server (API tests, with a fake renderer).

### 1 · API and MCP

- **Contracts:** `renderOn`, the claim/progress/finish/release schemas, `render` on jobs.
- **Database:** one new migration, `render_devices` (user, device id, largest resolution, last seen) with row-level security.
  Add it to the tables account deletion clears.
- **API:** `createRender` picks the place; the runner branch; the four routes; device presence on `/v1/events`; a way to
  complete a task without a file (`completeTask` needs one today). The FFmpeg checks apply only to server renders.
- **MCP and OpenAPI:** `renderOn` on `render_video`, with new descriptions.

Safe to deploy alone: no browser registers yet, so `auto` always means the server.

**Tests:** two browsers claiming one job; each move to the server; a lost lease; cancelling while waiting and while rendering;
finishing late; charging once; a key's credit cap; keys refused on the new routes and on `renderDevice`; another user's job;
unchanged results for agents whose user hasn't opted in.

### 2 · Web app

- **New** `apps/web/src/cloud/agent-renders.ts`: the setting, the listening tab, claim, render, save, report.
- **Small changes:** `connect.ts` (start it), `agents.tsx` (the switch, and a notice if this browser can't render),
  `active-jobs.tsx` (progress), `stories/render/index.ts` (files from links), `stories/files.ts` (the source name).
- **Strings** in all five languages.

**Also built:** a render without progress for 5 minutes is given back, so a stuck step can't hold up the queue. Closing the tab
gives its render back at once instead of after 3 minutes.

**Checked locally** with an MCP client and mock clips: a hidden Chrome tab made a 4 s and a 100 s 1080p video (37 s), each
charged once and still there after a reload; Stop; a second tab taking over; and closing the only tab, which handed the render
to the server. That computer has no FFmpeg, so the server's own render after a handover is covered only by tests with a fake
renderer.

**Done when** Claude Code, connected to a local API, makes clips and calls `render_video` with the Fantasmai tab hidden; the
video plays from the Library after a reload; credits are charged once; and closing the tab mid-render ends with a server render.

### 3 · Stories and agent files

- **Story renders:** `render_story` and `render_story_animatic` take `renderOn`, with the same defaults as `render_video`. The take
  stays on the story without a file (`renderedOn: "device"`), so its cost still counts, and the phone says that the video is on the
  user's computer. Renders started on the phone still go to the phone or the server.
- **Captions:** a browser can always burn them in. A story that moves to a server without libass is made without captions.
- **Notifications:** none to the phone for these renders, because it has no video to open.
- **Which files an agent made:** assets carry `agentMade` when a key or connected app generated them (not its uploads), and
  `GET /v1/assets?agentMade=true` lists them.
- **Copying them** (`agent-renders/files.ts`): the tab that listens for renders copies new files when a job finishes, when it
  connects, and every 5 minutes. It starts with files made after the setting was turned on. Each file is copied once, so one
  deleted in the browser stays deleted. A file that fails is tried 5 times. When the browser is full, copying stops and says so.
  The server keeps its copies. Story voice lines stay out, as in the phone's Library.
- **Saving in a hidden tab:** every video and sound file is now saved without waiting for a `<video>` or `<audio>`. The web's own
  story clips and voice lines had the same wait, so they are saved in hidden tabs too.

**Checked locally** with an MCP client and mock media, in a minimized Chrome window that stayed hidden: an agent's animatic and
story render were made and saved in 1 to 3 s, each charged once; its image, speech and clip arrived in Assets; files made while the
browser was closed arrived on the next visit; a deleted copy stayed deleted after a reload; and the web's own story takes were
saved. The phone's new line was checked in its web version, not on a phone.

**Not checked:** Safari, a real FFmpeg render after a handover, real Postgres (the API tests ran on PGlite), and staging's file links.

## Risks

| Risk | Answer |
| --- | --- |
| Browsers freeze or discard idle tabs | Edge does when memory is short (part 0). Unclaimed and stalled jobs go to the server, and missed files are copied later |
| Server renders of long videos are slow, and may miss the deadline | Same as today. Fewer reach the server, but its size still needs deciding |
| The browser is the only copy | Same as other web work. The message on completion suggests downloading it |
| A modified client could skip the charge | Already accepted for browser renders |
| The finished video isn't moderated | Same as web renders: its clips, title and captions were checked |
| More open connections | One per opted-in browser. Staging allows 1,000 in total and 5 per user |

## Not in this plan

Agents editing the hosted canvas, saving to a normal folder, a local app, rendering agents' videos on the phone, and uploading
a device render to get a link.
