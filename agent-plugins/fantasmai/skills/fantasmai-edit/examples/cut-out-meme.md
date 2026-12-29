# Example: "Make a cat meme from the clips in my folder: POV, my alarm goes off on a Monday."

One room, several cut-out cats with names, words in quotes, a sound for every reaction. A page draws the picture, the sounds come after. On the user's computer, free.

**The joke first**, as moments:

| Second | What happens | Sound |
| --- | --- | --- |
| 0 | Title. *My bed: a cat asleep. *Me: another one asleep beside it | calm music |
| 2.5 | *Alarm: jumps in at the right, screaming | its own scream |
| 5 | *Me: the staring cat takes the place of the sleeping one, "Five more minutes" | sting |
| 9 | *Boss: slowly rises at the bottom | boom |

```json add_local_files
{ "paths": ["/Users/me/Memes"] }
```
```json view_local_media
{ "media": "m_scream", "count": 6 }
```

Do this for every clip: is the green even, does the cat stay in the picture, which second is the funny one? If the user didn't say where the clips are from, ask once: they may only post what they have the right to use.

**The page** is in `get_guide`, topic `code`, under "Cut-out memes". Copy the clips and the picture of the room into one folder, save the page there as `index.html`, and change only the list:

```js
const SCENE = [
  { file: "bedroom.jpg", x: 540, y: 960, w: 1080 },
  { file: "asleep.mp4", key: true, x: 260, y: 950, w: 440, label: "*My bed:" },
  { file: "asleep2.mp4", key: true, until: 5, x: 620, y: 1000, w: 400, label: "*Me:" },
  { file: "stare.mp4", key: true, at: 5, x: 620, y: 1000, w: 400, label: "*Me:" },
  { text: "“Five more minutes”", at: 5.5, until: 8.5, x: 540, y: 700 },
  { file: "scream.mp4", key: true, at: 2.5, x: 840, y: 700, w: 340, from: 1.2, to: 2.6, label: "*Alarm:" },
  { file: "boss.mp4", key: true, at: 9, x: 540, y: 1310, w: 440, label: "*Boss:" },
  { title: "POV: Monday, 6:30", y: 330 },
];
```

```json preview_code_clip
{ "file": "/Users/me/Memes/monday/index.html", "times": [0, 2.6, 5.6, 9.2], "size": 1000 }
```

Look closely: a green edge, a label on the wrong cat, a cat cut off at its clip's border? Fix the list, then:

```json render_code_clip
{ "file": "/Users/me/Memes/monday/index.html", "durationSec": 12, "name": "Monday" }
```

The clip is silent. Take the scream out of its file with `ffmpeg -ss 1.2 -t 1.4 -i scream.mp4 -vn scream.m4a` (without FFmpeg, ask for the sound as a file), then:

```json add_local_files
{ "paths": ["/Users/me/Memes/monday/scream.m4a"] }
```
```json add_local_music
{ "sound": "sting" }
```
```json render_local_video
{ "title": "Monday 6:30", "hasAiMedia": false, "clips": [ { "media": "m_monday" } ],
  "music": { "media": "m_minimal", "volume": 0.2 },
  "soundEffects": [ { "media": "m_screamsound", "atSec": 2.5 }, { "media": "m_sting", "atSec": 5 }, { "media": "m_boom", "atSec": 9 } ] }
```

No captions: the words are already in the picture. `hasAiMedia` is true, and `aiGenerated` on the clip, as soon as one cat or the room is made by AI.
