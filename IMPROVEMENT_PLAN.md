# Fantasmai improvement plan

This is the implementation update to the Antigravity roadmap. [PLAN.md](PLAN.md) remains the product specification. The [acceptance checklist](apps/docs/content/docs/progress/pending-test.mdx) covers changes ready for manual review. The [backlog](apps/docs/content/docs/progress/todo.mdx) tracks open work.

## Phase 2.3 · Media and card actions

Implemented locally. Device acceptance and deployment remain open.

- Uploads and generation jobs keep the original file and can add a signed WebP preview. Small images reuse the original. Missing FFmpeg support or a failed preview leaves the asset usable. The API also measures uploaded audio and reads image dimensions through the model gateway.
- Story responses include the user's referenced assets. Clients can show shots and play audio without fetching every asset separately. Voice previews reuse an existing matching take, so listening never starts a paid generation.
- Mobile Image Studio supports one to four results, presets, prompt reuse, references, variations, Quick Clip handoff and a swipeable, zoomable viewer. The Library supports search, media filters, hiding intermediate takes and bulk deletion. Projects includes covers, search, pagination, local short drafts and a read-only outline of synced canvases.
- Short Story keeps a request key across interrupted submissions. An accepted clip job can finish after disconnect. Unsent clips still need the app to resume. Final rendering remains an explicit user action.

## Phase 3 · Visual design, performance and accessibility

Implemented locally. Native device, signed-in cloud and deployment checks remain open.

- **Web and Admin.** The workbench, portal and mobile controls share an indigo accent, quieter backgrounds and a consistent heading hierarchy. The narrow navigation drawer links to recent work. Asset folders and cards have keyboard and touch menus. The canvas title supports direct editing, cancellation and focus return. Invitation and authorization requests can recover from transient failures. Local Web startup loads without Supabase.
- **Mobile creation.** Image and short-video prompts stay with the primary action above the keyboard. Story steps keep navigation and saving within reach, show errors above long forms and ask before discarding edits, deleting or redrafting. Loading cards and expanding shot details respect reduced motion. Selection feedback uses Expo Haptics. Media saves show a dismissible status next to the action. The existing active-jobs panel remains available across tabs.
- **Language and accessibility.** CLI startup and navigation use the shared translations. The localization scan now covers the CLI interface. Portuguese uses “tela” consistently for the canvas. The credit balance and shot details are exposed to assistive technology. The shared registry supplies localized built-in node descriptions.
- **Delivery.** The Web, Admin and API Fly Dockerfiles install dependencies from workspace manifests before copying the source tree. Check warm rebuilds with a Dockerfile 1.20 builder. All 23 workspace manifests match the lockfile.
- **Verified locally.** In a separate browser session, folder menu navigation, right-click, Escape, canvas rename, focus return and narrow-screen recent work were checked. The selected suites covered 219 workbench cases, 37 localization cases, nine Web cases and five mobile cases. The temporary plugin bundling case was excluded.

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

Measured locally in the API image. Staging measurements and the decisions below remain open.

- **Method.** `pnpm --filter @fantasmai/api render-bench` (in the API image, `node dist/render-bench.js`) runs the FFmpeg renderer on made-up 9:16 stories and records wall time, CPU time, peak FFmpeg and Node memory, and temporary disk. Each shot is a 6 s 768p clip or a 1080×1920 keyframe with a 5 s voice line and a caption. Music ducks under the voice lines, and every third shot dissolves into the previous one. After each render, the script builds the media moderation request the job sends, without sending it. The runs used the API image (Debian FFmpeg 5.1 with libass) in Docker on an Apple M2 Pro, pinned to one CPU with 2 GB of memory and no swap. That is close to staging's `shared-cpu-1x` machine with 2 GB, but on arm64, with a faster core and no throttling.

| Render | Output | Wall time on one core | CPU s | FFmpeg peak | Node added | Temp disk | File |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 60 s story, 720p | 58.5 s | 139 s (2.4× output) | 139 | 196 MB | 194 MB | 357 MB | 30 MB |
| 60 s story, 1080p | 58.5 s | 294 s (5.0×) | 294 | 354 MB | 411 MB | 636 MB | 82 MB |
| 300 s story, 720p | 292 s | 730 s (2.5×) | 729 | 194 MB | 939 MB | 1.8 GB | 146 MB |
| 300 s story, 1080p | 292 s | 1,505 s (5.2×) | 1,505 | 355 MB | 829 MB, then moderation fails | 3.2 GB | 407 MB |
| 60 s animatic, 720p | 58 s | 101 s (1.7×) | 101 | 192 MB | 68 MB | 57 MB | 12 MB |
| 60 s animatic, 1080p | 58 s | 189 s (3.3×) | 189 | 350 MB | 140 MB | 115 MB | 25 MB |
| 300 s animatic, 720p | 290 s | 496 s (1.7×) | 496 | 194 MB | 393 MB | 278 MB | 60 MB |
| 300 s animatic, 1080p | 290 s | 939 s (3.2×) | 938 | 352 MB | 797 MB | 568 MB | 123 MB |

"Node added" is the peak above the process's idle size (about 110 MB in the script). Wall and CPU times come from one sequential run. Memory comes from a second run with garbage collected between renders, where times agreed within 5%.

- **CPU sets latency.** A render needs 1.7 to 5.2 seconds of one core per second of output, and FFmpeg keeps the core busy the whole time. Two 60 s 720p stories at once on one core took 283 s each, and three took 428 s each. So `RENDER_CONCURRENCY` above the machine's vCPU count adds memory (about 190 MB of FFmpeg per render) and delay, without throughput.
- **Staging's shared CPU can't meet the render deadline.** A Fly `shared` vCPU runs at 6.25% of a core once its burst balance is spent ([docs.fly.io/machines/cpu-performance](https://docs.fly.io/machines/cpu-performance/)). The balance is at most 500 s and starts at 5 s on a new machine. The figures below assume a Fly core as fast as an M2 core, so they are the best case:
    - With a full balance, the 300 s 720p story (729 CPU s) would take about an hour, and the 300 s 1080p story about 4.5 hours.
    - On a freshly started machine, the 60 s 720p story would take about 36 minutes.
    - The job deadline is 30 minutes from creation, queue time included.
    - On one dedicated (`performance`) core, the longest 1080p story would take about 25 minutes. That leaves little room for queueing or a slower core.
- **Moderation multiplies memory for long renders.** During a render job, Node peaked at six to seven times the finished file. `render.ts` copied the output once, and media moderation holds the video as a base64 data URI, the JSON body and its UTF-8 encoding at the same time. Measured on its own, the moderation request for a 300 MiB render takes about 1.7 GB, more than a 2 GB machine has beside the API. Above about 384 MiB, the data URI passes V8's string limit (`ERR_STRING_TOO_LONG`). That error wasn't an `ApiError`, so the runner rendered the whole video again, up to five attempts, until the deadline. The 300 s 1080p test story came out at 407 MiB and hit this. It is also unverified whether the moderation provider accepts bodies of this size within its 15 s timeout.
- **Fixed after measuring.** A render over `MAX_DATA_URI_BYTES` (about 384 MiB, `media.ts`) now fails as `RENDER_FAILED` before moderation, returning its credits, and is not rendered again. `render.ts` also keeps the file it reads instead of copying it. Re-measured, that copy didn't change the peak: Node added 936 MiB for the 300 s 720p story (939 before) and 193 MiB for the 60 s 720p one (194). The copy was already collected by the time moderation ran, so moderation alone sets the peak. Dropping it only helps between the render and moderation, and where no media moderation is configured.
- **Temporary disk.** Intermediate segments are encoded at CRF 17, so the 300 s 1080p render peaked at 3.2 GB of temporary files, and 1.8 GB at 720p. Two renders at once double that. Fly doesn't document a Machine's root filesystem size, so check `df -h /tmp` on staging.
- **FFmpeg memory is modest but grows with threads.** It stayed between 190 and 355 MB per render with one CPU. x264 starts more threads when more CPUs are visible: on all 12 cores of the Mac, a 60 s 720p render peaked at 434 MB. Measure again on the chosen machine size.
- **File sizes are likely high.** The grainy test pattern encodes at 4.2 Mbit/s at 720p and 11.7 Mbit/s at 1080p, probably more than real footage. Memory and the string limit depend on file size, not length. The 2 GB sizing in `deploy/fly/api.toml` assumes finished videos of up to 200 MB, which this 300 s 1080p render exceeded.

Decisions needed before long or 1080p renders run on staging or later (each changes infrastructure, limits or moderation, so each needs approval):

1. **Where renders run.** Options: dedicated CPUs for the API machine, a separate render process group, or a shorter limit until then. Rerun `render-bench` on the chosen size.
2. **How renders are moderated.** A render's pictures (clips, keyframes, uploaded images) were each moderated when they were saved, and its captions and title are moderated as text. A render could be checked on sampled frames instead of the whole file, or not checked again. Until then, renders over about 384 MiB fail. Renders from roughly 250 to 300 MiB up risk running a 2 GB machine out of memory, since moderation holds about 6.5 times the file beside the API.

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
3. **Protect generated media and operating costs.** Durable deletion and orphan cleanup are implemented (above); on staging, check the sweep against the bucket and the System page backlog. Sync uploads now stream through the API (above); direct bucket uploads were set aside, which keeps bucket CORS and upload limits as they are. Render memory and latency were measured locally (above): decide where renders run and how they are moderated, then run `render-bench` and real renders on staging. Before opening a paid beta, compare recorded provider costs with invoices, tune the spend alert and confirm Sentry events on staging.
4. **Verify remaining client behavior.** Exercise signed-in Stories, invitation and authorization recovery on staging. Check localized CLI startup errors, plugin themes, native focus order, keyboard placement on phones and tablets, and cached Fly rebuilds. Record any issues in the acceptance checklist.
5. **Expand operations and integrations.** Key expiry, speech and story MCP tools, OpenAPI parity and the restore check are implemented (above). Run a restore drill on staging, agree how much data a restore may lose and how long it may take, and decide on bucket backups. Base worker isolation, failover and multi-instance deployment on measured need and approved infrastructure costs.
6. **Keep refactors incremental.** Extract shared code when touching a feature, keep each change independently reviewable and run the existing suites. Keep the remaining workbench consolidation items in the backlog.

Use existing operational limits while measuring. Get approval for changes to timeouts, retry counts, concurrency, quotas, paid automatic actions and extra infrastructure. No production rollout is implied by a local implementation.
