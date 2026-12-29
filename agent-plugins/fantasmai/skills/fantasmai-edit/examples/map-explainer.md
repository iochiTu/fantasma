# Example: "Explain how line 14 of the Paris metro reached the airport, 40 seconds, with a voice."

Maps with real lines, and drawn scenes in between. On the user's computer; only the voice costs credits. **Never generate a map**: image and video models get lines and names wrong. The steps and the page are in `get_guide`, topic `code`, under "Map explainers".

**The facts first**, looked up, each with its source. The map only knows today's line:

> 15 Oct 1998: opens, Madeleine to Bibliothèque François Mitterrand. 2003: north to Saint-Lazare. 2007: south to Olympiades. Dec 2020: north to Mairie de Saint-Ouen. June 2024: Saint-Denis Pleyel to the airport at Orly.

The script, one line per scene, and what each shows:

> 1. Drawing: a platform with glass doors, a train without a driver comes in. "This metro has no driver." 2. Map: the first stretch grows, 1998. 3. Map: it grows at both ends, 2003 to 2020. 4. Drawing: a suitcase on an escalator. 5. Map: the camera pulls back, the line runs to Orly, 2024.

The voice next, one line per scene, after the user agreed to the price. Then the times of its words:

```json generate_speech
{ "text": "It opened in 1998, with just seven stations in the middle of the city.", "voice": "calm-woman", "language": "en" }
```
```json transcribe_media
{ "media": "a_line2", "language": "en", "quality": "accurate" }
```
```json read_transcript
{ "transcript": "m_words2", "words": true }
```

Scene 2 is the page from the guide in a folder of its own, with only this changed. "1998" is said at 1.1 s, so the date comes at 0.95:

```js
const LINES = { 14: { osm: '["route"="subway"]["ref"="14"]', color: "#6a2c91" } };
const AREAS = {};
const SCENE = [
  { at: 0, look: [48.855, 2.35], across: 13 },
  { at: 0.95, date: "1998", note: "Line 14 opens" },
  { at: 1.2, for: 2, line: 14, from: "Madeleine", to: "Bibliothèque François Mitterrand" },
  { at: 1.2, stop: "Madeleine", side: "left" },
  { at: 3.2, stop: "Bibliothèque François Mitterrand", label: "Bibliothèque" },
  { at: 3.4, for: 2, train: 14, from: "Madeleine", to: "Bibliothèque François Mitterrand" },
];
```

```json preview_code_clip
{ "file": "/Users/me/Line14/scene2/index.html", "aspectRatio": "16:9", "times": [0, 1, 2.2, 3.3, 5.4] }
```

If a station isn't found, `pageErrors` lists the names there are. Is it the right line, whole, and is the lowest quarter free for captions? Then:

```json render_code_clip
{ "file": "/Users/me/Line14/scene2/index.html", "aspectRatio": "16:9", "durationSec": 5.6, "name": "Line 14, scene 2" }
```

Scenes 1 and 4 are pages of your own. They load one file with the film's colors (the line is the same purple as on the map) and its ways to draw a train and a person, so that all scenes look like one film. In each of them something moves all the time.

```json add_local_music
{ "sound": "storytime" }
```
```json render_local_video
{ "title": "How line 14 reached the airport", "hasAiMedia": true, "aspectRatio": "16:9", "captionLook": "minimal",
  "clips": [ { "media": "m_scene1", "voice": "a_line1", "caption": "This metro has no driver." }, { "media": "m_scene2", "voice": "a_line2", "caption": "It opened in 1998, with just seven stations in the middle of the city." } ],
  "music": { "media": "m_music", "volume": 0.2 } }
```
```json view_local_media
{ "media": "m_finished", "count": 12 }
```

`hasAiMedia` is true because of the AI voice. Does every date and line say what the sources say? Hand it over with the sources and the map's credit for the post: "OpenFreeMap © OpenMapTiles Data from OpenStreetMap".

**A line that is gone**, a former border, a sea route, or a map of a whole country: `points` instead of `osm`, and "simplified" in the note.

```js
const LINES = { old: { points: [[48.876, 2.359], [48.853, 2.369], [48.844, 2.374]], color: "#888888" } };
```

**A ship** sails along a line like a train does, or lies where you put it:

```js
const LINES = { canal: { points: [[31.4, 32.38], [31.26, 32.31], [30.7, 32.34], [30.45, 32.35], [30.33, 32.38], [30.2, 32.57], [29.93, 32.56]], color: "#1f6f8b" } };
const SCENE = [
  { at: 0, look: [30.42, 32.6], across: 400 },
  { at: 0.5, for: 1.5, line: "canal" },
  { at: 2, for: 4, ship: "canal", to: [30.33, 32.38] },
  { at: 2, ship: [30.1, 32.57], color: "#8a3b2a", size: 0.7 },
];
```
