# Everyday requests for an assistant

Gives everyday requests ("Turn podcast.mp4 into three TikTok clips") to a real assistant that has Fantasmai's tools, and
scores what is there afterwards. Run it before and after changing a tool, the guide or a skill. Numbers 13 and 14 are 4 and 11 again,
with only the online tools and the web app open beside them, as with claude.ai. Numbers 15 to 17 try the user's own look, several
openings, a series and the check. 18 chooses clips from a phone with the web app closed. Cases 19–22 cover saving a new recipe,
using a recipe from another session, a permanent change and a phone without a graphics renderer. The check reads the stored version and production state.

```bash
pnpm agents:eval                          # Codex, with the skills, about 10 minutes
pnpm agents:eval --agent claude           # Claude Code (sign in first: claude auth login)
pnpm agents:eval --only 1,5 --no-skills   # some of them, without the skills
```

It costs no credits: the online tools are our real API with practice models on this computer. It does use the plan of the
assistant you run it with. The assistant works in an empty folder and doesn't see your files, settings or other tools.

- `src/cases.ts`: the sentences, what a finished answer is, and the most it may spend.
- `src/score.ts`: a request passes when the result is there and plays, it asked at most one question and stayed in its budget.
  `src/quality.ts` counts, apart from that, what makes a result good: words of its own, a caption to post with, no false claims.
- `src/practice.ts`: the practice server. Its pictures and clips are plain, so assistants are told not to redo them for their looks.
- `results/<date>-<assistant>/`: `summary.md`, and for each request what was said, called and made. Not in Git.
- `npx tsx src/rescore.ts results/<folder>` scores a saved run again after the checks changed.

Speech isn't recognised unless you add `--speech`, which downloads the 80 MB model once. The sample videos have subtitle files
beside them, so nothing depends on it.

`pnpm agents:skills` writes the list of tools into the skills, and `tests/skills.test.ts` checks the skills against the real tools.
The skills and the guide may not use the subjects of the twelve sentences: the assistant would only have to copy the example.
