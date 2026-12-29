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
| 1C | Cross-assistant management, history, conflict and privacy checks | Next |
| 2A | Conversation to original script, production defaults and pinned revision | Planned |
| 2B | Extract from a production, refine, duplicate and combine recipes | Planned |
| 2C | Preview, execution capabilities, guide, acceptance and handoff | Planned |

## Implementation notes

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
