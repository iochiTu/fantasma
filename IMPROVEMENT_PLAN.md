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
- **File cleanup.** Every new stored file is noted before it is written and the note is cleared when its asset or sync row is saved. Deleting an asset, an account or a replaced sync file records its keys in the same transaction. A sweep every minute removes due files that no row names, retries failures with backoff and logs keys that keep failing. The System page shows the backlog. New indexes on the asset and sync storage keys keep the check cheap.
- **Verified locally.** The API suite passed 205 cases with one bucket case skipped, the affected suites also passed on local Postgres, and app lint, localization, mobile tests and the API, Admin, mobile and contracts type checks passed. Against a running dev API with the mock video provider, a batch was submitted, resubmitted with the same key, found by its key, completed in about 12 seconds and charged once. The System page showed the cleanup row. The phone screen was only type checked: the Expo web build kept the Supabase settings from `apps/mobile/.env`, so it couldn't be tried with the development sign-in.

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
3. **Protect generated media and operating costs.** Durable deletion and orphan cleanup are implemented (above); on staging, check the sweep against the bucket and the System page backlog. Stream uploads and validate direct bucket uploads, which needs a decision on bucket CORS and upload limits. Measure render memory and latency under load. Before opening a paid beta, compare recorded provider costs with invoices, tune the spend alert and confirm Sentry events on staging.
4. **Verify remaining client behavior.** Exercise signed-in Stories, invitation and authorization recovery on staging. Check localized CLI startup errors, plugin themes, native focus order, keyboard placement on phones and tablets, and cached Fly rebuilds. Record any issues in the acceptance checklist.
5. **Expand operations and integrations.** Finish API key controls, speech and story MCP tools, OpenAPI parity and restore drills. Base worker isolation, failover and multi-instance deployment on measured need and approved infrastructure costs.
6. **Keep refactors incremental.** Extract shared code when touching a feature, keep each change independently reviewable and run the existing suites. Keep the remaining workbench consolidation items in the backlog.

Use existing operational limits while measuring. Get approval for changes to timeouts, retry counts, concurrency, quotas, paid automatic actions and extra infrastructure. No production rollout is implied by a local implementation.
