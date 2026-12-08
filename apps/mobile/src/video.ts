import type { ModelCatalogEntry } from "@fantasmai/contracts";

/** Video model options as the phone screens show them. */

const FALLBACK_SECONDS = [5, 10];

export function durationsOf(model: ModelCatalogEntry): number[] {
    return model.durationsSec?.length ? model.durationsSec : FALLBACK_SECONDS;
}

export function resolutionsOf(model: ModelCatalogEntry): string[] {
    if (model.resolutions?.length) return model.resolutions;
    return model.pricing.unit === "second" ? Object.keys(model.pricing.creditsByResolution) : [];
}

/** "768p" stays as it is; "2k" reads better as "2K". */
export function resolutionLabel(value: string): string {
    return value.replace(/k$/, "K");
}
