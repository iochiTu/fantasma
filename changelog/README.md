# Fantasmai release notes

The app's "What's new" dialog reads `<locale>.md` for the interface language (`en` is the source;
`es`, `ja`, `pt-BR` and `zh-CN` must list the same releases and items). Builds bake these files in, and the
app also fetches the latest copy from `main` on GitHub together with `/VERSION`.

Format (same as upstream's `CHANGELOG.md`, which stays as upstream's history):

```
## Unreleased
## v1.1.0 - 2026-12-20
+ [Added] …
+ [Changed] …
+ [Fixed] …
+ [Docs] …
```

Keep the type in brackets in English in every file; the app shows it in the reader's language.
