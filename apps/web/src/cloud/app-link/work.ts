import { APP_LINK_LIMITS, appCommandInputs, appProjectOf, appProjectPath, type AppAnswer, type AppCommand, type AppProjectKind } from "@fantasmai/contracts";
import { i18n } from "@workbench/lib/i18n";
import { fetchPrompts } from "@workbench/services/api/prompts";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { whenFilesLoaded } from "../stories/local-store";
import { canvasesBusy, canvasesLoaded, createCanvas, editCanvas, listCanvases, readCanvas, runCanvas, stopCanvases, viewCanvas } from "./canvas";
import { changeClips, createClips, isClipsBusy, listClips, readClips, runClips, viewClips } from "./clips";
import { isMakingAny, stopRuns, whileBusy } from "./making";
import { CommandProblem } from "./problem";
import { changeShort, createShort, isShortBusy, listShorts, readShort, runShort, viewShortPictures } from "./shorts";
import { setActivity, type AssistantChange } from "./state";
import { changeStoryFor, createStoryFor, isStoryBusy, listStories, readStoryFor, runStory, viewStoryPictures } from "./stories";

export { catchUp } from "./canvas";

/** Does what assistants ask (contracts app-link.ts) with the projects of this browser: each kind has its own file, and this one tells them apart. */

type Done = Pick<AppAnswer, "result" | "picture">;
/** What a command brings along: who asks, when to stop, and how to note a change the user can take back. */
export type Work = { command: AppCommand; signal: AbortSignal; locale: string; remember: (change: Omit<AssistantChange, "id" | "from">) => void };

export const isBusy = () => canvasesBusy() || isMakingAny();
/** Stops everything being made for assistants. */
export async function stopMaking() {
    stopRuns();
    await stopCanvases();
}

export async function openProject(projectId: string) {
    setActivity({ wantsOpen: undefined });
    const { router } = await import("../../router");
    await router.navigate(appProjectPath(projectId));
}

// ── What can be taken back ──────────────────────────────────────────────────

const changes: AssistantChange[] = [];
const MOST_CHANGES = 30;
function remember(entry: AssistantChange) {
    // Several steps of one tool call are taken back together.
    const same = changes.find(({ id }) => id === entry.id), undoBoth = same && [entry.undo, same.undo];
    if (same) changes.splice(changes.indexOf(same), 1);
    changes.push(undoBoth ? { ...entry, created: same.created, undo: async () => { for (const undo of undoBoth) await undo(); } } : entry);
    if (changes.length > MOST_CHANGES) changes.shift();
    setActivity({ change: changes.at(-1) });
}

/** Takes back an assistant's last change; the one before it can be next. */
export async function undoLast(): Promise<void> {
    const last = changes.at(-1);
    if (!last) return;
    await last.undo();
    changes.splice(changes.indexOf(last), 1);
    setActivity({ change: changes.at(-1) });
}

// ── The commands ────────────────────────────────────────────────────────────

/** Which project the page in this tab shows. */
const openNow = () => {
    const [, page, id] = location.pathname.split("/"), kind = ({ canvas: "canvas", shorts: "short", stories: "story", clipping: "clips" } as Record<string, AppProjectKind>)[page ?? ""];
    return kind && id ? `${kind}/${decodeURIComponent(id)}` : undefined;
};

async function list(input: unknown) {
    const { what, kind, search } = appCommandInputs.list_app_projects.parse(input);
    const words = (search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (text: string) => words.every((word) => text.toLowerCase().includes(word));
    if (what === "prompts") {
        const { items, total } = await fetchPrompts({ keyword: search ?? "", pageSize: APP_LINK_LIMITS.prompts });
        return { total, prompts: items.map(({ title, prompt, tags }) => ({ title, prompt: prompt.slice(0, 1500), tags: tags.slice(0, 8) })) };
    }
    if (what === "files") {
        await whenFilesLoaded();
        const found = useAssetStore.getState().assets.filter((asset) => matches([asset.title, asset.note, asset.source].filter(Boolean).join(" ")));
        return { total: found.length, files: [...found].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, APP_LINK_LIMITS.files).map((asset) => ({
            id: `file/${asset.id}`, kind: asset.kind, title: asset.title.slice(0, 160), createdAt: asset.createdAt, ...(asset.source ? { source: asset.source } : {}),
            ...(asset.kind === "image" || asset.kind === "video" ? { width: asset.data.width, height: asset.data.height } : {}),
            ...(typeof asset.metadata?.durationSec === "number" ? { seconds: Math.round(asset.metadata.durationSec * 10) / 10 } : {}),
        })) };
    }
    const all = [...listCanvases(), ...await listShorts(), ...await listStories(), ...await listClips()], open = openNow();
    const found = all.filter((project) => (!kind || project.kind === kind) && matches(project.title)).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return { total: found.length, projects: found.slice(0, APP_LINK_LIMITS.projects).map((project) => ({ ...project, title: project.title.slice(0, 200), ...(project.id === open ? { openNow: true } : {}) })) };
}

export async function doCommand(command: AppCommand, signal: AbortSignal): Promise<Done> {
    await canvasesLoaded(signal);
    const work: Work = { command, signal, locale: i18n.language, remember: (change) => remember({ id: command.id, from: command.from, ...change }) };
    switch (command.tool) {
        case "list_app_projects": return { result: await list(command.input) };
        case "create_app_project": {
            const input = appCommandInputs.create_app_project.parse(command.input);
            return { result: input.kind === "canvas" ? await createCanvas(input.title, work) : input.kind === "short" ? await createShort(input, work) : input.kind === "story" ? await createStoryFor(input, work) : await createClips(input, work) };
        }
        case "read_app_project": {
            const input = appCommandInputs.read_app_project.parse(command.input), { kind, id } = appProjectOf(input.id);
            if (kind === "canvas") return { result: await readCanvas(id, input, signal) };
            await whileBusy(() => (kind === "short" ? isShortBusy(id) : kind === "story" ? isStoryBusy(id) : isClipsBusy(id)), input.waitSeconds, signal);
            return { result: kind === "short" ? await readShort(id) : kind === "story" ? await readStoryFor(id) : await readClips(id, input) };
        }
        case "view_app_project": {
            const { id: projectId, ids } = appCommandInputs.view_app_project.parse(command.input), { kind, id } = appProjectOf(projectId);
            return kind === "canvas" ? viewCanvas(id, ids, signal) : kind === "short" ? viewShortPictures(id, ids, signal) : kind === "story" ? viewStoryPictures(id, ids, signal) : viewClips(id, ids, signal);
        }
        case "edit_canvas": {
            const { id, edits } = appCommandInputs.edit_canvas.parse(command.input);
            return { result: await editCanvas(appProjectOf(id).id, edits, work) };
        }
        case "edit_short": {
            const input = appCommandInputs.edit_short.parse(command.input);
            return { result: await changeShort(appProjectOf(input.id).id, input, work) };
        }
        case "edit_clips": {
            const input = appCommandInputs.edit_clips.parse(command.input);
            return { result: await changeClips(appProjectOf(input.id).id, input, work) };
        }
        case "change_story": {
            const input = appCommandInputs.change_story.parse(command.input);
            // One tool call can be several of these.
            return { result: await changeStoryFor(appProjectOf(input.id).id, input, { ...work, remember: (change) => remember({ id: input.step, from: command.from, ...change }) }) };
        }
        case "run_app_project": {
            const input = appCommandInputs.run_app_project.parse(command.input), { kind, id } = appProjectOf(input.id);
            return { result: kind === "canvas" ? await runCanvas(id, input, work) : kind === "short" ? await runShort(id, input, work) : kind === "story" ? await runStory(id, input, work) : await runClips(id, input, work) };
        }
    }
}

/** What an answer says when something here failed that nobody foresaw. */
export const problemOf = (error: unknown) => (error instanceof CommandProblem ? { issue: error.issue, field: error.field } : { issue: "app_failed" as const, field: "_" });
