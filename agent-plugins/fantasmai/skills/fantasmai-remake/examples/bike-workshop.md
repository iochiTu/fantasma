# Example: "locksmith.mp4 got two million views for somebody. Make one like it about my bike workshop, no moving AI clips."

On the user's computer. The video is someone else's: only its structure is taken.

```json add_local_files
{ "paths": ["/Users/me/Videos/locksmith.mp4", "/Users/me/Videos/locksmith.srt"] }
```
```json view_local_media
{ "media": "m_ref", "count": 12 }
```
```json view_local_media
{ "media": "m_ref", "startSec": 0, "endSec": 3, "count": 4 }
```
```json read_transcript
{ "transcript": "m_srt" }
```

**What you found:** he holds up a broken lock and says what it cost somebody. Three locks, each worse than the one before, each with the mistake behind it, 5 seconds each. Then his own front door, which has the cheapest lock of all, and why. 25 seconds, seven shots, one object per shot, no music until the last one.

**The one question** (no budget was named):

> It works because each lock is a small story with a mistake in it, they get worse, and then he turns it on himself. Yours: three bikes with the mistake that ruined each, and then your own old bike. Seven still pictures that move, a voice, captions, music: about 65 credits. Shall I? If you have photos of real bikes from the workshop, I'll use those instead, and it gets cheaper.

**The new script** has its own words and its own objects:

| Beat | Line |
| --- | --- |
| hook | This chain cost its owner a tooth. |
| first | Never oiled. Not once in six years. |
| worse | This frame spent one winter on a balcony. |
| worst | And this one was repaired with a spoon. |
| turn | You want to see mine? |
| turn | Squeaks. Every morning. I know exactly why. |
| end | I just never have time for my own bike. |

```json plan_video
{ "brief": "Three bikes with the mistake that ruined each, then the mechanic's own. For my bike workshop. No moving AI clips.", "kind": "short", "targetSec": 25, "version": "pictures", "music": "storytime",
  "script": { "title": "My own bike squeaks", "scenes": [ { "shots": [
    { "description": "Rusty broken bicycle chain held up by two oily hands in a small workshop, warm lamp light, dark background, documentary photography", "voiceover": "This chain cost its owner a tooth." },
    { "description": "The same chain on a workbench beside an unopened bottle of oil, warm lamp light, documentary photography", "voiceover": "Never oiled. Not once in six years." },
    { "description": "A bicycle frame eaten by rust, leaning on a balcony railing in winter light", "voiceover": "This frame spent one winter on a balcony." } ] } ] } }
```

(Three of seven shots shown.) After the yes:

```json start_video
{ "id": "pv_1", "maxCredits": 65 }
```
```json get_video
{ "id": "pv_1", "waitSeconds": 50 }
```
```json view_local_media
{ "media": "m_video", "count": 8 }
```

If they do have photos of real bikes: `add_local_files`, and the photo's id as `pictureAssetId` of its shot.

Hand it over complete: the file's path, a title, a caption, 4-6 hashtags, the credits spent, and one line on what you took from the original (the order and the pace) and what you didn't.
