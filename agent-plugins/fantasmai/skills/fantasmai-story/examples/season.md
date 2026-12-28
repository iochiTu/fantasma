# Example: "A little series about a lost letter, three parts."

Plan all of it first, so that the first episode can hide what the last one shows. The season is only words and costs nothing:

```json plan_video
{ "brief": "A letter arrives forty years late at a village post office.", "kind": "drama", "targetSec": 40, "episode": 1,
  "season": { "title": "Forty Years Late", "episodes": [
    { "title": "The letter", "hook": "This was posted before you were born.", "premise": "Ines, 24, the new postwoman, finds a sealed letter behind the old sorting shelf. The address is her own house.", "cliffhanger": "The name on it is her grandmother's." },
    { "title": "The sender", "hook": "He is still waiting.", "premise": "Ines finds the sender, Tomas, 79, on the same bench he named in the letter.", "cliffhanger": "He asks why her grandmother never came. She did." },
    { "title": "The bench", "hook": "You were both there.", "premise": "Ines finds two diaries, one day apart, and brings the two old people to the bench.", "cliffhanger": "They were a single day apart. Now they aren't." } ] },
  "script": { "title": "The letter",
    "cast": [ { "name": "Ines", "description": "24, short black curls, dark blue postal jacket, silver bicycle clip on her cuff" } ],
    "scenes": [ { "title": "The shelf", "shots": [
      { "description": "Ines pulls a yellowed envelope from the gap behind a wooden sorting shelf, dust in the morning light", "camera": "close-up on her hand", "characters": ["Ines"], "dialogue": "Ines: This was posted before I was born." },
      { "description": "Ines holds the envelope up to a window, the ink faded brown", "camera": "from the side", "characters": ["Ines"], "dialogue": "Ines: That's my address." },
      { "description": "Ines at the kitchen table, looking from the envelope to a framed photo of a young woman", "camera": "slow push in", "characters": ["Ines"], "dialogue": "Ines: Grandma. This is yours." } ] } ] } }
```

Tell the user the three episodes in one line each and the price of this one, and ask once. Then:

```json start_video
{ "id": "pv_7", "maxCredits": 300, "version": "some_clips" }
```
```json get_video
{ "id": "pv_7", "waitSeconds": 50 }
```

The finished episode answers with `nextEpisode`. When the user wants it, write its script from that and from how this one ended. Ines, her look, the voices and the length come along:

```json plan_video
{ "brief": "Ines finds Tomas, who has waited on the same bench.", "previousVideoId": "pv_7",
  "script": { "title": "The sender", "cast": [ { "name": "Tomas", "description": "79, thin, white beard, brown corduroy coat, a walking stick with a brass ring" } ],
    "scenes": [ { "title": "The bench", "shots": [
      { "description": "Tomas alone on a green bench under a bare chestnut tree, looking down the road", "camera": "wide, from behind", "characters": ["Tomas"], "dialogue": "Tomas: You are late with the post." },
      { "description": "Ines holds out the yellowed envelope, her hand shaking a little", "camera": "close-up", "characters": ["Ines"], "dialogue": "Ines: Forty years. I'm sorry." } ] } ] } }
```
