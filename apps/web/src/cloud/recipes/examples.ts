import type { LibraryRecipeId } from "@fantasmai/contracts";

/**
 * What the page says under each example video (packages/workbench/public/recipe-examples: <id>.mp4 and its still, <id>.webp).
 * `aiMade` says which of it AI made. `credits` name other people's material in it, as their licences ask: names and licences, so
 * not translated; `licence` with its address and `changed` when it was cut or cropped, both of which CC BY asks for.
 */
export type RecipeExample = { seconds: number; aiMade?: "all" | "voice" | "pictures"; credits?: readonly { text: string; url: string; licence?: { name: string; url: string }; changed?: boolean }[] };
const CC_BY_3 = { name: "CC BY 3.0", url: "https://creativecommons.org/licenses/by/3.0/" };

export const RECIPE_EXAMPLES: Record<LibraryRecipeId, RecipeExample> = {
    "guess-the-city": { seconds: 20, aiMade: "all" },
    "what-if": { seconds: 25, aiMade: "all" },
    "a-day-back-then": { seconds: 24, aiMade: "all" },
    "one-like-another": { seconds: 20, aiMade: "all" },
    "clips-of-a-long-video": { seconds: 16,
        credits: [{ text: "Lightning Across the Solar System, ScienceAtNASA", url: "https://commons.wikimedia.org/wiki/File:NASA_ScienceCasts-_Lightning_Across_the_Solar_System.webm", licence: CC_BY_3, changed: true }],
    },
    "map-explainer": { seconds: 12,
        aiMade: "voice",
        credits: [{ text: "OpenFreeMap © OpenMapTiles, data from OpenStreetMap", url: "https://www.openstreetmap.org/copyright" }],
    },
    "3d-explainer": { seconds: 14, aiMade: "voice" },
    // One link per clip: the licence asks for the title of each.
    "ranking": { seconds: 21,
        credits: [
            ["2022-09-20 Jamnik, Domača koza", "2022-09-20_JAMNIK_ARTIODACTYLA_Capra_aegagrus_hircus_DOMA%C4%8CA_KOZA.webm"],
            ["2022-10-01 Mirke, Domača koza", "2022-10-01_MIRKE_ARTIODACTYLA_Capra_aegagrus_hircus_DOMA%C4%8CA_KOZA.webm"],
            ["2023-08-18 ZOO Ljubljana, Domača koza 3", "2023-08-18_ZOO_LJUBLJANA_ARTIODACTYLA_Capra_aegagrus_hircus_DOMA%C4%8CA_KOZA_3.webm"],
            ["2023-08-18 ZOO Ljubljana, Domača koza 8", "2023-08-18_ZOO_LJUBLJANA_ARTIODACTYLA_Capra_aegagrus_hircus_DOMA%C4%8CA_KOZA_-_8.webm"],
            ["2023-08-18 ZOO Ljubljana, Domača koza 7", "2023-08-18_ZOO_LJUBLJANA_ARTIODACTYLA_Capra_aegagrus_hircus_DOMA%C4%8CA_KOZA_7.webm"],
        ].map(([title, file]) => ({ text: `${title}, NaIzletuSi ™`, url: `https://commons.wikimedia.org/wiki/File:${file}`, licence: CC_BY_3, changed: true })),
    },
    "cut-out-meme": { seconds: 13, aiMade: "pictures" },
};
