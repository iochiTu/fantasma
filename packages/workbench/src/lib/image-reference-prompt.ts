import type { ReferenceImage } from "@workbench/types/image";
import { t } from "@workbench/lib/i18n";

export function imageReferenceLabel(index: number) {
    return t("workbench:nodeReferences.labels.image", { number: index + 1 });
}

export function buildImageReferencePromptText(prompt: string, references: ReferenceImage[]) {
    if (!references.length) return prompt;
    const labels = references.map((_, index) => imageReferenceLabel(index));
    // Instructions for the model stay in English; the labels match what the user sees in the prompt.
    return `Reference images, in order: ${labels.map((label) => `"${label}"`).join(", ")}. Use these labels to resolve image references in the prompt.\n\n${prompt}`;
}
