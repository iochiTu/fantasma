import labels from "./script-labels.json";
import { makeShortProject, newShortShot, type ShortCharacter, type ShortProject } from "./store";

export const templates = {
    ad: { style: "minimal", beats: ["reveal", "detail", "offer"], roles: ["product"] },
    faceless: { style: "documentary", beats: ["hook", "clear", "sort", "focus", "result"], roles: [] },
    drama: { style: "cinematic", beats: ["arrival", "reply", "clue", "denial", "twist"], roles: ["lead", "partner"] },
} as const;

export type TemplateId = keyof typeof templates;
type Template = typeof templates[TemplateId];
export type TemplateText = `${TemplateId}Title` | `${Template["roles"][number]}Example` | `${Template["beats"][number]}${"View" | "Line"}`;
type RoleChoice = { name: string; reference?: ShortCharacter };

export function templateDraft(source: ShortProject, id: TemplateId, text: (key: TemplateText) => string) {
    const { style, beats } = templates[id];
    const project: ShortProject = {
        ...makeShortProject(source.contentLocale),
        title: text(`${id}Title`), scriptMode: "manual", stylePreset: style, crossfadeEnabled: false,
        visualSource: id === "faceless" ? "ai-image" : "ai-video",
        targetSec: id === "ad" ? 15 : 30,
        voice: id === "ad" ? "friendly-man" : "calm-woman",
        resolution: source.resolution, textModelId: source.textModelId, imageModelId: source.imageModelId,
        videoModelId: source.videoModelId, animationModelId: source.animationModelId, speechModelId: source.speechModelId,
        shots: beats.map((beat, i) => newShortShot(
            id === "faceless" || beat === "offer" ? "image" : "video",
            id === "ad" ? [4, 6, 5][i]! : 6,
            { prompt: text(`${beat}View`), caption: text(`${beat}Line`), motion: beat === "offer" ? "none" : "zoom_in" },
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
        const role = roles[i % 2] ?? roles[0];
        const member = role?.reference;
        const subject = member ? `[@${member.name}]` : role?.name.trim();
        const prompt = [subject, shot.prompt.trim()].filter(Boolean).join(" — ");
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
