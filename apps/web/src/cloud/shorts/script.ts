import { SERVER_RENDER_LIMITS, SHORT_LIMITS, renderTimeline, type ScriptShot } from "@fantasmai/contracts";
import { newShortShot, type ShortCharacter, type ShortProject, type ShortProjectShot, type StylePresetId } from "./store";

/**
 * Scripts people write themselves: what a shot without a visual prompt shows, and what still has to be filled in before
 * anything is generated. Pasted text is split into shots in contracts (script-split.ts). Plain functions: nothing here calls a model.
 */
export { SCRIPT_CHARS, SHOT_DURATIONS, SHOT_PROMPT_CHARS, shotLengthFor, splitScript, visualScriptLine } from "@fantasmai/contracts";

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
