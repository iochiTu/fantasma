# Example: "Make something nice out of the clips from grandma's birthday, about 40 seconds."

```json add_local_files
{ "paths": ["/Users/me/Videos/birthday"] }
```
```json view_local_media
{ "media": "m_cake", "count": 5 }
```

(The same for each file.) The best seconds: she laughs before she cuts the cake, the dog under the table, three hands on one present, everybody waving at the end.

```json add_local_music
{ "sound": "romance" }
```
```json render_local_video
{ "title": "Grandma's 80th", "aspectRatio": "16:9", "hasAiMedia": false, "music": { "media": "m_music", "volume": 0.5, "duck": true },
  "clips": [
    { "media": "m_cake", "startSec": 3.5, "endSec": 9, "sound": true },
    { "media": "m_dog", "startSec": 1, "endSec": 4 },
    { "media": "m_present", "startSec": 6, "endSec": 11.5 },
    { "media": "m_waving", "startSec": 0.5, "endSec": 6.5, "crossfade": true } ] }
```
```json get_local_job
{ "id": "l_1", "waitSeconds": 50 }
```
```json view_local_media
{ "media": "m_video", "count": 6 }
```

**Hand over:** the path, what you chose ("38 seconds, starts with her laugh, ends with everybody waving"), and one offer ("a title with her name and the date?"). It is a family video, so no hashtags unless they want to post it.
