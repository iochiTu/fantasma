# Fantasmai

Tell your assistant what you want in one sentence, and it makes the video with Fantasmai: shorts, dramas and series, ads, clips
from long videos, edits of your own footage, and new videos from the idea of another one.

## Install

In Fantasmai's web app open the account menu, then **Agents & API**, and choose your assistant. The page has everything ready
to copy or download:

- **Claude** (web, Claude Desktop, phone): add Fantasmai's address as a custom connector, then upload this plugin as a zip for the skills.
- **Claude Desktop, for the files on your computer** (optional): download `Fantasmai.mcpb` and open it. Claude Desktop warns that an
  extension from a file gets access to everything on your computer.
- **Claude Code**: `claude plugin install fantasmai --marketplace https://YOUR_SITE/claude-plugins.json`
- **Codex**: `codex mcp add fantasmai --url https://YOUR_API_HOST/mcp`
- **Gemini** (web, phone): add Fantasmai's address as a custom app under Settings, Connected Apps. The skills are a file of their own there.
- **Antigravity**: `agy plugin install <this folder>`. **Gemini CLI**: `gemini extensions install <this folder>`
- **Grok**: add the address at grok.com/connectors. **Grok Build**: `grok mcp add --transport http fantasmai https://YOUR_API_HOST/mcp`
- **Muse**: ask it to build a custom connector for the address.

Then ask: *What can you do with Fantasmai?* It costs nothing.

## What is inside

- **Eight skills**: where to start (`fantasmai`), shorts, stories, remakes, clips, edits, ads and mood boards, each with complete
  examples.
- **`fantasmai`**, the online tools. They make new pictures, clips and voices with the credits of your Fantasmai account. You sign
  in once, and can set a limit.
- **`fantasmai-local`**, the tools for your computer. They cut, caption and join your own videos, free. Needs Node.js 22 or newer,
  and Google Chrome or Microsoft Edge.

## Your data

The local tools upload nothing by themselves. Your assistant sees the still pictures and the text it asks for. What you make
online is kept in your Fantasmai account until you delete it.
