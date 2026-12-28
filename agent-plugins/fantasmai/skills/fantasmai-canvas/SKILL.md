---
name: fantasmai-canvas
description: Works on Fantasmai's infinite canvas in the user's open web app, and makes sets of pictures to look at side by side, such as mood boards, character variations, style tests and storyboards. Use when the user asks for a mood board, several variations, a style comparison, or to put, change or arrange something on their canvas or board.
---

# Boards and the canvas

The canvas lives in the user's browser. You work on it there, in front of them, when the Fantasmai web app is open and "Let my assistants use this browser" is on (account menu, **Agents & API**).

## Steps

1. `list_app_projects`: is the app open, and which canvas do they mean? "This" or "my board" is the one that is open now. For something new, `create_app_project`.
2. Agree with yourself on a direction: three to five words for the mood, a palette, light, one reference point that isn't a living artist.
3. `edit_canvas`, everything in one call, so the user can undo it in one step: a title (`fontSize` 32, `width` 760), short notes, one generator per picture, each with a name. Variations have the main picture in `references` and change one thing each (clothes, age, angle, light). Then `arrange` the pictures as a grid, `group` them, and `arrange` title, notes and groups as a column, so the title is on top. Fix what the answer lists in `problems`. Texts are shown as they are, without Markdown.
4. `run_app_project` without `maxCredits` starts nothing and names the price. One question at most; none when the user named a budget and it fits.
5. The main picture first: `run_app_project` with its id and `maxCredits`, `read_app_project` with `waitSeconds` until `making` is 0, then look at it with `view_app_project`. Then all the others.
6. `view_app_project` once more. Move what overlaps, make small titles larger.

## When the app isn't open

The answer says so (status "not_open"), with a link and what the user has to do. Give them the link in the same message as the price. On their computer, `open_app` opens it for them. With a budget that fits, don't wait: make the pictures with `generate_image`, hand them over with the link, and put them on the canvas with `add_file` once it is open.

Never say something is on their canvas before a tool has said so.

## Changing a board

- `read_app_project` gives every item's id, text, prompt and place. Change only what they named.
- A picture should be different: `change` its prompt, then `run_app_project` with its id. It replaces the old one; to keep both, add another generator.
- Their own pictures: `add_file` with an `a_…` id from `list_files`, or a `file/…` id from `list_app_projects` with `what: "files"`.
- They pressed Stop, or are working there themselves: ask, don't try again by yourself. Only they can delete a canvas.

## Hand over

The link to the canvas, what is where in two or three lines, the credits spent and left, and that Undo in the bar takes your last change back. Offer one next step ("4, but funnier", or a short from the best three).

No canvas wanted, only pictures? `generate_image`: one first, checked with `view_files`, the others with it in `referenceAssetIds`, as a numbered list with one line each.

A whole run: [examples/tea-house-board.md](examples/tea-house-board.md).
