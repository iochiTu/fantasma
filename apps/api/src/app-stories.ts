import { randomUUID } from "node:crypto";
import { appProjectOf, storyRecordSchema, type StoryRecord } from "@fantasmai/contracts";
import type { AppLink, AppReply } from "./app-link";
import type { Catalog } from "./catalog";
import { ApiError } from "./errors";
import { StoryEdits, type StoryHost } from "./story-edits";
import type { StoryCredits } from "./story-view";

/**
 * The web app's stories live in the user's browser. The story tools change one of them (`story/…`) with the same code as the account's
 * (story-edits.ts): it reads the story from the open tab and has the tab save what comes of it.
 */

/** The web app isn't there: its answer for the assistant is `reply`, not an error. */
export class AppNotThere extends Error {
    constructor(readonly reply: Exclude<AppReply, { status: "answered" }>) { super(reply.status); }
}

export type AppStory = { story: StoryRecord; credits: StoryCredits; origin?: string };

export function storyFromApp(result: Record<string, unknown>): Pick<AppStory, "story" | "credits"> {
    const { keyframes, voiceLines, clips } = (result.credits ?? {}) as Partial<StoryCredits>, price = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
    return { story: storyRecordSchema.parse(result.story), credits: { keyframes: price(keyframes), voiceLines: price(voiceLines), clips: price(clips) } };
}

/** For one tool call: its changes are one step for the user to undo. */
export class AppStories {
    private last: AppStory | undefined;
    readonly edits: StoryEdits;

    constructor(private readonly deps: { appLink: AppLink; catalog: Catalog; userId: string; apiKeyId?: string }) {
        const step = randomUUID();
        const change = (id: string, what: "update" | "script" | "shot", body: unknown, shotId?: string) => this.ask("change_story", { id, what, body: JSON.parse(JSON.stringify(body)) as Record<string, unknown>, step, ...(shotId ? { shotId } : {}) });
        const stories: StoryHost = {
            edit: async (_userId, id, work) => {
                for (let attempt = 0; ; attempt++) {
                    try { return await work(await this.read(id)); } catch (error) {
                        // The user changed the story in between: look again.
                        if (!(error instanceof ApiError) || !Object.values(error.fields ?? {}).flat().includes("story_changed") || attempt >= 2) throw error;
                    }
                }
            },
            update: (_user, id, body) => change(id, "update", body),
            putScript: (_user, id, body) => change(id, "script", body),
            updateShot: (_user, id, shotId, body) => change(id, "shot", body, shotId),
        };
        this.edits = new StoryEdits({ stories, catalog: deps.catalog });
    }

    /** What the tab answered last, with prices and where the web app is. */
    get answered(): AppStory { return this.last!; }

    read(id: string): Promise<StoryRecord> {
        if (appProjectOf(id).kind !== "story") throw new ApiError("NOT_FOUND");
        return this.ask("read_app_project", { id });
    }

    private async ask(tool: "read_app_project" | "change_story", input: Record<string, unknown>): Promise<StoryRecord> {
        const reply = await this.deps.appLink.ask(this.deps.userId, tool, input, { apiKeyId: this.deps.apiKeyId });
        if (reply.status !== "answered") throw new AppNotThere(reply);
        this.last = { ...storyFromApp(reply.result), origin: reply.origin };
        return this.last.story;
    }
}
