# Example: "Turn my interview with the beekeeper into clips." (online tools only)

```json list_app_projects
{ "what": "files" }
```

The video is there, `file/bees`, 42 minutes. (If it weren't: "Add the video to your Library here: <the link>. Then tell me.")

```json create_app_project
{ "kind": "clips", "title": "Interview with a beekeeper", "file": "file/bees" }
```
```json read_app_project
{ "id": "clips/bees1", "waitSeconds": 45 }
```

Repeated until the lines are there, then to the end with the `nextFromSec` of each answer:

```json read_app_project
{ "id": "clips/bees1", "fromSec": 1130.4 }
```

All of it is read. Five moments stand by themselves; the user named no number:

```json edit_clips
{ "id": "clips/bees1", "clips": [
  { "startSec": 1284.2, "endSec": 1322.9, "title": "The day 40,000 bees moved out", "why": "Opens with the empty hive, ends on where they went" },
  { "startSec": 311.0, "endSec": 349.6, "title": "Never do this near a hive", "why": "A warning everyone can use, with a story" },
  { "startSec": 2010.7, "endSec": 2052.1, "title": "What honey really costs", "why": "Three numbers, one surprise" },
  { "startSec": 760.3, "endSec": 792.8, "title": "She talks to the queen", "why": "Funny, and she laughs herself" },
  { "startSec": 1688.9, "endSec": 1731.5, "title": "Winter is the hardest part", "why": "Quiet and honest, a good last one" }
], "corrections": [{ "line": 214, "text": "That was the Carniolan queen." }], "look": { "captions": "karaoke" } }
```
```json view_app_project
{ "id": "clips/bees1" }
```

The second title covers her face:

```json edit_clips
{ "id": "clips/bees1", "look": { "title": "low" } }
```
```json run_app_project
{ "id": "clips/bees1" }
```

> I found five clips, the strongest first: the day 40,000 bees moved out (39 s), never do this near a hive (39 s), what honey really costs (41 s), she talks to the queen (33 s), winter is the hardest part (43 s). Making them costs 22 credits. Shall I?

They say yes:

```json run_app_project
{ "id": "clips/bees1", "maxCredits": 22 }
```
```json read_app_project
{ "id": "clips/bees1", "waitSeconds": 45 }
```

Repeated until `making` is 0, then one last look at them.

> All five are in the Library in your web app (keep the tab, it is where the files are). For each: the title, a caption to post and hashtags. … Please check the captions before you post: names are often misheard.
