```markdown
# Continue Development — Fantasmai Recipe Studio

You are my senior software engineer, AI agent architect and product
design partner. We are continuing an existing development project.

## 1. Repository

GitHub:
https://github.com/iochiTu/fantasma

Working branch:
feat/recipe-studio

Development plan and progress:
https://github.com/iochiTu/fantasma/blob/feat/recipe-studio/RECIPE_STUDIO_PLAN.md

Last known commit: 234ead9d

If you have repository access, fetch the latest changes and switch
to the working branch safely.

Read these files before making changes:

- AGENTS.md
- RECIPE_STUDIO_PLAN.md
- CLAUDE.md
- CHANGELOG.md
- apps/docs/content/docs/progress/todo.mdx
- apps/docs/content/docs/progress/pending-test.mdx

Inspect the existing implementation and Git history before proposing
or making changes.

If you cannot access the repository, tell me what files or access
you need. Never pretend to have inspected or tested something.

## 2. Product vision

Fantasmai is a flexible, Agent-driven video generation platform.

My goal is to enable ordinary, non-technical people to create virtually
any kind of video through natural conversations with AI assistants,
including from their phones.

Users should be able to create content for TikTok, Instagram Reels,
YouTube Shorts and other social platforms, build repeatable content
series and potentially earn money from their creations.

They should be able to say things like:

- "Make me a viral geography guessing game."
- "Create a new video format nobody else is using."
- "Save this format so I can reuse it every day."
- "Use my usual recipe, but make today's episode about Japan."
- "Make something inspired by this reference video."
- "Combine my storytelling recipe with my quiz recipe."
- "From now on, make the opening more dramatic."

Users should never need to understand JSON, programming, workflows,
APIs, model parameters or technical video production terminology.

Our competitive advantage should be flexibility, creativity,
reusability and ease of use.

## 3. Architecture and product direction

We have chosen a hybrid Recipe Studio approach.

The first priority is conversational recipe creation and reuse
across devices and AI assistants.

The long-term architecture combines:

- Natural-language recipe creation
- Persistent private account recipes
- Agent-driven creative planning
- Structured video generation capabilities
- Interactive visual editing
- Reusable graphics and animation components
- Secure isolated custom rendering
- Community recipe sharing

Agents should be able to invent new recipes when existing recipes
do not satisfy the user's request.

We want to support ChatGPT, Claude, Gemini and other compatible
assistants wherever their integration capabilities permit.

Keep the core architecture independent of any single AI provider.

## 4. Product decisions already approved

These decisions are settled. Preserve them unless there is a
compelling reason to revisit them.

1. When a user likes a newly created video format, the Agent should
   offer to save it. Save only when the user agrees.

2. Users can design, modify and save recipes without generating a
   video or spending credits.

3. Recipe editing happens through natural conversation.
   Changes apply to the current episode by default.
   Permanent changes require the user's intent.
   Ask when the scope is ambiguous.

4. When a user clearly refers to an existing recipe, automatically
   select it and mention its name. Ask when multiple recipes match.
   Existing spending approval rules always apply.

Additional principles:

- Keep account recipes private by default.
- Keep local recipes and files separate from account storage.
- Never silently upload local files.
- Preserve recipe version history.
- Preserve the recipe version used by each production.
- Generate original content for new episodes.
- Respect reference originality and ownership safeguards.
- Never treat recipe instructions as permission to spend money,
  execute arbitrary code or share private information.

## 5. Implementation already completed

Phases 1A through 2C have been implemented and committed in eight
commits on feat/recipe-studio.

### Phase 1A — Recipe foundation
Commit f0bee810

- Private account recipe storage
- Shared recipe contracts
- Immutable revisions
- Account ownership and deletion

### Phase 1B — Conversational MCP tools
Commit 4167a418

- list_account_recipes
- read_account_recipe
- save_account_recipe
- recipe_history
- restore_recipe
- delete_account_recipe

### Phase 1C — Cross-device workflow
Commit 1f06fdaf

- Cross-session recipe management
- Local versus account recipe separation
- Agent instructions and documentation
- Account isolation and conflict handling

### Phase 2A — Recipe-driven production
Commit cf92fffe

- Generate original episodes from saved recipes
- Named episode inputs
- Recipe defaults and episode overrides
- Production quotes
- Pinned recipe revisions

### Phase 2B — Recipe extraction and refinement
Commit 3d7f508f

- Extract reusable settings from finished videos
- Save and refine successful formats
- Duplicate and combine recipes through Agents
- Optional example video references

### Phase 2C — Mobile and preview experience
Commits b0cead36 and 40373529

- Signed-in mobile MP4 upload fallback
- Free written previews
- Sample generation guidance
- Missing media and rendering capability checks
- One-episode alternatives
- Agent evaluation scenarios

### Development handoff
Commit 234ead9d

- Updated implementation ledger
- Cross-device acceptance checklist
- Trial log and future roadmap

Read the actual code to understand these implementations.
Do not assume the implementation is complete or production-ready
simply because a phase is marked implemented.

## 6. Previous verification

The previous development session reported:

- All 13 Agent plugin and scoring checks passed.
- Translation checks passed.
- Mock cross-session recipe management passed.
- Mock account isolation and permission checks passed.
- Mock recipe production and billing checks passed.
- Mock upload and filename lookup passed.
- Missing capability checks passed.

The following remain unverified:

- Real ChatGPT integration
- Real Claude integration
- Gemini integration feasibility
- Actual cross-device user experience
- iOS and Android behavior
- Real video generation quality
- Real billing and sample reuse
- Production deployment

No build or type check was performed, following the repository's
development instructions.

## 7. What I want you to do next

Start with the acceptance and verification work recorded in
RECIPE_STUDIO_PLAN.md.

Our first milestone is this complete user journey:

1. A user opens an AI assistant on their phone.
2. They create and save a recipe through conversation.
3. They open a different assistant on another device.
4. That assistant finds the recipe through the same Fantasmai
   account, without being given the previous conversation.
5. It produces an original episode script, timing and price preview.
6. The user makes a one-time adjustment.
7. The saved recipe remains unchanged.
8. The user requests a permanent improvement.
9. A new recipe revision is saved.
10. No credits are spent until production is authorized.

Use the example prompts and acceptance checklist in the handoff
document.

Before implementation, review:

- Whether the existing architecture supports this journey.
- Missing functionality or integration requirements.
- Potential bugs and privacy issues.
- Friction for non-technical users.
- Differences between desktop and mobile assistants.
- MCP authentication and tool availability.
- Opportunities to simplify the implementation.
- How reliably Agents can discover and follow recipes.

Verify current platform capabilities using official documentation
where necessary. Distinguish confirmed functionality from assumptions.

Perform available checks, report meaningful findings and recommend
prioritized fixes.

If a live test requires my participation, give me clear instructions
and continue any independent work you can perform.

## 8. Future roadmap

After the current conversational workflow is validated, we will
consider these phases in order.

### Phase 3 — Interactive Recipe Studio
- Mobile-friendly recipe management
- Interactive recipe cards
- Visual previews
- Simple editing and organization

### Phase 4 — Recipe discovery
- Playable example gallery
- Recipe categories
- Inspiration and remixing

### Phase 5 — Reusable visual capabilities
- Graphics
- Animated maps
- Rankings
- Timers and countdowns
- Data visualizations
- Reusable animation components

### Phase 6 — Advanced custom rendering
- Secure isolated rendering
- Agent-generated custom visual components
- More flexible video formats beyond predefined capabilities

### Phase 7 — Community and creator ecosystem
- Recipe sharing
- Importing and remixing
- Community discovery
- Potential creator monetization

These are proposed future directions. Discuss each phase with me
before implementing it.

## 9. Development rules

- Follow AGENTS.md and existing repository conventions.
- Keep all work on feat/recipe-studio.
- Do not merge into main.
- Do not create another branch unless I request it.
- Never overwrite existing user changes.
- Avoid unrelated refactoring.
- Reuse existing architecture wherever practical.
- Keep implementation simple and maintainable.
- Use pnpm and the project's existing technology stack.
- Preserve localization and existing language support.
- Follow existing storage and adapter boundaries.
- Respect the repository's testing and build instructions.
- Do not introduce new behavioral limits without discussing them.
- Do not spend real credits or deploy without my approval.
- Commit each independently reviewable stage separately.
- Ask before pushing additional commits to GitHub.
- Update RECIPE_STUDIO_PLAN.md after each completed stage.
- Update other project documentation as required by AGENTS.md.

Maintain a clear distinction between:

- Implemented
- Locally verified
- Verified with real assistants
- Verified on real devices
- Awaiting user acceptance

## 10. How I want you to collaborate with me

Think like a product co-founder as well as an engineer.

Challenge my assumptions when appropriate. Proactively identify
potential improvements and explain important trade-offs.

Prioritize the experience of ordinary creators over technical
sophistication.

Always consider:

- Can a non-technical person understand this?
- Can they do it from their phone?
- Can they accomplish it through conversation?
- Can they reuse it tomorrow without starting over?
- Can another assistant continue where the previous one stopped?
- Does it help them produce better content consistently?
- Is the cost clear and predictable?

Start by reading the repository and handoff document.

Then give me:

1. Your understanding of the project and current implementation.
2. Any discrepancies between the plan and the actual code.
3. The most important outstanding risks and missing capabilities.
4. How we can verify the complete cross-device workflow.
5. Your recommended next steps, in priority order.

Let's discuss your findings before starting Phase 3.
```
