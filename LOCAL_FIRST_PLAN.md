# Local-first web app

The plan, approved on 2026-12-15, to keep the web app's work on the user's computer and render web videos in the
browser. It is kept here as a record of what was decided and what shipped. All of it is merged.

| Part | Pull request | State |
| --- | --- | --- |
| 1 · Web work stays in the browser | [#8](https://github.com/iochiTu/fantasma/pull/8) | Merged |
| 2 · Stories kept in the browser | [#9](https://github.com/iochiTu/fantasma/pull/9) | Merged |
| 3 · Renders in the browser | [#10](https://github.com/iochiTu/fantasma/pull/10) | Merged |
| Own-key mode (planned for later) | [#10](https://github.com/iochiTu/fantasma/pull/10) | Merged |

## Why

Staging showed that a shared CPU can't finish long renders before their deadline, and that renders are costly to run
on servers ("Render load measurements" in [IMPROVEMENT_PLAN.md](IMPROVEMENT_PLAN.md)). The web app should keep each
user's work on their own computer. The server keeps only what it must: the account, credits, and jobs still running.
Web renders run in the browser and save to the local Library. The phone keeps rendering on the server.

## Decisions

- **Everything on the web stays local:** the canvas, stories and every file.
- **Phone and agent work can be copied** into the browser on request.
- **One exception since 2026-12-28:** the words and clips of long videos in Clipping are kept in the account too, unless the
  user turns that off, so the phone and online assistants can work on them. The videos stay in the browser.
- **Browser renders cost the same credits** as server renders (1 per started 10 s), unless the user brings their own keys.
- **Own-key mode** was planned for later, in its own plan. It shipped in #10 instead: Canvas, Create and Stories run on
  the user's own provider keys, with no credits and no requests to Fantasmai.
- **Backups:** the browser is asked to keep the data, and users export it to a file.

What doesn't change:
- The server still sees each job's inputs and outputs briefly: it calls the providers and moderates their results.
- The phone, agents (API keys, MCP), server Story batches and server renders stay as they are.

## 1 · Web work stays in the browser (#8)

- No automatic sync. The browser's IndexedDB is the only copy, and signing out keeps the work.
- When another account signs in, the user signs in as the work's owner or removes it.
- Startup asks for persistent storage. The account menu shows the space used and offers **Back up and restore**
  (canvases and assets in upstream's .zip formats).
- Generations and reference uploads are temporary on the server (`keep: false`, `assets.expires_at`). They stay out of
  the Library, the browser deletes each result's server copy once it has it, and the sweep removes the rest after
  `TEMPORARY_FILE_TTL_HOURS` (a week).
- A workspace copy synced before this is brought down once, then deleted on request (`GET`/`DELETE /v1/sync`).
- The phone no longer lists web canvases.

Changed from the plan: backups to the user's own WebDAV storage weren't built. The browser can reach a user's server
only if it allows CORS, or through upstream's local proxy, which cloud mode hides.

## 2 · Stories kept in the browser (#9)

- Stories live in IndexedDB `fantasmai-stories`, and their files are Library assets. `local-model.ts` applies changes and
  derives what the screens read, the way the server does. Other tabs refresh through a BroadcastChannel.
- The prompt builders moved to contracts (`story-prompts.ts`), so the browser and the server build the same takes.
- `POST /v1/stories/drafts/script` and `/drafts/shots` draft from a story sent in the request and save nothing.
- Takes are ordinary `/v1/generations` jobs with `keep: false`. One tab follows each take, saves its file and deletes
  the server copy. A take left running finishes on the next visit.
- A "continue" shot's first frame is read in the browser. "Make missing …" starts jobs from the page, 3 at a time.
- **From your phone** copies a server story with its files, or single Library files. **Back up and restore** also
  exports and restores stories.

Added along the way: until part 3, the animatic and render ran on the server. For that, temporary uploads accepted video
and `POST /v1/renders` took `keep: false`. Once part 3 shipped nothing used them, and they were removed.

## 3 · Renders in the browser (#10)

- `renderInBrowser` (`apps/web/src/cloud/stories/render/`) renders the animatic and the final video in a Web Worker on an
  `OffscreenCanvas` with Mediabunny and WebCodecs: H.264 and AAC at 30 fps, tagged `AI-generated with Fantasmai`.
- Clip sound, voice lines and ducked music are mixed in an `OfflineAudioContext` and levelled to -16 LUFS
  (`loudnessGainDb` from contracts).
- Credits are held and settled through `POST /v1/renders/browser` (with an `Idempotency-Key`), `/finish` and `/cancel`.
  A hold left open is released after 2 hours. The render is recorded in `jobs` with provider `browser`.
- The finished MP4 is saved to the local Library. No clip or result is uploaded.
- While rendering, the tab holds a Web Lock and a screen wake lock and warns before closing. A browser that can't encode
  gets a notice naming Chrome, Safari and Edge.
- Measured on an M2 Pro (Edge), a 300 s 1080p story rendered in 57 s with about 800 MB more memory. The figures are in
  [IMPROVEMENT_PLAN.md](IMPROVEMENT_PLAN.md).

## Own-key mode (#10)

- Chosen on the sign-in screen ("Use your own API keys") or from the account menu.
- Canvas, Create and Stories, renders included, run on the user's own channels in the browser. Nothing is charged, and
  nothing goes to the Fantasmai API or Supabase.
- It shares the browser's workspace with cloud mode.

## Still open

- **Safari on the Mac** hasn't rendered in an automated run. It is in the acceptance checklist, with the other rows for
  this work (`apps/docs/content/docs/progress/pending-test.mdx`).
- **Phones render on the device** when they can, with the web's renderer in a hidden WebView; the video stays on the
  phone unless the user uploads it to the Library, where it counts against their storage. Selling storage plans is a
  later plan.
- **Where agent renders, and renders from phones that can't make them, run** on the server is still to decide
  ([IMPROVEMENT_PLAN.md](IMPROVEMENT_PLAN.md), "Render load measurements"). It changes infrastructure, so it needs approval.
- **Phone renders can't finish in the background on iOS** (that needs native `BGContinuedProcessingTask`): leaving the app
  cancels the render, and nothing is charged.
- **Backups to the user's own storage** (WebDAV) weren't built.

## Risks accepted

- **No automatic web↔phone continuity.** Work moves only when it is copied.
- **The browser is the only copy.** Clearing site data or losing the computer loses anything not backed up, and
  browsers may refuse persistent storage.
- **Browser render charges are enforced by the client,** so a modified client could skip them.
- **Long 1080p renders depend on the user's machine** and need the tab kept open.
