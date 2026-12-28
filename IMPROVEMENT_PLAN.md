# Fantasmai improvement plan

This is the implementation update to the Antigravity roadmap. [PLAN.md](PLAN.md) remains the product specification. The [acceptance checklist](apps/docs/content/docs/progress/pending-test.mdx) covers changes ready for manual review. The [backlog](apps/docs/content/docs/progress/todo.mdx) tracks open work.

## Phase 2.3 · Media and card actions

Implemented locally. Device acceptance and deployment remain open.

- Uploads and generation jobs keep the original file and can add a signed WebP preview. Small images reuse the original. Missing FFmpeg support or a failed preview leaves the asset usable. The API also measures uploaded audio and reads image dimensions through the model gateway.
- Story responses include the user's referenced assets. Clients can show shots and play audio without fetching every asset separately. Voice previews reuse an existing matching take, so listening never starts a paid generation.
- Mobile Image Studio supports one to four results, presets, prompt reuse, references, variations, Quick Clip handoff and a swipeable, zoomable viewer. The Library supports search, media filters, hiding intermediate takes and bulk deletion. Projects includes covers, search, pagination and local short drafts. (Web canvases stay in the browser that made them, so the phone no longer lists them.)
- Short Story keeps a request key across interrupted submissions. An accepted clip job can finish after disconnect. Unsent clips still need the app to resume. Final rendering remains an explicit user action.

## Phase 3 · Visual design, performance and accessibility

Implemented locally. Native device, signed-in cloud and deployment checks remain open.

- **Web and Admin.** The workbench, portal and mobile controls share an indigo accent, quieter backgrounds and a consistent heading hierarchy. The narrow navigation drawer links to recent work. Asset folders and cards have keyboard and touch menus. The canvas title supports direct editing, cancellation and focus return. Invitation and authorization requests can recover from transient failures. Local Web startup loads without Supabase.
- **Mobile creation.** Image and short-video prompts stay with the primary action above the keyboard. Story steps keep navigation and saving within reach, show errors above long forms and ask before discarding edits, deleting or redrafting. Loading cards and expanding shot details respect reduced motion. Selection feedback uses Expo Haptics. Media saves show a dismissible status next to the action. The existing active-jobs panel remains available across tabs.
- **Language and accessibility.** CLI startup and navigation use the shared translations. The localization scan now covers the CLI interface. Portuguese uses “tela” consistently for the canvas. The credit balance and shot details are exposed to assistive technology. The shared registry supplies localized built-in node descriptions.
- **Delivery.** The Web, Admin and API Fly Dockerfiles install dependencies from workspace manifests before copying the source tree. Check warm rebuilds with a Dockerfile 1.20 builder. All 23 workspace manifests match the lockfile.
- **Verified locally.** In a separate browser session, folder menu navigation, right-click, Escape, canvas rename, focus return and narrow-screen recent work were checked. The selected suites covered 219 workbench cases, 37 localization cases, nine Web cases and five mobile cases. The temporary plugin bundling case was excluded.

## Creator workspace · Web and shared workbench

Implemented locally for the shared Web and CLI workbench. The native mobile implementation is covered below.

- Home opens on the composer. Six original illustrated scenes fill in an editable image or video prompt. Choosing another idea asks before replacing edited text and keeps attached references.
- The prompt library can open a draft in Create. The workbench passes the text in memory. Only an explicit submission on Home requests generation during that handoff.
- Home, Canvas, available Stories, and History are reachable from the workspace. The composer keeps model controls, cost estimates where available, and the current mode together. Conversations scroll independently above it.
- Web sign-in and the workspace share the same artwork. On phones the navigation drawer holds secondary actions so the account and model settings stay accessible.

Checked desktop and narrow browser layouts in both themes, the local own-key path, switching modes, draft replacement and cancellation, and opening a library prompt. Web and CLI UI type checks, application lint, the translation baseline, and the Web and locale suites passed. Live sign-in, generation with a configured provider, device checks, and deployment remain open.

## Creator workspace · Native mobile

Implemented locally in the Expo app.

- Create and sign-in share the Web artwork. The composer supports Image, Video and Story. Six illustrated scenes use the same editable prompts as Web in all five languages.
- Choosing a scene asks before replacing edited text. Drafts pass to the existing editors in memory. Opening an editor or reusing a prompt from the Library does not start generation.
- Projects displays wide covers and story progress. Projects and Library share search and clear controls. Profile offers device, light and dark themes alongside language selection.

Checked the signed-out Expo web preview at phone widths with placeholder connection settings. Checks covered scene selection, cancelling a replacement, returning from the AI consent screen, retaining text across tabs, theme switching and multilingual layouts. Native iOS and Android acceptance remains open for keyboards and safe areas, sign-in, reference picking, populated project and library searches, and live generation. No release was deployed.

## Phase 4.3 · Trust and safety, observability and the admin portal

Implemented locally. Staging, Sentry and provider billing checks remain open.

- **Moderation.** Uploaded references and generated images, videos and renders are moderated before the asset is saved. Rejected media and their previews are not stored, and moderation never charges the user. Each moderation call is logged in `text_requests` with its tokens and any provider cost.
- **Diagnostics.** The API writes structured JSON request logs with the route template, request id, status and duration. The Web, mobile, Admin and API clients report errors to Sentry only when a DSN is configured, without request bodies, credentials, user input or media links.
- **Cost and spend alerts.** Jobs and text requests store `provider_cost_microusd` when the provider reports a cost. Providers that report none count as unpriced. The API compares the last 24 hours of provider cost with the seven-day daily average every 15 minutes. It logs one error, which Sentry receives when configured, if the spend exceeds `SPEND_ALERT_RATIO` times the average (default 3, 0 turns it off) and `SPEND_ALERT_MIN_USD` (default 25). The alert repeats at most every six hours.
- **System and catalog.** The System page lists the full model catalog with prices, provider models, capabilities, resolutions and durations. It shows each provider's failure rate and p95 latency over the last hour and 24 hours, database latency and pool waits, bucket reachability, FFmpeg, render failures, queue lag and the worker heartbeat. The figures are computed from the database when the page loads; no separate metrics service was added. Admins can disable or re-enable a configured model. The switch is audited, stored in `disabled_models` and picked up by every API instance within five seconds. Running jobs finish.
- **Reports, accounts and billing.** Reports filter by reason and close atomically with a note, rolling back removed files and refunding a job at most once. Staff can revoke API keys and OAuth apps, browse ledger entries and assets, and confirm a full Stripe refund where allowed.
- **Analytics and logs.** The Overview charts generations, failure rate, sign-ups, active users, text requests, tokens, credits and provider cost. Today is bucketed by hour. Count axes use whole numbers, and each figure shows its change against the same span of the previous period. Gross margin is USD revenue minus provider cost. Jobs, text requests, purchases, reports and staff actions filter by date range in the staff member's time zone, and by provider, error code, API key, purpose, actor or action where relevant. Usage and every log export CSV with ids only, without emails or prompts, capped at 5,000 rows, with formula cells neutralized. Every list page has a Refresh button. The user list and the Overview use grouped queries instead of per-row subqueries.
- **Verified locally.** The API suite passed 192 cases with six FFmpeg and bucket cases skipped, alongside 37 localization cases, app and boundary lint, the localization scan and the API and Admin type checks. In a browser against a throwaway local API, the Overview changes and hourly view, the System page, disabling and re-enabling a model (`MODEL_UNAVAILABLE` until restored), staff action entries, job filters, usage and the user list were checked. The CSV files were checked through the API.

## Background continuity and file cleanup

Implemented locally. Device, staging and push receipt checks remain open.

- **Short Story clip batches.** The phone hands every waiting shot to `POST /v1/shorts/batches` in one request and may close. The job runner starts the clips as the account's running-job limit allows and sends one push when they have all finished, opening the short. Each clip's Idempotency-Key is the shot's request key, so a clip started earlier, by an older app or by another batch, is never started or charged again. The batch has its own key, saved on the phone before sending, so resending after a lost answer returns the same batch. `GET /v1/shorts/batches?key=` finds a batch whose answer never arrived.
- **Cost, stopping and consent.** The server prices the whole batch and refuses it up front when the account can't pay for the clips not yet started. The phone asks once before starting, with the total, and says the video is only made when the user taps Make video. Stop drops waiting clips and stops running ones; discarding a short drops waiting clips and lets running ones finish into the Library. The shots forget a batch only after the server confirms, so a failed stop can't leave clips running unseen. When credits run out mid-batch, the remaining clips fail with that reason and the phone offers to buy credits.
- **File cleanup.** Every new stored file is noted before it is written and the note is cleared when its asset or sync row is saved. Deleting an asset, an account or a replaced sync file records its keys in the same transaction. A sweep every minute removes due files that no row names, retries failures with backoff and logs keys that keep failing. The System page shows the backlog. New indexes on the asset and sync storage keys keep the check cheap. The timings and the clip start retries are settings (`CLEANUP_*`, `SHORT_CLIP_START_ATTEMPTS` in `apps/api/.env.example`) with the defaults above.
- **Verified locally.** The API suite passed 205 cases with one bucket case skipped, the affected suites also passed on local Postgres, and app lint, localization, mobile tests and the API, Admin, mobile and contracts type checks passed. Against a running dev API with the mock video provider, a batch was submitted, resubmitted with the same key, found by its key, completed in about 12 seconds and charged once. The System page showed the cleanup row. The phone screen was later tried in the Expo web build, signed in through local Supabase against a throwaway API database: drafting three shots, the price check (216 credits refused on a 200-credit account, 144 after shortening), the confirm step, one batch request, the screen picking the batch back up after a reload, three clips charged 48 credits once each, and a retake as its own batch. A native build, closing the app and the push remain for milestone 2.

## Operations and integrations

Implemented locally on the branch after the cleanup work. Staging checks remain open.

- **API key expiry.** A key can expire after 30, 90 or 365 days, or never. The web's Agents & API form offers these with 90 days preselected; an API request without `expiresInDays` makes a key that never expires, as before. An expired key gets `API_KEY_EXPIRED` (401) on every route, its last-used time stops moving, and its owner can renew it for 90 days from the list. Connected apps (OAuth) don't expire this way. Admin's user page marks expired keys.
- **Speech and story tools for agents.** MCP gains `generate_speech` (and speech prices in `estimate_cost`), `list_stories`, `get_story`, `make_story_keyframe`, `make_story_voice_line`, `make_story_clip`, `render_story_animatic` and `render_story`. A key may read stories and start these takes, charged to the key and its cap and safe to resend with the same idempotency key, but it can't create, edit or delete a story: scripts are still written in the apps.
- **OpenAPI parity.** `/v1/openapi.json` now describes every REST route a key may call (21 operations, including credits, assets, events, chat completions and the story takes), and a test fails when a key route has no operation or the reverse. References inside the generation and render schemas pointed nowhere; they now resolve.
- **Streamed sync uploads.** `PUT /v1/sync/*` writes the body to storage as it arrives instead of holding it in memory: on disk in 1 MiB writes, and to a bucket in 8 MiB multipart parts (one PUT when it fits). The 200 MB limit holds whether or not the client declares a length, and a failed upload leaves no file or part behind. Asset uploads stay buffered, at 20 MB, because moderation and previews read the whole file. Direct bucket uploads were not built: they need bucket CORS and a change of limits.
- **Restore drills.** `deploy/RESTORE.md` says what holds the data, how to dump and restore, and why a full API must not run on a drill copy. `pnpm --filter @fantasmai/api restore-check` reads a restored database and reports its schema version, row-level security on every table, row counts against the source and, with `--files`, whether the files its rows name are in storage. The first drill ran on local Postgres; staging has none yet, and the bucket has no backup.
- **Verified locally.** The API suite, app lint, localization checks, the mobile tests and the API, Admin, Web, mobile and contracts type checks passed.

## Render load measurements

Measured locally in the API image, on staging, and in the browser. **Decision implemented for Web:** web animatics and final renders now run directly in the user's browser (Mediabunny/WebCodecs in a Web Worker + `OfflineAudioContext` + BS.1770 `-16 LUFS` leveling, settled via `/v1/renders/browser*` with zero clip or MP4 uploads); phones render on the device too when they can (the same renderer in a hidden WebView). Agents' renders (`render_video` and the story renders) can run in the user's open web app too, when they turn that on ([AGENT_RENDER_PLAN.md](AGENT_RENDER_PLAN.md)). Only the other agent/MCP renders and phones that can't render (no H.264/AAC encoder, or longer than `DEVICE_RENDER_LIMITS`) stay on the server, so the server-render sizing question below now covers far fewer renders. The plan behind it, the pull requests that shipped it and what is still open are in [LOCAL_FIRST_PLAN.md](LOCAL_FIRST_PLAN.md).

- **Method.** `pnpm --filter @fantasmai/api render-bench` (in the API image, `node /app/dist/render-bench.js`) runs the FFmpeg renderer on made-up 9:16 stories. It records wall time, CPU time, peak FFmpeg and Node memory, and temporary disk. Each shot is a 6 s 768p clip or a 1080×1920 keyframe with a 5 s voice line and a caption. Music ducks under the voice lines, and every third shot dissolves into the previous one. After each render, the script takes the moderation stills and builds the request the job sends, without sending it. The local runs used the API image (Debian FFmpeg 5.1 with libass) in Docker on an Apple M2 Pro, pinned to one CPU with 2 GB of memory and no swap.

| Render | Output | Wall time on one core | CPU s | FFmpeg peak | Node added | Temp disk | File |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 60 s story, 720p | 58.5 s | 139 s (2.4× output) | 139 | 196 MB | 89 MB | 357 MB | 30 MB |
| 60 s story, 1080p | 58.5 s | 294 s (5.0×) | 294 | 354 MB | 84 MB | 636 MB | 82 MB |
| 300 s story, 720p | 292 s | 730 s (2.5×) | 729 | 194 MB | 159 MB | 1.8 GB | 146 MB |
| 300 s story, 1080p | 292 s | 1,505 s (5.2×) | 1,505 | 355 MB | 428 MB | 3.2 GB | 407 MB |
| 60 s animatic, 720p | 58 s | 101 s (1.7×) | 101 | 192 MB | 21 MB | 57 MB | 12 MB |
| 60 s animatic, 1080p | 58 s | 189 s (3.3×) | 189 | 350 MB | 30 MB | 115 MB | 25 MB |
| 300 s animatic, 720p | 290 s | 496 s (1.7×) | 496 | 194 MB | 73 MB | 278 MB | 60 MB |
| 300 s animatic, 1080p | 290 s | 939 s (3.2×) | 938 | 352 MB | 140 MB | 568 MB | 123 MB |

Wall and CPU times come from one sequential run, before moderation used stills. Compared with an otherwise identical run, taking the stills adds about 8 to 25 s of CPU. "Node added" is the peak above the script's idle size (about 110 MB), measured with moderation on stills and with garbage collected between renders.

- **Browser renders on Mac.** Using the same 9:16 synthetic clips, stills, 5 s voice lines, EN/CJK captions, crossfades every third shot, and ducked pink-noise music (`renderInBrowser` in headless Microsoft Edge on the same Apple M2 Pro with macOS VideoToolbox H.264/AAC WebCodecs; `safaridriver` lacked Remote Automation, so Safari Mac runs remain in the manual acceptance checklist):

| Render | Output | Wall time | Audio mix | Added browser RSS | JS heap | File |
| --- | --- | --- | --- | --- | --- | --- |
| 60 s story, 720p | 58.5 s | 12.6 s (0.22×) | 16 ms | +398 MB | 146 MB | 30.6 MB |
| 60 s animatic, 720p | 58.0 s | 11.3 s (0.20×) | 4 ms | +271 MB | 267 MB | 25.3 MB |
| 300 s story, 1080p | 292.0 s | 57.0 s (0.20×) | 55 ms | +803 MB | 348 MB | 309.9 MB |

All three browser outputs verified with `ffprobe` / `ffmpeg -af ebur128` as H.264/AAC 30 fps, tagged `AI-generated with Fantasmai`, at `-16.0 LUFS` integrated loudness (`-9.9` to `-10.3 dBFS` peak).

- **Long videos.** `apps/local-agent/bench/long-render.ts` (the local agent's headless browser, Apple M2 Pro with 32 GB, 1080p, clips with sound, voice lines, captions, crossfades and ducked music). "Before" mixed all the sound at once; "after" mixes it in 30 s chapters and looks only at the frames around each clip. Memory is the most all of the browser's processes held.

| Video | Wall time | Sound | Browser | Page | File |
| --- | --- | --- | --- | --- | --- |
| 5 min, before | 63 s | | 2,362 MB | 1,206 MB | 106 MB |
| 5 min, after | 63 s | 5 s | 1,896 MB | 657 MB | 104 MB |
| 20 min, before | 251 s | 24 s | 3,657 MB | 2,734 MB | 388 MB |
| 20 min, after | 235 s | 13 s | 1,824 MB | 693 MB | 402 MB |

All at `-16.0 LUFS`. Not measured on a computer with 8 GB.

- **Phone renders.** The same renderer, run in each phone's web view (the Claude app's, holding every file in memory) on 9:16 synthetic stories with stills, voice lines, captions, crossfades and ducked music. Every run finished; videos are 59 / 295 s long because of crossfade overlap. The app's renders hold less (files are read as their shots start, and the video is saved in 2 MiB pieces). These set `DEVICE_RENDER_LIMITS` (300 s at both sizes).

| Phone | Render | Wall time | File |
| --- | --- | --- | --- |
| iPhone 16 Pro, iOS 18.7 (WKWebView, H.264 High) | 60 s 720p | 13.0 s (0.22×) | 9.8 MB |
| | 300 s 720p | 61.9 s (0.21×) | 47.4 MB |
| | 60 s 1080p | 24.4 s (0.41×) | 28.2 MB |
| | 300 s 1080p | 151.0 s (0.51×) | 147.2 MB |
| Galaxy S26 (Android WebView, Chrome 158, H.264 High) | 60 s 720p | 10.0 s (0.17×) | 23.2 MB |
| | 300 s 720p | 46.5 s (0.16×) | 117.1 MB |
| | 60 s 1080p | 16.8 s (0.28×) | 44.9 MB |
| | 300 s 1080p | 90.3 s (0.31×) | 220.9 MB |

In the app's own WebView, the iOS Simulator (whose H.264 High and Main encoders accept a setup and then stop after a few frames, so it uses Baseline) rendered the 60 s 720p story in 24.9 s, and the Android emulator (Main) in 28.1 s; neither says anything about phone speed. On the S26 the sound step took 11.2 s at 1080p against 2.7 s at 720p, probably because the mixer decodes each clip's whole file; worth a look if 1080p phone renders feel slow.

- **On staging.** The staging API runs on one `shared-cpu-1x` machine (x64, 2 GB) with 7.4 GB free on its root filesystem. The idle API used 139 MB. The benchmark ran there beside the live API:
    - A 60 s 720p story took 204 s and 203 CPU s. The idle machine's burst balance covered it all. Its core is about 1.46 times slower than the M2's. FFmpeg peaked at 206 MB, Node added 56 MB, temporary files reached 359 MB, and the moderation request was 407 KB.
    - Straight after, a 60 s 1080p story didn't finish within 30 minutes. It ran at full speed for about 375 s. For the rest of the run, the hypervisor took 1,360 s (CPU steal in `/proc/stat`), leaving it about 6% of a core. It had used 436 CPU s when the deadline stopped it. The API kept passing its health checks, but the machine's burst balance was spent.
- **CPU sets latency.** A render needs 1.7 to 5.2 seconds of one M2 core per second of output, and FFmpeg keeps the core busy the whole time. Two 60 s 720p stories at once on one core took 283 s each, and three took 428 s each. So `RENDER_CONCURRENCY` above the machine's vCPU count adds memory (about 190 MB of FFmpeg per render) and delay, without throughput.
- **Staging's shared CPU can't meet the render deadline.** A Fly `shared` vCPU runs at 6.25% of a core once its burst balance is spent ([docs.fly.io/machines/cpu-performance](https://docs.fly.io/machines/cpu-performance/)), which the 1080p run above confirms. The balance is at most 500 s and starts at 5 s on a new machine. The job deadline is 30 minutes from creation, queue time included. At staging's measured speed:
    - With a full balance, a 300 s 720p story would take about 2.5 hours, and a 300 s 1080p story about 7.5 hours.
    - On a freshly started machine, a 60 s 720p story would take about 53 minutes.
    - On one dedicated (`performance`) core, a 300 s 720p story would take about 18 minutes, but a 300 s 1080p story at least 37.
- **Renders are now moderated on stills.** Media moderation used to send the whole render as a base64 data URI. Node then peaked at six to seven times the file: 939 MB added for the 300 s 720p story. A 300 MiB render needed about 1.7 GB for the request alone, more than a 2 GB machine has beside the API. Above about 384 MiB, the request couldn't be built (V8's string limit), and the runner rendered the whole video again, up to five times, until the deadline. Now a finished render is moderated on up to 12 JPEG stills of at most 768 px, one per 5 s, spread across it. They go in one request (`checkFrames`) of about 400 to 490 KB, and one blocked still blocks the video. Every picture in a render was moderated when it was made or uploaded, and its captions and title as text, so the stills check what the render put together. Node now adds about the file's size: 428 MB for the 407 MB 300 s 1080p render. `render.ts` also no longer copies the finished file.
- **Temporary disk.** Intermediate segments are encoded at CRF 17, so the 300 s 1080p render peaked at 3.2 GB of temporary files, and the 300 s 720p one at 1.8 GB. Staging's 7.4 GB free holds one such render at a time, and two at once would nearly fill it.
- **FFmpeg memory is modest but grows with threads.** It stayed between 190 and 365 MB per render with one CPU, locally and on staging. x264 starts more threads when more CPUs are visible: on all 12 cores of the Mac, a 60 s 720p render peaked at 434 MB. Measure again on the chosen machine size.
- **File sizes are likely high.** The grainy test pattern encodes at 4.2 Mbit/s at 720p and 11.7 Mbit/s at 1080p, probably more than real footage. The finished file is still held in memory once while it is stored. The 2 GB sizing in `deploy/fly/api.toml` assumes finished videos of up to 200 MB, which this 300 s 1080p render exceeded.

Decision still needed before long or 1080p **phone and agent/MCP** renders run on the server in staging or later (web renders now run in the user's browser above). It changes infrastructure, so it needs approval:

1. **Where server renders (phone and agents) run.** Options:
    - dedicated CPUs: one `performance` core covers 300 s at 720p, but 300 s at 1080p needs more cores or a shorter limit;
    - a separate render process group, so renders don't spend the API's CPU;
    - a shorter server render limit until then.

   Rerun `render-bench` on the chosen server size.

## Changes to the sequence

| Track | Implemented | Reason for moving it forward |
| --- | --- | --- |
| Phase 3 · Mobile | Resume and recent media on Home, appearance preferences, better contrast and touch controls, referral copy, foreground and reconnect refresh, route error recovery | A returning creator needs to recover work and reach the next action quickly. |
| Phase 3 · Performance | Separate client translation bundles, deferred workbench previews, cached canvas measurements, Web and Admin compression, disabled public Admin source maps | Reduce work on startup and while browsing large projects. |
| Phase 4 · Storage | Disk-backed signed byte ranges, streamed sync reads, conditional manifest downloads scoped to the signed-in session | Keep video seeks and repeated syncs from transferring an entire unchanged file. |
| Phase 4 · Admin | Queued and running job filter, keyboard access to task details, localized confirmation and cancellation errors | Staff can inspect the same queue counted in the overview. |
| Phase 5 · Verification | App and shared boundary lint, React Hooks rules, root scripts, Web typecheck in CI and workbench type fixes | Check each subsequent change against a passing baseline. |

## Next milestones, in order

1. **Accept the creation loop on devices.** Use a development client with Expo Haptics and the other native modules and an API with FFmpeg and FFprobe. Verify both themes, screen readers, reduced motion, pinch and swipe, deleting mixed selections, background playback cleanup, expiring links and account switching. Check request counts with a large story. On staging, verify the thumbnail column and story take index before rollout.
2. **Finish background continuity.** The Short Story batch is implemented (above). On a development build, check it with the app closed, offline resubmission, Stop and discard, and the push that opens the short. Check push receipts and any remaining timeline and export gaps on both clients.
3. **Protect generated media and operating costs.** Durable deletion and orphan cleanup are implemented (above); on staging, check the sweep against the bucket and the System page backlog. Sync uploads now stream through the API (above); direct bucket uploads were set aside, which keeps bucket CORS and upload limits as they are. Render memory and latency were measured locally and on staging, renders are moderated on stills, and web renders now run directly in the browser (above): decide where phone/agent server renders run, then check real renders on staging. Before opening a paid beta, compare recorded provider costs with invoices, tune the spend alert and confirm Sentry events on staging.
4. **Verify remaining client behavior.** Exercise signed-in Stories, invitation and authorization recovery on staging. Check localized CLI startup errors, plugin themes, native focus order, keyboard placement on phones and tablets, and cached Fly rebuilds. Record any issues in the acceptance checklist.
5. **Expand operations and integrations.** Key expiry, speech and story MCP tools, OpenAPI parity and the restore check are implemented (above). Run a restore drill on staging, agree how much data a restore may lose and how long it may take, and decide on bucket backups. Base worker isolation, failover and multi-instance deployment on measured need and approved infrastructure costs.
6. **Keep refactors incremental.** Extract shared code when touching a feature, keep each change independently reviewable and run the existing suites. Keep the remaining workbench consolidation items in the backlog.

Use existing operational limits while measuring. Get approval for changes to timeouts, retry counts, concurrency, quotas, paid automatic actions and extra infrastructure. No production rollout is implied by a local implementation.
