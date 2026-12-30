# Example: "Make a 3D short that explains why paper cuts hurt so much, with a voice."

Models you draw with three.js, cut open, on a ready stage. On the user's computer; only the voice costs credits. **Never generate the inside of things**: video models get it wrong. The steps and the page are in `get_guide`, topic `code`, under "3D explainers".

**The facts first**, looked up, each with its source, and what the sources disagree on:

> Fingertips have far more nerve endings than the back. A shallow cut hardly bleeds, so nothing seals it. Bending opens it again. A 2024 study: paper of about 0.065 mm cuts best. **Not agreed:** how much each reason counts. So the video says that nobody is sure.

The script is one text of about 60 seconds: the question, three causes, the study, what helps, when to see a doctor, a question to the viewer.

**The models, before any code.** Five carry the whole film:

> 1. A finger that can bend; its cut opens, turns red, swells. 2. Skin cut open: layers, nerves that light up. 3. A sheet of paper: thin, right, thick. 4. Two patches of skin with many and few nerve endings. 5. A plaster.

The voice next, after the user agreed to the price, then the times of its words:

```json generate_speech
{ "text": "A paper cut is tiny. So why does it hurt so much? First, look where it happens: your fingertip. It's packed with nerve endings, far more than your back.", "voice": "friendly-man", "language": "en" }
```
```json transcribe_media
{ "media": "a_voice", "language": "en", "quality": "accurate" }
```
```json read_transcript
{ "transcript": "m_words", "words": true }
```

The page from the guide in a folder of its own, with only `HEADLINE`, the models and `SHOTS` changed. "Look" is said at 3.5 s, "fingertip" at 4.9, "nerve" at 6.5, and the next shot starts at 7.2. So this shot starts at 3.1 and its times are 3.1 less:

```js
const patch = model(), skin = clay("#eeb794"), nerve = clay("#ffd23f"), dots = [];
for (const [y, n] of [[1.6, 9], [0.05, 3]]) {
  add(patch, new THREE.BoxGeometry(1.4, 1.4, 0.3), skin, [-0.4, y, 0]);
  for (let i = 0; i < n * n; i++) dots.push(add(patch, ball(0.05), nerve, [-0.9 + i % n / (n - 1), y - 0.5 + Math.floor(i / n) / (n - 1), 0.18]));
}
const SHOTS = [
  // … the shot before
  { for: 4.1, back: "blue", camera: [[0.5, 0.4, 13], [0, 0.2, 12]], look: [[0, 0, 0]],
    captions: [[0.4, "Look <b>where</b> it happens"], [1.8, "your <b>fingertip</b>"], [3.3, "packed with <b>nerve endings</b>"]],
    labels: [{ at: 1.8, text: "fingertip", on: () => dots[44], side: [190, 0] }, { at: 3.3, text: "back", on: () => dots[86], side: [190, 0] }],
    draw(t) { show(patch); dots.forEach((dot, i) => dot.scale.setScalar(0.01 + soft(t, 1.8 + i % 9 * 0.1, 0.4))); } },
];
```

The label is tied to a dot of its own patch. Still, look: is the crowded patch the fingertip?

```json preview_code_clip
{ "file": "/Users/me/PaperCut/index.html", "aspectRatio": "9:16", "times": [0.6, 2.4, 3.6, 5, 6.6, 7.1] }
```

Words over words, a model behind the headline, paper that doesn't touch the finger, an arm that ends in the air? Fix it and look again. Then the whole film is one clip:

```json render_code_clip
{ "file": "/Users/me/PaperCut/index.html", "aspectRatio": "9:16", "durationSec": 62, "name": "Paper cut, pictures" }
```
```json add_local_music
{ "sound": "storytime" }
```
```json render_local_video
{ "title": "Why paper cuts hurt so much", "hasAiMedia": true, "aspectRatio": "9:16",
  "clips": [ { "media": "m_pictures", "voice": "a_voice" } ], "music": { "media": "m_music", "volume": 0.16 } }
```
```json view_local_media
{ "media": "m_finished", "count": 12 }
```

No `captions` here: they are in the picture, with their key words in color. `hasAiMedia` is true because of the AI voice.

Hand it over with the sources, on the last picture and in the post, and with what is simplified: sizes, colors, and that the dots are no real count. About health, add "general information, not medical advice".
