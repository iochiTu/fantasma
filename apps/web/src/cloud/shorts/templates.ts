import { STILL_BEATS, VIDEO_TEMPLATES } from "@fantasmai/contracts";
import labels from "./script-labels.json";
import { makeShortProject, newShortShot, type ShortCharacter, type ShortProject } from "./store";

/** What each looks and sounds like is shared with the assistants' plan_video (contracts video-templates.ts); the example texts are ours. */
export const templates = VIDEO_TEMPLATES;

export type TemplateId = keyof typeof templates;
type Template = typeof templates[TemplateId];
export type TemplateText = `${TemplateId}Title` | `${Template["roles"][number]}Example` | `${Template["beats"][number]}${"View" | "Line"}`;
type RoleChoice = { name: string; reference?: ShortCharacter };

export const QUICK_TEMPLATE_IDS = ["drama", "faceless", "ad", "animation", "presenter"] as const satisfies readonly TemplateId[];

export function visibleRole(id: TemplateId, index: number) {
    if (id === "presenter" && index % 2) return undefined;
    return id === "drama" ? index % 2 : 0;
}

export function templateDraft(source: ShortProject, id: TemplateId, text: (key: TemplateText) => string) {
    const { style, voice, beats } = templates[id];
    const project: ShortProject = {
        ...makeShortProject(source.contentLocale),
        title: text(`${id}Title`), scriptMode: "manual", stylePreset: style, crossfadeEnabled: false,
        visualSource: id === "faceless" ? "ai-image" : "ai-video",
        targetSec: id === "ad" ? 15 : 30,
        voice, aspectRatio: id === "realEstate" || id === "explainer" ? "16:9" : "9:16",
        resolution: source.resolution, textModelId: source.textModelId, imageModelId: source.imageModelId,
        videoModelId: source.videoModelId, animationModelId: source.animationModelId, speechModelId: source.speechModelId,
        shots: beats.map((beat, i) => newShortShot(
            id === "faceless" || STILL_BEATS.has(beat) ? "image" : "video",
            id === "ad" ? [4, 6, 5][i]! : 6,
            { prompt: text(`${beat}View`), caption: text(`${beat}Line`), motion: STILL_BEATS.has(beat) ? "none" : "zoom_in" },
        )),
    };
    const roles: RoleChoice[] = templates[id].roles.map((role) => ({ name: text(`${role}Example`) }));
    return { project, roles };
}

/** Each role owns an independent copy. Never bring in source shots, takes or all-shot defaults. */
export function composeTemplate(id: TemplateId, draft: ReturnType<typeof templateDraft>): ShortProject {
    const { project, roles } = draft;
    const cast = roles.flatMap(({ reference }) => reference ? [reference] : []);
    const shots = project.shots.map((shot, i) => {
        const slot = visibleRole(id, i);
        const role = slot === undefined ? undefined : roles[slot];
        const member = role?.reference;
        const subject = member ? `[@${member.name}]` : role?.name.trim();
        const prompt = [subject, shot.prompt.trim()].filter(Boolean).join(" — ");
        // The presenter narrates the insert shots without appearing in them.
        if (id === "presenter") {
            const host = roles[0]?.reference;
            return { ...shot, prompt, speakerId: host?.voiceProfile ? host.id : undefined };
        }
        if (id !== "drama") return { ...shot, prompt };
        return {
            ...shot, prompt, speakerId: member?.voiceProfile ? member.id : undefined,
            voiceProfile: member?.voiceProfile ? undefined : {
                name: member?.name ?? role?.name.trim() ?? "", language: project.contentLocale, voice: i % 2 ? "deep-man" as const : "calm-woman" as const,
            },
        };
    });
    const words = labels[project.contentLocale as keyof typeof labels] ?? labels.en;
    const scriptText = shots.map((shot, i) => [
        `${words.heading[0]} ${i + 1}`,
        `${words.visual[0]}: ${shot.prompt}`,
        `${words.narration[0]}: ${shot.caption}`,
    ].join("\n")).join("\n\n");
    return { ...project, title: project.title.trim(), cast, shots, scriptText };
}

export function createTemplateProject(source: ShortProject, id: TemplateId, text: (key: TemplateText) => string): ShortProject {
    return composeTemplate(id, templateDraft(source, id, text));
}
