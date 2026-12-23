# Fantasmai Agent Plugin

Let Codex, Claude Code, Claude Desktop, Cursor, or ChatGPT create vertical short videos (TikTok, Instagram Reels, Shorts) and multi-scene dramas (短剧) on your Fantasmai account.

## Setup

To use your own videos and make videos on your computer for free, open **Account → Agents & API → On this computer** and follow the steps there (`fantasmai-local`). For the hosted server:

In Fantasmai Web, open **Account → Agents & API** to copy your MCP URL (`https://<your-api>/mcp`) or create a personal API key (`fm_…`).

### Codex CLI

Connect using OAuth (no API key needed if your MCP endpoint uses Supabase OAuth):

```bash
codex mcp add fantasmai --url https://YOUR_API_HOST/mcp
```

Or with a personal API key in `~/.codex/config.toml`:

```toml
[mcp_servers.fantasmai]
url = "https://YOUR_API_HOST/mcp"
bearer_token_env_var = "FANTASMAI_API_KEY"
```

To enable the `fantasmai-video` skill in Codex, install this plugin from `agent-plugins/fantasmai/` or copy `skills/fantasmai-video` into `~/.agents/skills/fantasmai-video`.

### Claude Code

```bash
claude mcp add --transport http fantasmai https://YOUR_API_HOST/mcp --header "Authorization: Bearer fm_YOUR_KEY"
```

### claude.ai & ChatGPT

Add a custom MCP connector with your Fantasmai MCP URL and sign in to approve access (no manual API key needed).

## Example Prompts

- *"Use Fantasmai to create a 30s 9:16 vertical short drama for TikTok about an undercover barista with voiceover and bold captions."*
- *"Create a 60s 9:16 Fantasmai story with two recurring characters and render the final video."*
