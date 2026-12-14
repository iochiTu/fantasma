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
2. **Finish background continuity.** Move unsent Short Story work to a durable server batch. Make total credit cost, cancellation, retries and final render consent visible. Verify that reconnecting cannot submit a second paid job. Check push receipts and any remaining timeline and export gaps on both clients.
3. **Protect generated media and operating costs.** Record pending deletions durably and retry orphan cleanup. Stream uploads and validate direct bucket uploads. Measure render memory, latency, queue age and provider costs. Define moderation decisions for references and outputs before opening a paid beta.
4. **Verify remaining client behavior.** Exercise signed-in Stories, invitation and authorization recovery on staging. Check localized CLI startup errors, plugin themes, native focus order, keyboard placement on phones and tablets, and cached Fly rebuilds. Record any issues in the acceptance checklist.
5. **Expand operations and integrations.** Finish staff filters and report resolution, provider health, API key controls, speech and story MCP tools, OpenAPI parity and restore drills. Base worker isolation, failover and multi-instance deployment on measured need and approved infrastructure costs.
6. **Keep refactors incremental.** Extract shared code when touching a feature, keep each change independently reviewable and run the existing suites. Keep the remaining workbench consolidation items in the backlog.

Use existing operational limits while measuring. Get approval for changes to timeouts, retry counts, concurrency, quotas, paid automatic actions and extra infrastructure. No production rollout is implied by a local implementation.
