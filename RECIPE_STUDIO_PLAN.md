# Recipe Studio

A creator can teach one assistant a video format, then ask another to make an original episode on a different device. Sign both assistants into the same Fantasmai account. Work is on `feat/recipe-studio`. Read `AGENTS.md` before editing. Find commits with `git log --oneline -- RECIPE_STUDIO_PLAN.md`.

## Decisions agreed with the owner

- Use a hybrid approach. Start with conversation and supported production tools. Add reusable visuals and, later, isolated rendering for custom code. Account recipes contain data only.
- When a creator likes a new format, offer to save it. Save on explicit intent. A creator can also design and save a recipe without generating media.
- Allow ordinary language edits. Keep episode corrections local to that video unless the user asks to apply them in future. Ask about scope when unclear.
- Use a clearly matching recipe automatically, name it and quote production as usual. If several match, ask which one. A recipe never authorizes spending, posting, sharing or uploads.
- Prefer the episode request, then recipe settings, then saved branding, then production defaults. Retain reference originality checks. Keep local files on the computer unless the user explicitly requests transfer.

## Stages and progress

| Stage | Deliverable | State |
| --- | --- | --- |
| 1A | Account ownership, shared contract, immutable revisions, cleanup | Implemented, awaiting verification |
| 1B | Hosted recipe tools, discovery, local and account separation | Implemented, awaiting verification |
| 1C | Cross-assistant management, history, conflict and privacy checks | Practice MCP checks passed, live devices pending |
| 2A | Conversation to original script, production defaults and pinned revision | Practice planning checks passed |
| 2B | Extract from a production, refine, duplicate and combine recipes | Mock production verified, creator review pending |
| 2C | Preview, execution capabilities, guide, acceptance and handoff | Upload handoff implemented, preflight next |

## Implementation notes

- 2C upload. If a chat cannot transfer an MP4, send the signed-in user to the `uploadVideo` URL returned by `get_account` or `list_account_recipes`. The web page previews the chosen file locally and sends it only after the user taps upload. Find it by name via `list_files`. There is no public upload token. Check this on actual phones.

- 1C. The plugin and five local tutorials distinguish saving on this computer from saving directions to an account. An explicit transfer means rewriting portable directions with the user's agreement. There is no background upload or account execution of code. The plugin evaluator now reads Windows line endings.

## Local verification

- Mock production completed under its 40-credit quote (40 simulated credits used). Verified inheritance of a built-in track, caption style and visual preset, rejection of unfinished sources, optional example linking, retrieval after deletion and account removal clearing both recipe tables. The renderer returned placeholder bytes. This checks orchestration only.

- Using the Agent plugin practice server with PGlite and mock providers, two separate authenticated MCP connections shared a recipe. A different user could neither see nor modify it. Checked duplicate names, a private path, stale update and deletion, restore, old version reads, removal and revoked credentials. Management cost zero credits. The first run uncovered a PGlite SELECT row count difference, fixed before rerunning. The five plugin skill checks passed.

## Tool details

- 2B. Ask `get_video` for `script: true` to inspect timing, scene direction and settings. The Agent generalizes instructions and calls `save_account_recipe` with `fromVideoId` to inherit safe production defaults. It can link a finished example by request. Reading a revision reports `produced` and, when available, `latestVideoId`. Combining formats is an Agent writing task. Keep each source separate and save under a new name.

- 2A. Read the recipe, write an original script following its instructions, then pass `recipeId`, `recipeVersion`, `inputs` (an object of episode strings), `brief` and `script` to `plan_video`. The server validates inputs and applies supported defaults. The assistant interprets creative rules. Plans with a recipe require an assistant-written script to avoid unrequested paid drafting. Production keeps the recipe identity, revision, title and episode values. No later recipe lookup is needed to finish it.
- Practice run with two connections verified lookup, required inputs, script requirement, account isolation, language change, aspect override, old plan after rename or deletion and zero planning charges. A duration target is a preference, actual timing follows the shots.

- 1B. `apps/api/src/mcp-recipes.ts` exposes `list_account_recipes`, `read_account_recipe`, `save_account_recipe`, `recipe_history`, `restore_recipe` and `delete_account_recipe`. Use `edit: {id, expectedVersion}` plus complete content to update. Omit edit and choose a fresh title for an independent copy. Local `save_recipe` still writes only to this computer.

- 1A. `packages/contracts/src/recipes.ts` defines the reusable content. `apps/api/src/db.ts` stores the owner and current version in `video_recipes`, with complete snapshots in `video_recipe_versions`. `apps/api/src/recipes.ts` scopes reads and writes by account. Restoring creates a new revision. Account deletion removes recipes and revisions. Production media is independent.
- Keep one commit per stage and update this file in each commit. A stage marked implemented still needs the device checks below. Do not merge or publish without the owner's approval.

## Acceptance walkthrough

1. In a practice account ask Claude to design a three-clue city mystery and save it without making media. Verify credits unchanged. Try finding it by a word from the description.
2. Connect a different assistant to the same account. Open a fresh chat, make an episode about a new city and inspect the planned script, settings and cost before approving. Close the chat, then retrieve the video from a different device.
3. Request one change for this episode, then a permanent change. Verify only the latter creates a revision. Try restoring, duplicating, combining and editing from a stale chat.
4. Try a different account, revoked access and deletion. Check isolation, no automatic local uploads and continued access to completed videos after recipe deletion.
5. Try a studied reference, a missing required input and a custom animated map on a phone. Verify clear preflight guidance and zero surprise charges. Review generated media with a real creator.

## Deferred scope

Phase 3 adds interactive cards and mobile management, phase 4 a playable recipe gallery, phase 5 reusable graphics, phase 6 isolated custom rendering, and phase 7 community sharing. Verify hosted tools and sign-in on each target assistant and phone before claiming support. Published ChatGPT plugin availability and directory approval are separate from local implementation.
