import { randomUUID } from "node:crypto";
import {
    APP_LINK_LIMITS, CLIPPING_LIMITS, CommandProblem, appProjectId, clippingContentSchema, clippingEditsSchema, clippingIdSchema, clippingProjectSchema, clippingSaveSchema, same,
    type AppCommandInput, type ClippingContent, type ClippingProject, type ClippingSummary,
} from "@fantasmai/contracts";
import { editClips, readLines, readReactions, undoneClips, viewClip } from "@fantasmai/transcribe";
import type { Database, Row } from "./db";
import { ApiError } from "./errors";

/**
 * Clipping projects in the account (AGENT_PLATFORM_PLAN.md, part 5): what is said in a long video and the clips chosen from it, never the
 * video. The web app keeps them in step with its own (apps/web/src/cloud/clipping/account.ts); the phone and assistants change them here,
 * with the same code as in the open web app (packages/transcribe/src/project.ts).
 */

type Edits = Pick<AppCommandInput<"edit_clips">, "clips" | "corrections">;
/** An assistant's last change, to take it back: the clips and the lines it touched, as they were and as it left them. */
type LastChange = { name: string; at: string; clips: [ClippingContent["clips"], ClippingContent["clips"]]; lines: [line: number, before: Sentence, after: Sentence][]; corrected: [boolean | null | undefined, boolean | null | undefined] };
type Sentence = ClippingContent["sentences"][number];

const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;
const iso = (value: unknown) => new Date(value as string | Date).toISOString();
const refuse = (field: string, issue: string) => new ApiError("VALIDATION_FAILED", { [field]: [issue] });
const SUMMARY = "id, title, duration_sec, language, clip_count, made_count, version, created_at, updated_at";

const toSummary = (row: Row): ClippingSummary => ({
    id: String(row.id), title: String(row.title), durationSec: Number(row.duration_sec), language: String(row.language), clipCount: Number(row.clip_count), madeCount: Number(row.made_count),
    version: Number(row.version), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
});
function toProject(row: Row): ClippingProject {
    const last = row.last_change ? json<LastChange>(row.last_change) : undefined;
    return clippingProjectSchema.parse({ ...json<object>(row.content), id: String(row.id), version: Number(row.version), updatedAt: iso(row.updated_at), ...(last ? { changedBy: { name: last.name, at: last.at } } : {}) });
}
const contentOf = ({ id: _id, version: _version, updatedAt: _updatedAt, changedBy: _changedBy, ...content }: ClippingProject): ClippingContent => content;

export class ClippingService {
    constructor(private readonly deps: { database: Database; now: () => number }) {}

    async list(userId: string): Promise<ClippingSummary[]> {
        const { rows } = await this.deps.database.query(`SELECT ${SUMMARY} FROM clipping_projects WHERE user_id = $1 ORDER BY updated_at DESC, id`, [userId]);
        return rows.map(toSummary);
    }

    private async row(userId: string, id: string): Promise<Row | undefined> {
        return (await this.deps.database.query("SELECT * FROM clipping_projects WHERE user_id = $1 AND id = $2", [userId, id])).rows[0];
    }

    async get(userId: string, id: string): Promise<ClippingProject> {
        const row = await this.row(userId, id);
        if (!row) throw new ApiError("NOT_FOUND");
        return toProject(row);
    }

    /** What a device made of it. Version 0 starts it. */
    async save(userId: string, id: string, input: unknown): Promise<ClippingProject> {
        const { version, content: given, without = [] } = clippingSaveSchema.parse(input);
        if (version > 0) {
            const project = await this.get(userId, id);
            if (project.version !== version) throw new ApiError("PROJECT_CHANGED");
            return this.write(userId, id, version, { ...contentOf(project), ...given, ...Object.fromEntries(without.map((field) => [field, undefined])) });
        }
        const content = clippingContentSchema.parse(given), text = JSON.stringify(content), bytes = Buffer.byteLength(text);
        clippingIdSchema.parse(id);
        return this.deps.database.transaction(async (tx) => {
            // One at a time for an account, so that two devices can't pass the limits together.
            await tx.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
            const { rows: [kept] } = await tx.query("SELECT COUNT(*) AS projects, COALESCE(SUM(bytes), 0) AS bytes FROM clipping_projects WHERE user_id = $1", [userId]);
            if (Number(kept!.projects) >= CLIPPING_LIMITS.projects) throw refuse("_", "too_many_projects");
            if (Number(kept!.bytes) + bytes > CLIPPING_LIMITS.totalBytes) throw refuse("_", "too_much_text");
            const { rows: [row] } = await tx.query(`INSERT INTO clipping_projects (user_id, id, title, duration_sec, language, clip_count, made_count, content, bytes, version, created_at, updated_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, 1, $10, $11) ON CONFLICT (user_id, id) DO NOTHING RETURNING *`,
            [userId, id, ...this.columns(content), text, bytes, content.createdAt, this.at()]);
            if (!row) throw new ApiError("PROJECT_CHANGED");
            return toProject(row);
        });
    }

    private at() { return new Date(this.deps.now()).toISOString(); }
    private columns({ title, durationSec, language, clips }: ClippingContent) { return [title, durationSec, language, clips.length, clips.filter(({ made }) => made).length] as const; }

    /** `lastChange`: null forgets it, undefined leaves it. */
    private async write(userId: string, id: string, version: number, content: ClippingContent, lastChange?: LastChange | null): Promise<ClippingProject> {
        const text = JSON.stringify(clippingContentSchema.parse(content));
        const { rows: [row] } = await this.deps.database.query(`UPDATE clipping_projects SET title = $4, duration_sec = $5, language = $6, clip_count = $7, made_count = $8, content = $9::jsonb, bytes = $10, version = version + 1, updated_at = $11
            ${lastChange === undefined ? "" : ", last_change = $12::jsonb"} WHERE user_id = $1 AND id = $2 AND version = $3 AND (SELECT COALESCE(SUM(bytes), 0) FROM clipping_projects WHERE user_id = $1 AND id <> $2) + $10 <= ${CLIPPING_LIMITS.totalBytes} RETURNING *`,
        [userId, id, version, ...this.columns(content), text, Buffer.byteLength(text), this.at(), ...(lastChange === undefined ? [] : [lastChange && JSON.stringify(lastChange)])]);
        if (row) return toProject(row);
        const now = await this.get(userId, id);
        throw now.version === version ? refuse("_", "too_much_text") : new ApiError("PROJECT_CHANGED");
    }

    async delete(userId: string, id: string): Promise<void> {
        const { rowCount } = await this.deps.database.query("DELETE FROM clipping_projects WHERE user_id = $1 AND id = $2", [userId, id]);
        if (!rowCount) throw new ApiError("NOT_FOUND");
    }

    /** The user's own change on the phone: refused when it was made on something older. */
    async edit(userId: string, id: string, input: unknown): Promise<ClippingProject> {
        const { version, ...edits } = clippingEditsSchema.parse(input), project = await this.get(userId, id);
        if (project.version !== version) throw new ApiError("PROJECT_CHANGED");
        return this.write(userId, id, version, this.changed(project, edits, true));
    }

    /** An assistant's change, which the user can take back. It doesn't handle versions: it is made on what there is now. */
    async editFor(userId: string, id: string, edits: Edits, name: string): Promise<ClippingProject> {
        for (let attempt = 0; ; attempt++) {
            const project = await this.get(userId, id), before = contentOf(project), after = this.changed(project, edits);
            if (same(before, after)) return project;
            const lines = after.sentences.flatMap((line, index): LastChange["lines"] => (same(line, before.sentences[index]) ? [] : [[index, before.sentences[index]!, line]]));
            try {
                return await this.write(userId, id, project.version, after, { name, at: this.at(), clips: [before.clips, after.clips], lines, corrected: [before.corrected, after.corrected] });
            } catch (error) {
                if (!(error instanceof ApiError) || error.code !== "PROJECT_CHANGED" || attempt >= 3) throw error;
            }
        }
    }

    private changed(project: ClippingProject, edits: Edits, untitled = false): ClippingContent {
        for (const [index, edit] of (edits.clips ?? []).entries()) if (edit.shows) throw refuse(`clips.${index}.shows`, "needs_the_app");
        if (!edits.clips && !edits.corrections) throw refuse("_", "nothing_to_change");
        try {
            return editClips<ClippingContent["clips"][number], ClippingContent>(contentOf(project), edits, { newId: randomUUID, twoPeople: "turns", hookTitle: true, untitled });
        } catch (error) {
            if (error instanceof CommandProblem) throw refuse(error.field, error.issue);
            throw error;
        }
    }

    /** Takes the last assistant's change back, and keeps what the user changed since. */
    async undo(userId: string, id: string): Promise<ClippingProject> {
        const row = await this.row(userId, id);
        if (!row) throw new ApiError("NOT_FOUND");
        const project = toProject(row), last = row.last_change ? json<LastChange>(row.last_change) : undefined;
        if (!last) return project;
        const now = contentOf(project);
        const as = (which: 0 | 1): ClippingContent => {
            const sentences = [...now.sentences], corrected = last.corrected[which] ?? undefined;
            for (const [index, ...lines] of last.lines) if (sentences[index]) sentences[index] = lines[which];
            return { ...now, sentences, clips: last.clips[which], corrected };
        };
        return this.write(userId, id, project.version, undoneClips<ClippingContent["clips"][number], ClippingContent>(as(0), as(1), now), null);
    }
}

// ── For assistants ──────────────────────────────────────────────────────────

export const listForAgent = ({ id, title, clipCount, durationSec, updatedAt }: ClippingSummary) => ({ id: appProjectId("clips", id), kind: "clips", title, items: clipCount, seconds: Math.round(durationSec), updatedAt });

/** As the web app answers about one (app-link/clips.ts there), without what only it knows. */
export function viewForAgent(project: ClippingProject, reading?: Pick<AppCommandInput<"read_app_project">, "fromSec" | "find">) {
    const { lines, nextFromSec } = readLines(project.sentences, reading ?? {}, APP_LINK_LIMITS.transcriptChars), reactions = readReactions(project.sounds, { fromSec: reading?.fromSec, nextFromSec });
    return {
        id: appProjectId("clips", project.id), kind: "clips", title: project.title, seconds: Math.round(project.durationSec), language: project.language, in: "account",
        clips: project.clips.map((clip) => viewClip(project, clip, { removePauses: false, ...(clip.made ? { made: true as const } : {}) })),
        ...(reading ? {
            ...(project.stoppedAtSec === undefined ? {} : { heardOnlyUntilSec: Math.round(project.stoppedAtSec) }), lines, ...(nextFromSec === undefined ? {} : { nextFromSec }), ...(project.sentences.length ? {} : { nobodySpeaks: true }),
            ...(reactions.length ? { reactions } : {}),
        } : {}),
    };
}
