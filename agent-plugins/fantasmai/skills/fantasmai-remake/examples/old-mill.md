# Example: "I love how lighthouse-film.mp4 is told. I want a 3-minute film like it about the old mill in our village."

A long reference: chapters first, frames second.

```json add_local_files
{ "paths": ["/Users/me/Videos/lighthouse-film.mp4"] }
```
```json transcribe_media
{ "media": "m_film", "language": "en", "waitSeconds": 50 }
```
```json read_transcript
{ "transcript": "m_srt" }
```
```json view_local_media
{ "media": "m_film", "count": 12 }
```

**Its format:** the light goes out, and nobody knows why (cold open) · "it had burned for ninety years" · three keepers, one chapter each, each with one object (a boot, a logbook, a radio) · every chapter ends with somebody leaving · the light goes on again, and now you know who lit it.

**The new one:** 16:9, three minutes, about 390 spoken words, 24 pictures. An invented mystery would be false in a film about a real place. So ask for one real detail together with the price, or open with something anybody can check, such as the mill wheel that still turns although nobody grinds anything there.

Three minutes with a fixed look and several places is a story, so its tools do the work:

```json create_story
{ "idea": "The old mill of a village, told through the people who kept its wheel turning.", "title": "The Wheel Still Turns", "aspectRatio": "16:9", "targetSec": 180, "stylePreset": "documentary" }
```
```json save_story_script
{ "storyId": "st_9", "mode": "replace_all", "title": "The Wheel Still Turns",
  "locations": [ { "name": "Mill", "description": "half-timbered water mill beside a narrow stream, moss on the wooden wheel, willow trees" } ],
  "scenes": [ { "title": "Cold open", "location": "Mill", "shots": [
    { "description": "The mill wheel turns in the first light, water running over the moss", "camera": "wide, slow push in", "durationSec": 8, "voiceover": "This wheel turns all day. It has ground nothing for a very long time." },
    { "description": "Inside: the millstones stand still under dust, sunlight through a crack", "camera": "slow, from left to right", "durationSec": 7, "voiceover": "So why does somebody still oil it?" } ] } ] }
```
```json make_story_takes
{ "storyId": "st_9", "kind": "keyframe", "estimateOnly": true }
```

Still pictures are enough for a calm film like this, so offer them first and AI clips as the expensive version. Then `make_story_takes` for keyframes and voices, and the film is made on this computer, free:

```json render_local_story
{ "storyId": "st_9" }
```

Tell the user which facts to check before posting. Don't fill gaps with invented dates or people. Hand over the path, a title, a description for the post, 4-6 hashtags and the credits spent.
