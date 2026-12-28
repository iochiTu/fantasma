# Example: "Make a 60-second drama: a taxi driver recognises her passenger as the judge who sent her father to prison."

The script comes from you. Two people, one place, one object that gives it away, one line per shot:

```json plan_video
{ "brief": "A taxi driver recognises her late passenger as the judge who sent her father to prison, and he recognises the photo on her dashboard. 60 seconds.", "kind": "drama", "targetSec": 60,
  "look": { "preset": "cinematic", "palette": "deep blue with red light from the meter", "lighting": "low key, street lights through rain" },
  "script": { "title": "The Last Fare", "logline": "The meter runs, and so does the past.",
    "cast": [
      { "name": "Nadia", "description": "woman, 32, dark curly hair tied back, worn leather jacket, small silver earrings", "voice": "calm-woman" },
      { "name": "Hale", "description": "man, 68, white hair, long grey coat, round glasses, a cane with a brass handle", "voice": "patient-man" } ],
    "locations": [ { "name": "Taxi", "description": "inside of an old taxi at night, rain on the windows, a faded photo on the dashboard, red light from the meter" } ],
    "scenes": [ { "title": "The meter runs", "location": "Taxi", "shots": [
      { "description": "Nadia looks into the mirror; behind her an old man shakes rain from his coat", "camera": "close-up on the mirror", "characters": ["Nadia", "Hale"], "dialogue": "Nadia: You don't remember me. I remember you.", "animate": true },
      { "description": "Hale looks up slowly, the red meter reflected in his glasses", "camera": "close-up", "characters": ["Hale"], "dialogue": "Hale: Should I?" },
      { "description": "The car stops in the middle of an empty bridge, wipers still going", "camera": "wide, from outside", "characters": ["Nadia"], "dialogue": "Nadia: Eleven years. You read it in four minutes.", "animate": true },
      { "description": "The photo on the dashboard: a man with a little girl on his shoulders", "camera": "slow push in on the photo", "characters": ["Hale"], "voiceover": "He had never forgotten that face either." } ] } ] } }
```

(Four of eleven shots shown.) The answer has the price and other versions. Now the only question:

> **The Last Fare**, 11 shots, 58 seconds. She stops the taxi on a bridge; he sees the photo; then he takes an old letter out of his coat, one he never sent. It ends on: "Your father didn't do it. I knew."
> With AI clips for the five shots where movement matters: 480 credits. All eleven moving: 870. As still pictures that slowly move: 110. Which one?

"The first one." Then straight through:

```json start_video
{ "id": "pv_1", "maxCredits": 480 }
```
```json get_video
{ "id": "pv_1", "waitSeconds": 50 }
```

Again until it is `done`; about ten minutes with clips. Look at it:

```json view_files
{ "ids": ["a_video"], "frames": 6 }
```

The photo in shot 4 looks new. One change, made again for a few credits:

```json change_video
{ "id": "pv_1", "shots": [ { "shot": 4, "note": "the photo is old and faded, with a crease across it" } ] }
```
```json start_video
{ "id": "pv_1", "maxCredits": 60 }
```

Then hand it over complete: link, "The Last Fare, episode 1", a caption that asks "Would you have driven on?", 4-6 hashtags, credits spent and left, and what the next episode could answer.

If the user had chosen all eleven clips, above 500 credits, it would have stopped once with the pictures: `status` is `waiting`, `waitingFor` is `pictures`. Look at them with `view_files`, show them, and call `start_video` again after their yes.
