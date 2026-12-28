import { SERVER_RENDER_LIMITS, SHORT_LIMITS, renderTimeline } from "@fantasmai/contracts";
import labels from "./script-labels.json";
import { newShortShot, type ShortCharacter, type ShortProject, type ShortProjectShot, type StylePresetId } from "./store";

/**
 * Scripts people write themselves: splitting pasted text into shots, what a shot without a visual prompt shows, and
 * what still has to be filled in before anything is generated. Plain functions: nothing here calls a model.
 */

/** Shot lengths offered in the studio, in seconds. */
export const SHOT_DURATIONS = [3, 4, 5, 6, 8, 10, 12, 15] as const;
export const SHOT_PROMPT_CHARS = 1000;
export const SCRIPT_CHARS = 20_000;

export type ScriptShot = Pick<ShortProjectShot, "caption" | "prompt" | "durationSec">;
export type SplitScript = { title: string; shots: ScriptShot[] };

const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}　-〿＀-￯]/gu;
const wideCount = (text: string) => text.match(WIDE)?.length ?? 0;
/** The room a line takes on screen: a Chinese or Japanese character is as wide as two letters. */
const columns = (text: string) => [...text].length + wideCount(text);

/** The shortest offered length the line can be read aloud in (about 15 letters, or 4.5 CJK characters, a second). */
export function shotLengthFor(line: string): number {
    const wide = wideCount(line);
    const seconds = ([...line].length - wide) / 15 + wide / 4.5 + 0.5;
    return SHOT_DURATIONS.find((value) => value >= seconds) ?? SHOT_DURATIONS.at(-1)!;
}

const segments = (granularity: "sentence" | "word" | "grapheme") => (text: string) => [...new Intl.Segmenter(undefined, { granularity }).segment(text)].map((part) => part.segment);
/** Where a line may be divided, best places first. */
const BREAKS: readonly ((text: string) => string[])[] = [
    segments("sentence"),
    (text) => text.split(/(?<=[,;:—–]\s|[，、；：])/),
    segments("word"),
    segments("grapheme"),
];

/** Divides a line too long for one caption, keeping sentences whole where it can. */
function fitCaption(text: string, level = 0): string[] {
    if (columns(text.trim()) <= SHORT_LIMITS.captionChars || level === BREAKS.length) return [text];
    const parts: string[] = [];
    for (const unit of BREAKS[level]!(text)) {
        for (const piece of fitCaption(unit, level + 1)) {
            const joined = (parts.at(-1) ?? "") + piece;
            if (parts.length && columns(joined.trim()) <= SHORT_LIMITS.captionChars) parts[parts.length - 1] = joined;
            else parts.push(piece);
        }
    }
    return parts;
}

/** The words people put before a line in their scripts (script-labels.json), in every language at once. */
const words = (kind: "title" | "heading" | "visual" | "narration") => Object.values(labels).flatMap((language) => language[kind])
    .sort((a, b) => b.length - a.length).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
const label = (kind: "title" | "visual" | "narration") => new RegExp(`^(?:${words(kind)})\\s*(?:[(（][^)）]*[)）]\\s*)?[:：]\\s*`, "iu");
const TITLE = label("title"), VISUAL = label("visual"), NARRATION = label("narration");
const SEPARATOR = "[:：.、–—-]";
const HEADING = new RegExp(`^(?:${words("heading")})\\s*#?\\s*\\d+\\s*(?:[(（[][^)）\\]]*[)）\\]]\\s*${SEPARATOR}?|${SEPARATOR}|$)\\s*`, "iu");
const TIMING = /^[[(（]\s*\d[\d:.]*\s*s?(?:\s*[-–—~]\s*\d[\d:.]*\s*s?)?\s*[\])）]\s*[:：–—-]?\s*/iu;
const BULLET = /^(?:[-*•–]\s+|\d{1,2}[.)]\s+|\d{1,2}、\s*)/u;
const BRACKETED = /^[[(（【]([^\])）】]+)[\])）】]$/u;
const QUOTED = /^(?:"([^"]+)"|“([^”]+)”|「([^」]+)」|«([^»]+)»)$/u;

export function visualScriptLine(line: string) {
    const text = line.trimStart().replace(HEADING, "").replace(TIMING, "").replace(BULLET, "");
    return VISUAL.test(text);
}

type Draft = { lead: string[]; narration: string[]; visual: string[] };

/**
 * Splits a script into shots. "Shot 1" / "Scene 2" headings decide when there are any; otherwise a blank line does, and a
 * script without blank lines has a shot per line. "Visual:" lines (or whole lines in brackets) describe the picture,
 * "Narration:" lines and everything else are read aloud. Lines too long for one caption are divided.
 */
export function splitScript(source: string): SplitScript {
    const lines = source.split(/\r\n?|\n/).map((line) => line.trim().replace(/^#{1,6}\s+/, "").replace(/\*\*|__/g, "").trim());
    const headed = lines.some((line) => HEADING.test(line));
    const spaced = !headed && /\S\s*\n\s*\n\s*\S/.test(source.replaceAll("\r\n", "\n"));
    const drafts: Draft[] = [];
    let title = "", blank = false;
    const start = () => drafts.push({ lead: [], narration: [], visual: [] });
    const current = () => drafts.at(-1) ?? (start(), drafts.at(-1)!);

    for (const raw of lines) {
        if (!raw) { blank = true; continue; }
        const afterBlank = blank;
        blank = false;
        const heading = HEADING.exec(raw) ?? TIMING.exec(raw);
        const bullet = heading ? null : BULLET.exec(raw);
        const text = raw.slice((heading ?? bullet)?.[0].length ?? 0).trim();
        if (heading) start();
        if (!text) continue;
        if (TITLE.test(text) && !title) { title = text.replace(TITLE, "").slice(0, 120); continue; }

        const visual = VISUAL.test(text) ? text.replace(VISUAL, "") : undefined;
        const bracketed = visual === undefined ? BRACKETED.exec(text)?.[1] : undefined;
        const narration = NARRATION.test(text) ? text.replace(NARRATION, "") : undefined;
        if (visual !== undefined || bracketed !== undefined) {
            if (!heading && !headed && (current().visual.length || (bracketed !== undefined && afterBlank && current().narration.length))) start();
            current().visual.push((visual ?? bracketed)!.trim());
        } else if (narration !== undefined) {
            if (!heading && !headed && current().narration.length) start();
            current().narration.push(narration.trim());
        } else if (heading || (bullet && !headed)) {
            // A shot's own line: its narration, or just its name when labelled lines follow.
            if (!heading && (current().lead.length || current().narration.length || current().visual.length)) start();
            current().lead.push(text);
        } else {
            const { lead, narration: said } = current();
            if (!headed && (spaced ? afterBlank && (lead.length || said.length || current().visual.length) : lead.length || said.length)) start();
            current().narration.push(text);
        }
    }

    const shots = drafts.flatMap(({ lead, narration, visual }): ScriptShot[] => {
        const said = (narration.length ? narration : lead).map((line) => { const quote = QUOTED.exec(line); return quote?.slice(1).find(Boolean) ?? line; }).join(" ").replace(/\s+/g, " ").trim();
        const prompt = (visual.length ? visual : narration.length ? lead : []).join(" ").slice(0, SHOT_PROMPT_CHARS);
        if (!said) return prompt ? [{ caption: "", prompt, durationSec: 5 }] : [];
        return fitCaption(said).map((part) => part.trim()).filter(Boolean).map((caption) => ({ caption, prompt, durationSec: shotLengthFor(caption) }));
    });
    return { title, shots };
}

/** Script shots as the project's own, to be filled the way it makes its visuals. */
export function projectShots(project: Pick<ShortProject, "visualSource">, shots: readonly ScriptShot[]): ShortProjectShot[] {
    return shots.map(({ durationSec, ...text }) => newShortShot(project.visualSource === "ai-image" ? "image" : "video", durationSec, text));
}

const STYLE_PRESET_PROMPTS: Record<Exclude<StylePresetId, "custom">, string> = {
    cinematic: "cinematic film photography, rich lighting, natural depth of field, smooth camera motion",
    energetic: "fast-paced vibrant social media reel, bold framing, dynamic movement, crisp high contrast",
    documentary: "realistic documentary footage, authentic textures, natural light, grounded storytelling",
    minimal: "clean minimalist aesthetic, soft diffused light, calm composition, modern editorial look",
    anime: "stylized Japanese anime visuals, expressive lighting, vivid palette, clean line art",
};

export function resolveStyleHint(project: Pick<ShortProject, "stylePreset" | "customStyle">): string | undefined {
    if (project.stylePreset === "custom") return project.customStyle.trim() || undefined;
    return STYLE_PRESET_PROMPTS[project.stylePreset];
}

export function mentionable(member: ShortCharacter) {
    return !member.kind || member.kind === "character" || member.kind === "location" || member.kind === "product";
}

/** The picker delimits names with brackets. Also accept typed @names at word boundaries. */
export function resolveMentions(prompt: string, cast: ShortCharacter[] = [], edit?: { id: string; replacement: string }) {
    const ids = new Set<string>();
    if (!prompt.includes("@")) return { text: prompt, ids };
    const members = cast.filter(mentionable).sort((a, b) => b.name.length - a.name.length);
    if (!members.length) return { text: prompt, ids };
    const names = members.map(({ name }) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    const pattern = new RegExp("\\[@(" + names + ")\\]|(?<![\\p{L}\\p{M}\\p{N}_@\\[])@(" + names + ")(?![\\p{L}\\p{M}\\p{N}_])", "giu");
    const text = prompt.replace(pattern, (token, bracketed, plain) => {
        const key = (bracketed ?? plain).toLowerCase();
        const member = members.find((item) => item.name.toLowerCase() === key);
        if (!member) return token;
        ids.add(member.id);
        if (edit) return member.id === edit.id ? edit.replacement : token;
        return member.name;
    });
    return { text, ids };
}

/**
 * What the image or video model is asked for: the shot's visual prompt, or its narration when it has none. A drafted
 * prompt already follows the chosen style; one written by hand gets it added here.
 */
export function shotVisualPrompt(project: Pick<ShortProject, "scriptMode" | "stylePreset" | "customStyle" | "cast">, shot: Pick<ShortProjectShot, "prompt" | "caption">): string {
    const text = resolveMentions(shot.prompt, project.cast).text.trim() || shot.caption.trim();
    const style = text && project.scriptMode === "manual" ? resolveStyleHint(project) : undefined;
    return style ? `${text}\nStyle: ${style}.` : text;
}

export function inShot(shot: ShortProjectShot, character: ShortCharacter, mentions: Set<string>) {
    return mentions.has(character.id) || (shot.castOverrides?.[character.id] ?? character.allShots);
}

/** Keep image numbering in the prompt aligned with the model input order. */
export function shotCharacters(project: ShortProject, shot: ShortProjectShot) {
    const refs: string[] = [];
    const lines: string[] = [];
    const { ids } = resolveMentions(shot.prompt, project.cast);
    for (const character of project.cast ?? []) {
        if (!inShot(shot, character, ids)) continue;
        const numbers = character.refAssetIds.map((assetId) => {
            const index = refs.indexOf(assetId);
            return index === -1 ? refs.push(assetId) : index + 1;
        });
        const look = character.description ? ` — ${character.description}` : "";
        lines.push(`${character.kind ?? "character"} ${character.name} (reference images ${numbers.join(", ")})${look}`);
    }
    const direction = lines.length
        ? ["Use each reference only for its assigned role. Preserve each character's face, hair, clothing and proportions across views. Multiple views represent one subject. Match locations, products and outfits to their images. Style references guide only the visual treatment.", ...lines].join("\n")
        : "";
    return { refs, direction };
}

export function voiceForShot(project: ShortProject, shot: Pick<ShortProjectShot, "speakerId" | "voiceProfile">) {
    const speaker = shot.speakerId ? project.cast?.find((member) => member.id === shot.speakerId) : undefined;
    return speaker?.voiceProfile ?? shot.voiceProfile ?? project.voiceProfile
        ?? { name: "", voice: project.voice, language: project.contentLocale };
}

/** Only reuse audio that still matches the line and its effective voice. */
export function shotVoiceId(shot: Pick<ShortProjectShot, "caption" | "voiceText" | "voiceLocalAssetId" | "voiceUsed" | "speakerId" | "voiceProfile">, project?: ShortProject): string | undefined {
    if (shot.voiceText !== undefined && shot.voiceText !== shot.caption.trim()) return;
    if (project && shot.voiceUsed) {
        const { voice, language } = voiceForShot(project, shot);
        if (shot.voiceUsed.voice !== voice || shot.voiceUsed.language !== language) return;
    }
    return shot.voiceLocalAssetId;
}

export type ScriptProblem = { key: "noShots" } | { key: "shotEmpty"; number: number } | { key: "tooLong"; max: number };

export function shotSeconds(shot: ShortProjectShot, sourceSec = shot.durationSec) {
    return shot.clipTrim ? shot.clipTrim.endSec - shot.clipTrim.startSec : sourceSec;
}

/** What keeps the shots from becoming a video, found before anything is generated (and paid for). */
export function scriptProblem(project: Pick<ShortProject, "scriptMode" | "shots" | "visualSource" | "crossfadeEnabled">): ScriptProblem | null {
    if (!project.shots.length) return project.scriptMode === "manual" ? { key: "noShots" } : null;
    const empty = project.visualSource === "library" ? -1 : project.shots.findIndex((shot) => !shot.localAssetId && !shot.prompt.trim() && !shot.caption.trim());
    if (empty >= 0) return { key: "shotEmpty", number: empty + 1 };
    const { durationSec } = renderTimeline(
        project.shots.map((shot) => ({ crossfade: shot.crossfade ?? project.crossfadeEnabled })),
        project.shots.map((shot) => shotSeconds(shot)),
    );
    return durationSec > SERVER_RENDER_LIMITS.maxDurationSec ? { key: "tooLong", max: SERVER_RENDER_LIMITS.maxDurationSec } : null;
}

/** Whether the topic is the user's own words, so something else may replace it only after asking. */
export function topicIsTyped(project: Pick<ShortProject, "topic" | "filledTopic">): boolean {
    return Boolean(project.topic.trim()) && project.topic !== project.filledTopic;
}

/** Puts a suggested topic in the project, remembered as not typed by the user. */
export function fillTopic(project: ShortProject, text: string): ShortProject {
    const topic = text.slice(0, SHORT_LIMITS.ideaChars);
    return { ...project, topic, filledTopic: topic };
}
