# Fantasmai docs

The tutorial site for Fantasmai: the infinite canvas and connecting AI agents over MCP, in every language the apps
speak (`en`, `es`, `ja`, `pt-BR`, `zh-CN`). Built with Next.js and Fumadocs, deployed as a standalone server.

## Run it

From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm dev:docs
```

Or use the "docs" entry in `.claude/launch.json` (port 3300). Production build and start:

```bash
pnpm --dir apps/docs build
pnpm --dir apps/docs start
```

With Docker, from `apps/docs`: `docker compose up --build` (builds from this repository, serves on port 3001).

Set `NEXT_PUBLIC_FANTASMAI_APP_URL` at build time to show an "Open app" link in the header.

## Content

- `content/tutorial/<lang>/`: the pages, one folder per language with the same file names in each. English (`en`) is
  the source; `meta.json` files order the sidebar and only their `title` is translated.
- Name buttons and menus with `<UI k="…" />` instead of typing them: at build time it becomes the label the app shows,
  in the page's language, read from `packages/i18n/locales`. Keys are in the `workbench` namespace unless they name
  another (`<UI k="errors:RATE_LIMITED" />`, `<UI k="common:actions.delete" />`); placeholders are attributes
  (`<UI k="nodeReferences.labels.image" number="1" />`); `plain` drops the bold. A key that no longer exists fails the
  build (`remark-ui-labels.mjs`).
- Link with `/docs/…`: the page's language is added in front. A heading that other pages link to keeps the English id
  in every translation: `## Grupos como entradas [#groups-as-inputs]`.
- `pnpm --dir apps/docs test` (also part of `pnpm test`) checks that every language has the same pages, navigation,
  `<UI>` keys and code blocks as English, that every label exists, and that every link goes to a page and heading that
  exist.
- `content/docs/` is not published. It holds the project's working notes that `AGENTS.md` refers to (`progress/todo.mdx`,
  `progress/pending-test.mdx`, `overview/features.mdx`, `development/*`).

## Routes

- `/` redirects to the reader's language (`src/proxy.ts`); `/<lang>` is the home page and `/<lang>/docs/…` the pages.
- `src/app/api/search/`: one static search index per language, with a tokenizer that splits Chinese and Japanese text
  (`src/lib/search-tokenizer.ts`).
- `/llms.txt` (index of every language), `/llms-full.txt` (all English pages) and
  `/llms.mdx/<lang>/docs/…/content.md` (one page as Markdown) for AI tools.
- `src/lib/i18n.ts` and `src/lib/translations.ts`: the languages and the site's own text (home page, search, menus).
