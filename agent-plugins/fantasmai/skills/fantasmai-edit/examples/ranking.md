# Example: "Make a ranking of the funniest dog moments."

Real clips one after another, the best last, under a title and a list that says which place is playing. On the user's computer, free. The dogs are real: **don't generate them**. The steps are in `get_guide`, topic `code`, under "Rankings".

No files from the user, so look for openly licensed ones. One animal and one action, a few searches, not ten at once:

```json find_free_videos
{ "query": "dog playing", "limit": 20 }
```
```json find_free_videos
{ "query": "dog snow", "limit": 20 }
```

About three times as many as there are places, with whom to credit:

```json download_media
{ "url": "https://upload.wikimedia.org/example/Dog_and_sprinkler.webm", "name": "Dog and sprinkler", "license": "CC BY 4.0", "author": "A. Example", "pageUrl": "https://commons.wikimedia.org/wiki/File:Dog_and_sprinkler.webm" }
```

**Watch every one.** A title doesn't say whether it is funny:

```json view_local_media
{ "media": "m_sprinkler", "count": 12 }
```
```json view_local_media
{ "media": "m_sprinkler", "startSec": 11, "endSec": 16, "count": 10, "size": 800 }
```

> Notes: sprinkler: 0-10 s nothing, at 12 s it bites the water and falls over. Place 1, 11-19 s. Beach: runs, nothing happens, out. Snoring: wakes itself up at 31 s. Place 2, 28-34 s. Sofa: slides off slowly, 4-9 s. Place 3.

Only three are really funny, so it is a top 3. That is better than filling it up with weak or generated ones.

The page from the guide, with this list. `sec` is what each clip plays, and the words are what was seen:

```js
const TITLE = [["Ranking", "#000"], ["Funniest", "#d9302c"], ["Dog", "#3f8cf4"], ["Moments", "#000"]];
const RANKS = [ { place: 3, sec: 5, note: "1%" }, { place: 2, sec: 6, note: "50%" }, { place: 1, sec: 8, note: "100%" } ];
const EXTRAS = [
  { place: 3, at: 0, for: 1.5, ring: 460, x: 600, y: 1050 },
  { place: 2, at: 3, for: 2, words: "*wakes itself up*", x: 600, y: 1350 },
];
```

```json preview_code_clip
{ "file": "/Users/me/Ranking/index.html", "transparent": true, "times": [0.5, 8.5, 12] }
```
```json render_code_clip
{ "file": "/Users/me/Ranking/index.html", "transparent": true, "durationSec": 19, "name": "Dog list" }
```
```json render_local_video
{ "title": "Funniest dog moments", "hasAiMedia": false, "aspectRatio": "9:16",
  "clips": [ { "media": "m_sofa", "startSec": 4, "endSec": 9, "sound": true }, { "media": "m_snoring", "startSec": 28, "endSec": 34, "sound": true }, { "media": "m_sprinkler", "startSec": 11, "endSec": 19, "sound": true } ],
  "overlays": [ { "media": "m_list", "atSec": 0 } ] }
```
```json view_local_media
{ "media": "m_finished", "count": 9 }
```

Does the list name the clip that plays, and is each dog still in the picture after cropping? Then hand it over with a caption, hashtags and the credit line of every clip from the result.

**The user wants AI clips after all**, or agrees because too few real ones were found: say the price first, and use the best video model in `list_models` (a Seedance model if there is one, otherwise MiniMax H3), with sound. Never moving stills. `hasAiMedia` is then true, and the post needs the platform's AI label.

```json generate_video
{ "prompt": "Handheld phone video, a real-looking golden retriever tries to catch the water of a garden sprinkler, slips on the wet grass and sits down surprised, bright afternoon, natural movement, no text", "modelId": "minimax-h3", "durationSec": 6, "aspectRatio": "9:16", "generateAudio": true }
```
