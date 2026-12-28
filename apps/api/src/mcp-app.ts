import { APP_LINK_LIMITS, appCommandInputs, missingInEdit, type AppCommandTool } from "@fantasmai/contracts";
import { ApiError } from "./errors";
import { ADDS, CHANGES, READS, STARTS, type Tools } from "./mcp-common";

const OPEN = "Works in the user's own browser, so the web app has to be open there; if it isn't, the answer (status \"not_open\") has a link for them.";

/** What to do with a tab's answer. */
const NEXT: Record<AppCommandTool, (result: Record<string, unknown>) => string | undefined> = {
    list_app_projects: (result) => Array.isArray(result.projects) ? "read_app_project shows what is on one. create_app_project makes a new canvas." : Array.isArray(result.files) ? "Put one on a canvas with edit_canvas, do \"add_file\"." : undefined,
    read_app_project: (result) => Number(result.making) > 0 ? `Still being made: call this again with waitSeconds ${APP_LINK_LIMITS.waitSec}.` : undefined,
    view_app_project: () => "Say plainly what is there. Fix what overlaps or is hard to read with edit_canvas.",
    create_app_project: () => "Fill it with edit_canvas. The user sees it under Canvas in the web app; give them the link.",
    edit_canvas: (result) => Array.isArray(result.problems) ? `Fix what problems names with edit_canvas${Number(result.toMake) > 0 ? ", then run_app_project makes what the generators ask for" : ", then look at it with view_app_project"}.` : Number(result.toMake) > 0 ? "Generators have made nothing yet: run_app_project makes them (it names the price first)." : "Look at it with view_app_project before you say it is done.",
    run_app_project: (result) => result.status === "needs_ok"
        ? "Nothing has started. If the user already agreed to at least this much, repeat with maxCredits. Otherwise tell them the price and ask once."
        : `They are being made on the canvas, in front of the user. read_app_project with waitSeconds ${APP_LINK_LIMITS.waitSec} until making is 0, then view_app_project. The tab must stay open.`,
};

/** Working in the user's open web app: the canvas (app-link.ts). Shorts, stories in the browser and clips come later. */
export function registerAppTools({ server, run, runWithImages, services, user, apiKeyId }: Tools) {
    const { appLink } = services;
    const ask = async (tool: AppCommandTool, input: Record<string, unknown>) => {
        const reply = await appLink.ask(user.id, tool, input, { apiKeyId });
        if (reply.status !== "answered") return { result: reply as Record<string, unknown> };
        const { result, picture, origin } = reply;
        const project = typeof result.id === "string" ? result.id : undefined, next = NEXT[tool](result);
        return { result: { ...result, ...(project ? { link: appLink.address({ project }, origin) } : {}), ...(next ? { next } : {}) }, picture };
    };

    server.registerTool("list_app_projects", {
        title: "List canvases in the web app",
        description: `The canvases (infinite boards) in the user's web app, newest first; or the files in its Library; or tried image prompts to learn from. ${OPEN} Free. Stories and files of the account itself: list_stories, list_files.`,
        inputSchema: appCommandInputs.list_app_projects.shape, annotations: READS,
    }, (input) => run(async () => (await ask("list_app_projects", input)).result));

    server.registerTool("read_app_project", {
        title: "Read a canvas",
        description: "What is on a canvas: every item with its id, title, text or prompt, place and size, what is connected and grouped, what is being made and what a generator would cost. Read it before changing one you didn't just make. Free.",
        inputSchema: appCommandInputs.read_app_project.shape, annotations: READS,
    }, (input) => run(async () => (await ask("read_app_project", input)).result));

    server.registerTool("view_app_project", {
        title: "See a canvas",
        description: "A picture of the whole canvas, or of some of its items. Look at a board before you say it is done. Free.",
        inputSchema: appCommandInputs.view_app_project.shape, annotations: READS,
    }, (input) => runWithImages(async () => {
        const { result, picture } = await ask("view_app_project", input);
        return { result, images: picture ? [{ data: picture.data, mimeType: "image/jpeg", label: picture.label }] : [], waiting: !picture };
    }));

    server.registerTool("create_app_project", {
        title: "New canvas",
        description: `Makes an empty canvas in the user's web app, for a mood board, a set of variations, a storyboard or any other overview. ${OPEN} Free.`,
        inputSchema: appCommandInputs.create_app_project.shape, annotations: ADDS,
    }, (input) => run(async () => (await ask("create_app_project", input)).result));

    server.registerTool("edit_canvas", {
        title: "Change a canvas",
        description: `Puts texts, pictures, clips, sounds and generators on a canvas, and changes, connects, groups, arranges or removes them. ${OPEN} Free: nothing is generated. All edits of a call are one step the user can undo.
- Something you made or uploaded: {do:"add_file", file:"a_…"}. A note, palette or heading: {do:"add_text", text}. A picture to be made on the canvas: {do:"add_generator", kind:"image", prompt}, then run_app_project.
- Give new items your own ids to use them later in the same call: {do:"add_text", id:"title", text:"…"}, then {do:"arrange", ids:["title","p1","p2"], as:"grid", columns:3} and {do:"group", ids:[…], name:"Characters"}.
- Leave out x and y unless a place matters; new items never cover old ones. Only the user can delete a whole canvas.`,
        inputSchema: appCommandInputs.edit_canvas.shape, annotations: CHANGES,
    }, (input) => run(async () => {
        input.edits.forEach((edit, index) => {
            const missing = missingInEdit(edit);
            if (missing) throw new ApiError("VALIDATION_FAILED", { [`edits.${index}.${missing}`]: ["missing"] });
        });
        return (await ask("edit_canvas", input)).result;
    }));

    server.registerTool("run_app_project", {
        title: "Make what a canvas's generators ask for",
        description: "Generates the pictures, clips and sounds of a canvas's generators, in place, while the user watches. Spends credits: without maxCredits, or when it is too low, it starts nothing and answers with the price. Never costs more than maxCredits. Returns at once.",
        inputSchema: appCommandInputs.run_app_project.shape, annotations: STARTS,
    }, (input) => run(async () => (await ask("run_app_project", input)).result));
}
