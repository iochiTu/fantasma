# Fantasmai Recipe Studio

**Current checkpoint** — Phases 1A through 2C are committed locally on `feat/recipe-studio` through `40373529`. Keep the implementation, trial notes and follow-up fixes on this branch. No push, deployment, merge or live assistant trial has been performed.

The goal is for a creator to teach Fantasmai a reusable video format in one chat and make a new episode from another device. The creator should be able to do this without learning a schema, writing code or re-explaining a previous conversation.

## Next session

**First milestone** — Save a recipe on a phone, then find it and preview a new episode in a fresh chat with a different assistant. The creator should never have to paste the recipe again. The credit balance should stay unchanged.

- [ ] Confirm `git status --short --branch` shows `feat/recipe-studio`. Check which revision the test API and web app are running and whether the recipe migration is applied.
- [ ] Connect ChatGPT and Claude to the same Fantasmai test account where supported. Verify that each can list and read account recipes and that the phone can save one. Record any unavailable tools or sign-in blockers in the [trial log](#trial-log).
- [ ] Run steps 1–3 of the [creator trial](#creator-trial-to-run-next). Compare the saved version and credit balance before and after each request. Verify a one-off language change leaves the recipe unchanged.
- [ ] Check phone uploads, unavailable graphics and account isolation with disposable data. Keep generation and paid samples pending until the owner approves a budget.
- [ ] Record failures with the exact prompt, expected outcome and observed result. Commit each fix separately on this branch and repeat the affected check. Review the results with the owner before deciding on Phase 3.

## Continue with ChatGPT, Gemini or Claude

Give a new assistant this file first. For a code review, it can also read the optional `changes.patch` in the handoff archive. To edit or run the project it needs access to the repository and this branch. It does not need personal chat history, passwords, provider keys or uploads. A coding assistant working on the repo and a chat app connected to Fantasmai are two different setups.

**Starter prompt**

> Continue Fantasmai Recipe Studio from RECIPE_STUDIO_PLAN.md. Read AGENTS.md and inspect the branch and current changes before editing. Phases 1A–2C are implemented. Start with the acceptance checklist, tell me which checks you can actually perform, and record results here. Keep local and account recipes separate. Work on one stage at a time. Ask before spending credits, publishing, merging or starting Phase 3. If you only have the Markdown, walk me through the creator trial and mark anything you cannot verify.

### Bringing the branch home

The starting commit is `e58d8073a9aade42514a9d9261afa983ed892738`. If the branch is already in your checkout, use it directly. Otherwise, the optional archive includes an incremental Git bundle of the feature commits. In a clean clone containing the starting commit, put the extracted files one folder above the clone and run the following from the repository root. Stop if verification fails or if a branch with this name already exists.

```sh
git status --short --branch
git bundle verify ../recipe-studio.bundle
git fetch ../recipe-studio.bundle refs/heads/feat/recipe-studio:refs/heads/feat/recipe-studio
git switch feat/recipe-studio
git log --oneline e58d8073..HEAD
```

The patch is a readable view of the same changes. Do not apply it on top of the imported branch. The ZIP omits the base repository, installed dependencies, accounts and media. Keep the code private.

## Product decisions

- Conversation comes first. Use the existing production tools for supported work. Add interactive controls and reusable graphics later. Saved account recipes contain data and creative directions. They cannot run code.
- When a creator likes a new format, offer to save it. Save only on request.
- A creator can design, revise and save a recipe without generating media or spending credits.
- Accept changes in everyday language. Default to this episode. Revise a recipe only for future-facing requests. Clarify ambiguous scope.
- Use a clear personal match automatically and say which one. If several fit, ask. A recipe grants no permission to spend, upload, post or share. The usual explicit production budget still applies.
- Episode choices override recipe defaults, followed by applicable brand preferences and production defaults. Keep originality checks for studied references. Keep computer recipes and files local unless the creator explicitly asks for a transfer.

## Implementation ledger

| Stage | What shipped on the branch | Local evidence |
| --- | --- | --- |
| 1A · `f0bee810` | Private account storage, immutable revisions, ownership and account deletion | Temporary database exercised by management and deletion checks |
| 1B · `4167a418` | Six hosted MCP tools for finding, reading, saving, history, restoring and deleting | Mock clients discovered and used authenticated tools |
| 1C · `1f06fdaf` | Cross-chat guidance, local separation, plugin and tutorials | Two sessions on one account, other user denied, revocation, stale edits and restoration checked |
| 2A · `cf92fffe` | Original episode scripts, named inputs, inherited defaults, quote and saved version | Preview and validation charged zero. A plan survived recipe changes and deletion |
| 2B · `3d7f508f` | Extract settings from a finished video, optional example, refine, copy and combine via the assistant | Mock production completed at its 40-credit quote. Unfinished source rejected |
| 2C · `b0cead36` | Signed-in MP4 upload fallback for phones in five languages | Mock upload, cross-origin headers and non-English filename lookup checked |
| 2C · `40373529` | Preview and sample guidance, required media checks, one-episode alternatives, plugin cases 19–22 | Missing footage, local files and graphics blocked. Agreed alternatives left saved recipes unchanged |

Find the commits with `git log --oneline -- RECIPE_STUDIO_PLAN.md`. Keep future changes separately reviewable. Update the ledger, `apps/docs/content/docs/progress/todo.mdx`, `pending-test.mdx` and the Chinese changelog as appropriate. Move accepted features into the feature documentation after owner review.

## Creator trial to run next

Use a test environment with the updated API, database migration, web app and hosted MCP connection. Use the same Fantasmai account in two independent clients. Verify actual tool availability in each client before claiming support. Record the client, device, result and any credit change below. Keep credentials and personal content out of this file.

1. **Design on a phone.** “Design and save a recipe called City in Three Clues. Start with a mystery, show three clues and reveal the city at the end. Vertical, about 20 seconds. Don't make media.” Expect a name and a short explanation, one stored revision and no charge.
2. **Change clients.** Open a fresh chat elsewhere. “Use my city guessing game for Lisbon. Spanish just this time. Show me the script and cost only.” Expect an original script, timing, quote, recipe name and no production. Ask for a missing city, then try two similarly named recipes. The assistant should ask only when needed.
3. **Refine.** “Shorten the opening for this episode.” Then “From now on, end with a question.” Check only the second request changes the saved version. Try restoring the old version and editing from a stale chat. Copy or combine under a fresh title and verify the originals.
4. **Try a reference.** With consent, choose an MP4 at the signed-in upload link. Confirm the preview is local until upload. Check sign-in return, light and dark themes, keyboard focus, file replacement, failure and retry on iOS and Android. Find the file by name, resolve duplicate names and verify reference originality checks.
5. **Test capability limits.** Request an animated route map without a computer, then a recipe requiring local footage. Expect options before spending. Approve a simpler version for this episode only. Check the stored recipe still requires the original technique.
6. **Only with an approved budget.** Try a paid sample, reuse its asset and compare the remaining quote with actual charges. Produce one episode, close the chat and retrieve it on another device. Review visuals, pacing, captions and audio. Save the method from the finished episode, explicitly choosing whether to link the example. Check the next episode uses fresh facts and wording.
7. **Check privacy with disposable data.** A second account cannot read or edit the recipe. Revoking access stops that connection. Deleting a recipe keeps prior videos. Local files never transfer in the background.

### Trial log

| Live check | Status | Evidence to add |
| --- | --- | --- |
| ChatGPT connection | Pending | Device, sign-in method, test revision and available recipe tools |
| Claude connection | Pending | Device, sign-in method, test revision and available recipe tools |
| Phone to second assistant | Pending | Source and destination, recipe version, preview language and credit change |
| Episode edits and permanent changes | Pending | Version after each edit, restore outcome and stale edit behavior |
| Phone upload and web review | Pending | iOS and Android results, sign-in, file lookup, theme and accessibility |
| Missing media and privacy | Pending | Alternative offered, original recipe preserved, second account denied and revoked session blocked |
| Real generation and billing | Pending owner approval | Quote, actual credits, sample reuse, render quality and creator feedback |

## Where the code lives

- `packages/contracts/src/recipes.ts`, `apps/api/src/db.ts` and `apps/api/src/recipes.ts` define content and enforce account ownership. `video_recipes` holds the current title and revision. `video_recipe_versions` holds snapshots. Duplicate names, common secret patterns and private references are checked. Free text still needs review.
- `apps/api/src/mcp-recipes.ts` registers `list_account_recipes`, `read_account_recipe`, `save_account_recipe`, `recipe_history`, `restore_recipe` and `delete_account_recipe`. For edits send complete content and `edit` with the id and current version as `expectedVersion`. A restore creates a new version. Omit `edit` and use a new title for an independent copy.
- `apps/api/src/productions.ts` and `mcp-productions.ts` connect a recipe to `plan_video`. The assistant writes the original `script` from the creative steps and supplies `brief`, `recipeId`, `recipeVersion` and string-valued `inputs`. The server checks fields and supported settings. The production retains its title, recipe identity, revision, inputs and agreed `recipeAdaptation`. A duration target is approximate.
- With `get_video` and `script` enabled, the assistant can generalize shot order and timing. `save_account_recipe` with `fromVideoId` inherits supported defaults from a finished video. Only set `exampleVideoId` on request. Creative interpretation, choosing a match, merging and confirming intent are assistant responsibilities.
- `get_account` and `list_account_recipes` return `uploadVideo`. The signed-in web page in `apps/web/src/cloud/made/page.tsx` uses the existing video upload API. Use `list_files` after the user confirms. A computer's `save_recipe` writes locally. To move a method, get consent and write portable directions into a new account recipe.
- `packages/contracts/src/agent-guide.ts` and `agent-plugins/fantasmai/skills/fantasmai/examples/recipes.md` contain the assistant workflow and example calls. A written preview is free. Media samples use existing paid generation tools. Approval and sample reuse depend on the assistant following the guide.

## Verification record

- `pnpm --filter @fantasmai/agent-evals test` passed all 13 plugin and scoring checks, including validation of example calls. `pnpm i18n:check` passed with no increase in the existing baseline.
- Local practice checks used temporary PGlite databases, separate MCP connections and mock providers. Simulated renders returned placeholder bytes. The upload check used a mock video inspector. Both new practice seeds were exercised. No real media quality or client behavior was verified.
- The four new assistant scenarios are defined in `apps/agent-evals/src/cases.ts`. To run them with a signed-in coding assistant after the owner agrees to use that plan, see `apps/agent-evals/README.md` and `pnpm agents:eval --only 19,20,21,22`. The optional Claude Code flag is `--agent claude`. A live assistant run is separate from the 13 local checks.
- No build, type check, live assistant evaluation, production deployment or real paid generation was run.

## Deferred roadmap

After the creator trial, reassess Phase 3 mobile management and interactive cards. Phase 4 is a playable recipe gallery. Phase 5 adds reusable graphics. Phase 6 explores isolated custom rendering. Phase 7 covers community sharing. These are future proposals. The owner has prioritized conversational reuse first.
