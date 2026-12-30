import { z } from "zod";
import type { GUIDE_RECIPES } from "./agent-guide";
import type { AccountRecipe } from "./recipes";

/**
 * The recipes on the web app's Recipes page (`/recipes`, RECIPE_STUDIO_PLAN.md "Recipe marketplace"): Fantasmai's own, each with an example
 * video that was made with it. Names and descriptions are in `common:recipeLibrary.<id>`, the page's other texts in `workbench:cloud.recipes`.
 *
 * `use` is what "Use this recipe" does. `save`: puts a copy in the user's account (PUT /v1/recipes/library/:id), where any assistant finds it.
 * `say`: assistants know this kind from the guide (`guide` names it there), so a sentence is enough. `clipping`: the web app does it by itself.
 */
export const LIBRARY_RECIPE_IDS = [
    "guess-the-city", "what-if", "a-day-back-then", "one-like-another", "clips-of-a-long-video", "map-explainer", "3d-explainer", "ranking", "cut-out-meme",
] as const;
export const libraryRecipeIdSchema = z.enum(LIBRARY_RECIPE_IDS);
export type LibraryRecipeId = z.infer<typeof libraryRecipeIdSchema>;

/** `phone`: every connected assistant can do it, wherever the chat is. `computer`: it is made on the user's computer. */
export type LibraryRecipePlace = "phone" | "computer";
export type LibraryRecipe = { id: LibraryRecipeId; on: LibraryRecipePlace } & (
    | { use: "save"; recipe: Omit<AccountRecipe, "title" | "description"> }
    | { use: "say" | "clipping"; guide: (typeof GUIDE_RECIPES)[number]["title"] }
);

const CHECKS = "Before you show the plan, check every line: at most 10 words, one thought per shot, in the language the user wants. Longer lines make longer shots, and the video gets slow. Every picture stands alone, without words or signs that can be read. Look at the finished pictures too: hands, faces and buildings that came out wrong are made again.";

export const RECIPE_LIBRARY: readonly LibraryRecipe[] = [
    {
        id: "guess-the-city", on: "phone", use: "save",
        recipe: {
            category: "quiz",
            inputs: [{ name: "city", help: "The city to guess." }],
            defaults: {
                kind: "short", version: "pictures", targetSec: 20, aspectRatio: "9:16", captions: "viral", music: "suspense", voice: "deep-man",
                look: { preset: "cinematic", palette: "deep blues with warm window light", lighting: "blue hour, soft haze", avoid: "readable text, signs, flags, maps, famous landmarks before the last shot" },
            },
            requires: ["images", "voice", "captions", "music"],
            steps: `A guessing game: three clues, from hard to easy, then the city.

1. Find three facts about the city that are true, lasting and easy to picture: something odd about its streets or water, something people do or eat there, something it is known for. If a clue also fits another well-known city, choose a sharper one. Leave out numbers that change, such as how many people live there. Not sure of a fact? Look it up or take another.
2. Write five shots of about four seconds:
   - Shot 1, the dare. A close detail of the city that gives nothing away: wet stones, a door handle, a curtain in the wind. The line challenges the viewer to know the city before the third clue.
   - Shot 2, the hard clue. Few people get it.
   - Shot 3, the better clue. Travellers get it.
   - Shot 4, the easy clue. Most people have a guess now.
   - Shot 5, the answer. The view everybody knows, wide and bright. The line says the city's name and asks which clue gave it away.
3. Each clue's picture shows exactly what its line talks about, at the same time of day, so that all five look like one evening in one place. The last one may be lighter: it is the reward.
4. Keep the secret. The name isn't in any line, picture, title or caption before shot 5, and not in the post's text either.
5. ${CHECKS}
6. For the post, suggest a line that asks for the number of the clue people needed, and offer the next city.`,
        },
    },
    {
        id: "what-if", on: "phone", use: "save",
        recipe: {
            category: "explainer",
            inputs: [{ name: "question", help: "The change to imagine, as a question that starts with \"What if\"." }],
            defaults: {
                kind: "explainer", version: "pictures", targetSec: 25, aspectRatio: "9:16", captions: "viral", music: "minimal", voice: "calm-woman",
                look: { preset: "cinematic", palette: "natural colors that drain away as time goes on", lighting: "natural light", avoid: "readable text, blood, people being hurt" },
            },
            requires: ["images", "voice", "captions", "music"],
            steps: `One thing in the world changes, and we watch the same place as time goes on.

1. Make the question about one single change. Everything else stays as it is. Work out what would follow from what is known, and look up what you aren't sure of. Say "might" where nobody knows. Invent no numbers. Turn down questions about hurting real people or how to do harm.
2. Choose one place where the change is easy to see: a harbour, a street, a kitchen window. It is a location of the script, with its viewpoint described exactly, because every shot looks at it from the same spot.
3. Write six shots of about four seconds, each further on in time than the one before:
   - Shot 1, the question, at the very moment of the change. Something is already different.
   - Shot 2, after a minute: what everybody notices.
   - Shot 3, after a day: what stops working.
   - Shot 4, after a year: what nobody thought of. This is the surprise, so give it the strongest picture.
   - Shot 5, after a long time: how the place has settled.
   - Shot 6, back to today, as in shot 1 before the change. The line says what we have that we never notice.
4. Each line begins with when it is ("After one day…"), so that the video works without sound.
5. ${CHECKS} Compare the pictures side by side as well: same place, same viewpoint, only time has passed. Later pictures follow the first one, so each description also says what is gone by now: the light on the water, the boats, the roofs. A picture that still shows it is made again with that as its note.
6. For the post, suggest a line that asks for the next "What if".`,
        },
    },
    {
        id: "a-day-back-then", on: "phone", use: "save",
        recipe: {
            category: "history",
            inputs: [{ name: "person", help: "Who we follow for a day, by what they do." }, { name: "place and time", help: "Where and when they live." }],
            defaults: {
                kind: "short", version: "pictures", targetSec: 25, aspectRatio: "9:16", captions: "drama", music: "storytime", voice: "patient-man",
                look: { preset: "cinematic", palette: "earth colors and firelight", lighting: "only light that existed then: sun, moon, fire", lens: "at eye level, close to the person", avoid: "readable text, modern objects, glass and steel, wristwatches" },
            },
            requires: ["images", "voice", "captions", "music"],
            steps: `One ordinary day, long ago, told to the viewer as if it were theirs: "You wake up…".

1. The person is invented and has no famous name. Give them an age, a face, hair, hands and clothes that fit their work and time, and put them in the cast so that they look the same in every shot. Every place (the home, where they work, the way there) is a location with a scene of its own, or its pictures would copy the first one.
2. Collect one true, surprising, everyday fact for each shot: what they eat, how they know the time, what the work does to their hands, what it smells like. Look up what you aren't sure of. No kings, battles or dates: this is about a normal day.
3. Write six shots of about four seconds, from before dawn to night:
   - Shot 1, waking up. The line says "you", when it is and what is strange about it.
   - Shots 2 and 3, the work. One shows the whole place, one only the hands.
   - Shot 4, eating or resting with others.
   - Shot 5, the thing that would shock us today.
   - Shot 6, night. The line names something from that day that we still do.
4. Light tells the time: dark blue, gold, white noon, orange, dark. Say it in every shot's description.
5. ${CHECKS} Look for things that didn't exist yet, above all glass, zips, plastic and electric light, and say in the description what things are made of: clay cups, linen, reed.
6. For the post, suggest a line that asks who should be next.`,
        },
    },
    { id: "one-like-another", on: "phone", use: "say", guide: "One like another video" },
    { id: "clips-of-a-long-video", on: "computer", use: "clipping", guide: "Clips of a long video" },
    { id: "map-explainer", on: "computer", use: "say", guide: "A map explainer" },
    { id: "3d-explainer", on: "computer", use: "say", guide: "A 3D explainer" },
    { id: "ranking", on: "computer", use: "say", guide: "A ranking" },
    { id: "cut-out-meme", on: "computer", use: "say", guide: "A cut-out meme" },
];

export const libraryRecipe = (id: string | undefined): LibraryRecipe | undefined => RECIPE_LIBRARY.find((recipe) => recipe.id === id);

/** PUT /v1/recipes/library/:id. `already`: the account had it, perhaps changed or renamed since, and nothing was saved. */
export const savedLibraryRecipeSchema = z.object({ id: z.string(), title: z.string(), already: z.boolean() });
export type SavedLibraryRecipe = z.infer<typeof savedLibraryRecipeSchema>;
