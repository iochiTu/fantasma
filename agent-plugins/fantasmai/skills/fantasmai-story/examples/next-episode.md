# Example: "Make part two of the taxi story, 45 seconds."

Find it and read how it ended. Don't ask which one if there is only one, or if one is clearly meant.

```json list_stories
{ "query": "fare", "limit": 5 }
```
```json get_story
{ "id": "st_1" }
```
```json create_story
{ "idea": "Nadia reads the letter the judge never sent, and learns who let her father take the blame.", "title": "The Last Fare, episode 2", "previousStoryId": "st_1", "targetSec": 45 }
```

The answer already holds the cast, places, look and picked sheets, so no new sheets are needed. Write scenes only, and name the people as they are called there:

```json save_story_script
{ "storyId": "st_2", "mode": "replace_all", "scenes": [ { "title": "The letter", "shots": [
  { "description": "Nadia holds the wet letter under the red light of the meter, her hand shaking", "camera": "close-up on the letter", "durationSec": 6, "characters": ["Nadia"], "dialogue": "Nadia: You wrote this eleven years ago." },
  { "description": "Hale looks out at the river, both hands on his cane", "camera": "from the side, city lights behind him", "durationSec": 6, "characters": ["Hale"], "dialogue": "Hale: And I was a coward for every one of them." } ] } ] }
```

Then the price and one question (or none, if a budget was named), and `make_story_takes` for keyframes, voices and clips, then `render_story`.

The first line answers the question the last episode ended on. The last line opens the next.
