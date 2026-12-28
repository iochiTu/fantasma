# Example: "I love how lighthouse-film.mp4 is told. I want a 3-minute film like it about the old mill in our village."

A long reference, 24 minutes: chapters first, pictures second.

```json add_local_files
{ "paths": ["/Users/me/Videos/lighthouse-film.mp4"] }
```
```json study_video
{ "media": "m_film", "whose": "someone_else", "waitSeconds": 50 }
```

(Again with the same input until it shows the film.) Then all of its words, about ten minutes at a time:

```json read_transcript
{ "transcript": "m_srt", "fromSec": 0, "toSec": 600 }
```

And a closer look at the opening and at the place where it turns:

```json study_video
{ "media": "m_film", "fromSec": 1190, "toSec": 1300 }
```
```json save_format
{ "studyId": "st_5d02", "name": "One riddle, told through the people who kept it",
  "hook": { "type": "question", "shows": "something that has always worked stops, and nobody knows why", "untilSec": 40 },
  "parts": [
    { "role": "cold open: the riddle", "untilSec": 40 },
    { "role": "how it began", "untilSec": 390, "opens": "one year and one event", "handsOver": "the first person leaves" },
    { "role": "the second person, told through one object", "untilSec": 800, "handsOver": "somebody leaves again" },
    { "role": "the third, who breaks the pattern", "untilSec": 1210, "opens": "with an object that doesn't fit" },
    { "role": "the riddle is solved, with the first picture again", "untilSec": 1440 } ],
  "captions": { "look": "minimal" }, "sound": { "voice": "one calm narrator", "music": "storytime" }, "look": "long still pictures, low light, objects in close-up" }
```

**The new one:** three minutes instead of 24 (`list_formats` with `forSec: 180` gives the outline at that length): the riddle, how it began, one keeper instead of two, the answer. An invented mystery would be false in a film about a real place. So ask for one real detail together with the price, or open with something anybody can check, such as the mill wheel that still turns although nobody grinds anything there.

```json plan_video
{ "brief": "The old mill of a village, told through the people who kept its wheel turning. Three minutes, built around one riddle.", "kind": "documentary", "formatId": "vf_41", "targetSec": 180, "version": "pictures",
  "script": { "title": "The Wheel Still Turns",
    "locations": [ { "name": "Mill", "description": "half-timbered water mill beside a narrow stream, moss on the wooden wheel, willow trees" } ],
    "scenes": [ { "title": "Cold open", "location": "Mill", "shots": [
      { "description": "The mill wheel turns in the first light, water running over the moss", "camera": "wide, slow push in", "voiceover": "This wheel turns all day. It has ground nothing for a very long time." },
      { "description": "Inside: the millstones stand still under dust, sunlight through a crack", "camera": "slow, from left to right", "voiceover": "So why does somebody still oil it?" } ] } ] } }
```

Still pictures are enough for a calm film like this, so offer them first and AI clips as the expensive version. After the yes, `start_video` with that price and `get_video` until it is done; the film is joined on this computer, free.

```json start_video
{ "id": "pv_9", "maxCredits": 230 }
```

Tell the user which facts to check before posting. Don't fill gaps with invented dates or people. Hand over the path, a title, a description for the post, 4-6 hashtags and the credits spent.
