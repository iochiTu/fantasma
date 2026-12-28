# Example: "Make part two of the taxi story, 45 seconds."

Find it and read how it ended. Don't ask which one if there is only one, or if one is clearly meant.

```json list_stories
{ "query": "fare", "limit": 5 }
```
```json get_story
{ "id": "st_1" }
```

The cast, places, look and drawn characters come along. Write scenes only, and name the people as they are called there:

```json plan_video
{ "brief": "Nadia reads the letter the judge never sent, and learns who let her father take the blame.", "kind": "drama", "targetSec": 45, "previousStoryId": "st_1",
  "script": { "title": "The Last Fare, episode 2", "scenes": [ { "title": "The letter", "location": "Taxi", "shots": [
    { "description": "Nadia holds the wet letter under the red light of the meter, her hand shaking", "camera": "close-up on the letter", "characters": ["Nadia"], "dialogue": "Nadia: You wrote this eleven years ago." },
    { "description": "Hale looks out at the river, both hands on his cane", "camera": "from the side, city lights behind him", "characters": ["Hale"], "dialogue": "Hale: And I was a coward for every one of them." } ] } ] } }
```

Then the price and one question (or none, if a budget was named), and:

```json start_video
{ "id": "pv_2", "maxCredits": 400 }
```
```json get_video
{ "id": "pv_2", "waitSeconds": 50 }
```

The first line answers the question the last episode ended on. The last line opens the next.
