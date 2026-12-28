# Example: "I need a board for a cozy fantasy tea house, with 5 versions of the fox who runs it."

```json list_app_projects
{}
```

The app is open. A new canvas, and everything on it in one step:

```json create_app_project
{ "title": "Tea house" }
```
```json edit_canvas
{ "id": "canvas/tea1", "edits": [
  { "do": "add_text", "id": "title", "text": "Tea house: warm, slow, old wood", "fontSize": 32, "width": 760 },
  { "do": "add_text", "id": "palette", "text": "Amber, moss, soot, cream.\nLight: paper lanterns, late evening, steam." },
  { "do": "add_generator", "id": "fox", "kind": "image", "shape": "3:4", "name": "Mr. Fox", "prompt": "A red fox with a linen apron pouring tea behind a wooden counter, paper lanterns, steam, warm evening light, gentle storybook illustration" },
  { "do": "add_generator", "id": "older", "kind": "image", "shape": "3:4", "name": "Older", "prompt": "The same fox, older, grey around the nose, reading a letter at a window table, paper lanterns, gentle storybook illustration", "references": ["fox"] },
  { "do": "add_generator", "id": "winter", "kind": "image", "shape": "3:4", "name": "In winter", "prompt": "The same fox in a thick scarf, sweeping snow from the doorstep, blue dusk outside, gentle storybook illustration", "references": ["fox"] },
  { "do": "add_generator", "id": "angry", "kind": "image", "shape": "3:4", "name": "The broken pot", "prompt": "The same fox, ears back, staring at a broken teapot on the floor, gentle storybook illustration", "references": ["fox"] },
  { "do": "add_generator", "id": "child", "kind": "image", "shape": "3:4", "name": "As a child", "prompt": "The same fox as a cub on a stool, apron far too long, reaching for a cup, gentle storybook illustration", "references": ["fox"] },
  { "do": "add_generator", "id": "house", "kind": "image", "shape": "16:9", "name": "At dusk", "prompt": "A crooked wooden tea house between two pines at dusk, glowing windows, gentle storybook illustration" },
  { "do": "arrange", "ids": ["fox", "older", "winter", "angry", "child"], "as": "grid", "columns": 5 },
  { "do": "group", "id": "foxes", "ids": ["fox", "older", "winter", "angry", "child"], "name": "The fox" },
  { "do": "arrange", "ids": ["title", "palette", "foxes", "house"], "as": "column" }
] }
```

The price, without starting anything:

```json run_app_project
{ "id": "canvas/tea1" }
```

> Your board is on the canvas: a title, the palette and places for six pictures, five of the fox and one of the house. Making them costs 48 credits. Shall I?

They say yes. The fox first, because the others follow it. The ids are the ones `edit_canvas` answered with:

```json run_app_project
{ "id": "canvas/tea1", "ids": ["n-fox"], "maxCredits": 48 }
```
```json read_app_project
{ "id": "canvas/tea1", "waitSeconds": 45 }
```
```json view_app_project
{ "id": "canvas/tea1", "ids": ["n-fox"] }
```
```json run_app_project
{ "id": "canvas/tea1", "maxCredits": 40 }
```

Then wait again, and look at the whole board with `view_app_project`.

**Hand over:**

> Your tea house board is done: [link]. On top the title and the palette, below the fox in five versions (behind the counter, older, in winter, with the broken pot, as a child), and under them the house at dusk. 48 credits, 152 left. Undo in the bar takes my last change back. Tell me "the broken pot, but funnier" and I'll make that one again.

**If the app isn't open**, the first call says so and brings a link. Then the first message is:

> I'll put it on your canvas while you watch. Open this link and turn on "Let my assistants use this browser": [link]. It will be six pictures for 48 credits. Shall I?
