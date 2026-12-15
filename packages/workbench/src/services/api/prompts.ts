import { appDatabase } from "@workbench/utils/indexed-db";
import localforage from "localforage";
import { formatDate } from "@fantasmai/i18n";
import { currentLocale, t } from "@workbench/lib/i18n";

import { runPromptSource, type RawPrompt } from "./prompt-source-runtime";
import { usePromptSourceStore } from "@workbench/stores/use-prompt-source-store";

import type { PromptSource } from "./prompt-source-presets";

export type Prompt = RawPrompt & {
    sourceId: string;
    category: string;
    githubUrl: string;
};

export const ALL_PROMPTS_OPTION = "all";

export type PromptListResponse = {
    items: Prompt[];
    tags: string[];
    categories: string[];
    total: number;
};

export type PromptSourceStatus = {
    sourceId: string;
    count: number;
    lastSuccessAt: string;
    lastError: string;
};

export type PromptSourceRefreshResult = PromptSourceStatus & {
    sourceName: string;
    success: boolean;
};

export type PromptSourceRefreshSummary = {
    results: PromptSourceRefreshResult[];
    total: number;
    successCount: number;
    failureCount: number;
};

type SourceCache = PromptSourceStatus & {
    items: Prompt[];
    fetchedAt: number;
    signature: string;
};

const cacheTtlMs = 1000 * 60 * 60;
const refreshFailure = t("workbench:promptSources.refreshFailed");
const promptCacheStore = localforage.createInstance({ name: appDatabase, storeName: "prompt_cache" });
const loadingSources = new Map<PromptSource, Promise<PromptSourceRefreshResult | null>>();
let refreshQueue = Promise.resolve();

function enabledSources() {
    return usePromptSourceStore.getState().sources.filter((source) => source.enabled);
}

function cacheKey(sourceId: string) {
    return `prompt-source:${sourceId}`;
}

function sourceSignature(source: PromptSource) {
    return JSON.stringify([source.name, source.url, source.homepage]);
}

function withSourceMeta(source: PromptSource, items: RawPrompt[]): Prompt[] {
    return items.map((item) => ({
        ...item,
        description: item.description || "",
        referenceImageUrls: Array.isArray(item.referenceImageUrls) ? item.referenceImageUrls : [],
        sourceId: source.id,
        category: source.name,
        githubUrl: item.sourceUrl || source.homepage,
    }));
}

const CJK_TEXT = /[\u3400-\u9fff\uf900-\ufaff]/;

type PromptTranslations = { titles: Record<string, string>; terms: Record<string, string> };

const translationFiles: Record<string, () => Promise<{ default: PromptTranslations }>> = {
    en: () => import("./prompt-translations/en.json"),
    es: () => import("./prompt-translations/es.json"),
    "pt-BR": () => import("./prompt-translations/pt-BR.json"),
    // No Japanese labels yet: show the English ones rather than dropping every prompt that has Chinese labels.
    ja: () => import("./prompt-translations/en.json"),
};
const loadedTranslations = new Map<string, Promise<PromptTranslations | null>>();

function promptTranslations(locale: string) {
    let loading = loadedTranslations.get(locale);
    if (!loading) {
        const load = translationFiles[locale];
        loading = load ? load().then((module) => module.default, () => null) : Promise.resolve(null);
        loadedTranslations.set(locale, loading);
    }
    return loading;
}

/** Translates a label made of comma-separated terms; Chinese terms with no translation (such as author names) are dropped. */
function translateTerms(text: string, terms: Record<string, string>) {
    const parts = text.split(/\s*,\s*/).map((part) => terms[part] ?? part).filter((part) => part && !CJK_TEXT.test(part));
    return [...new Set(parts)].join(", ");
}

function translateLabels(item: Prompt, { titles, terms }: PromptTranslations): Prompt {
    if (!CJK_TEXT.test([item.title, item.description, ...item.tags].join("\n"))) return item;
    return {
        ...item,
        title: titles[item.title] ?? item.title,
        description: terms[item.description] ?? translateTerms(item.description, terms),
        tags: [...new Set(item.tags.map((tag) => terms[tag] ?? tag).filter((tag) => !CJK_TEXT.test(tag)))],
    };
}

/**
 * The built-in sources are third-party collections written mostly in Chinese. Outside Chinese, translate the labels
 * of their prompts that are written in another language (`prompt-translations/`), then show only the prompts left
 * with no Chinese text. Sources the user added are shown as they are.
 */
async function inUserLanguage(source: PromptSource, items: Prompt[]): Promise<Prompt[]> {
    const locale = currentLocale();
    if (!source.builtIn || locale === "zh-CN") return items;
    const translations = await promptTranslations(locale);
    const labeled = translations ? items.map((item) => (CJK_TEXT.test(item.prompt) ? item : translateLabels(item, translations))) : items;
    return labeled.filter((item) => !CJK_TEXT.test([item.title, item.prompt, item.description, ...item.tags].join("\n")));
}

async function readSourceCache(source: PromptSource) {
    const cache = await promptCacheStore.getItem<SourceCache>(cacheKey(source.id));
    return cache?.signature === sourceSignature(source) ? cache : null;
}

async function refreshSourceRecord(source: PromptSource): Promise<PromptSourceRefreshResult | null> {
    if (!usePromptSourceStore.getState().sources.includes(source)) return null;
    const request = new AbortController();
    const unsubscribe = usePromptSourceStore.subscribe(({ sources }) => {
        if (!sources.includes(source)) request.abort();
    });
    try {
        const previous = await readSourceCache(source);
        if (request.signal.aborted) return null;
        let items: Prompt[];
        let fetchedAt: number;
        let lastSuccessAt: string;
        let lastError = "";
        try {
            items = withSourceMeta(source, await runPromptSource(source, { signal: request.signal }));
            fetchedAt = Date.now();
            lastSuccessAt = new Date(fetchedAt).toISOString();
        } catch (error) {
            if (request.signal.aborted) return null;
            console.error("[prompts] refresh source", error);
            items = previous?.items ?? [];
            fetchedAt = previous?.fetchedAt ?? 0;
            lastSuccessAt = previous?.lastSuccessAt ?? "";
            lastError = refreshFailure;
        }
        if (request.signal.aborted) return null;
        const cache: SourceCache = { sourceId: source.id, items, count: items.length, lastSuccessAt, fetchedAt, lastError, signature: sourceSignature(source) };
        await promptCacheStore.setItem(cacheKey(source.id), cache);
        return request.signal.aborted ? null : { sourceId: source.id, sourceName: source.name, count: items.length, lastSuccessAt, lastError, success: !lastError };
    } finally {
        unsubscribe();
    }
}

function getOrStartRefresh(source: PromptSource) {
    const current = loadingSources.get(source);
    if (current) return current;
    // 手动刷新、定时刷新和缓存更新共用队列，为本地数据与画布连接留出通道。
    const loading = refreshQueue.then(() => refreshSourceRecord(source)).finally(() => loadingSources.delete(source));
    refreshQueue = loading.then(() => undefined, () => undefined);
    loadingSources.set(source, loading);
    return loading;
}

async function getSourcePrompts(source: PromptSource): Promise<Prompt[]> {
    const cached = await readSourceCache(source);
    if (!usePromptSourceStore.getState().sources.includes(source)) return [];
    if (cached) {
        const stale = Date.now() - cached.fetchedAt >= cacheTtlMs;
        if (stale) void getOrStartRefresh(source).catch(() => undefined);
        return inUserLanguage(source, withSourceMeta(source, cached.items));
    }
    const result = await getOrStartRefresh(source);
    if (!result) return [];
    if (!result.success) throw new Error(result.lastError);
    const latest = await readSourceCache(source);
    return usePromptSourceStore.getState().sources.includes(source) ? inUserLanguage(source, withSourceMeta(source, latest?.items ?? [])) : [];
}

async function getAllPrompts(): Promise<Prompt[]> {
    const settled = await Promise.all(
        enabledSources().map(async (source) => {
            try {
                return await getSourcePrompts(source);
            } catch {
                return [];
            }
        }),
    );
    return settled.flat();
}

export async function fetchPrompts({ keyword = "", tag = [], category = ALL_PROMPTS_OPTION, page = 1, pageSize = 20 }: { keyword?: string; tag?: string[]; category?: string; page?: number; pageSize?: number } = {}) {
    const items = await getAllPrompts();
    const normalizedKeyword = keyword.trim().toLowerCase();
    const normalizedPage = Math.max(1, page);
    const normalizedPageSize = Math.max(1, Math.min(100, pageSize));
    const withoutTagFilter = filterPrompts(items, { keyword: normalizedKeyword, category, tags: [] });
    const filtered = filterPrompts(items, { keyword: normalizedKeyword, category, tags: tag });
    // A built-in source with nothing in the user's language would only show an empty list.
    const categories = enabledSources().filter((source) => !source.builtIn || items.some((item) => item.sourceId === source.id)).map((source) => source.name);

    return {
        items: filtered.slice((normalizedPage - 1) * normalizedPageSize, normalizedPage * normalizedPageSize),
        tags: collectTags(withoutTagFilter),
        categories,
        total: filtered.length,
    };
}

export async function fetchSourcePrompts(sourceId: string): Promise<Prompt[]> {
    const source = usePromptSourceStore.getState().sources.find((item) => item.id === sourceId);
    if (!source) throw new Error(t("workbench:promptSources.missing"));
    return getSourcePrompts(source);
}

export async function refreshSource(sourceId: string): Promise<PromptSourceRefreshResult> {
    const source = usePromptSourceStore.getState().sources.find((item) => item.id === sourceId);
    if (!source) throw new Error(t("workbench:promptSources.missing"));
    const result = await getOrStartRefresh(source);
    if (!result) throw new Error(t("workbench:promptSources.changed"));
    if (!result.success) throw new Error(result.lastError);
    return result;
}

export async function refreshAllSources(): Promise<PromptSourceRefreshSummary> {
    const results = await Promise.all(enabledSources().map(getOrStartRefresh));
    return summarizeRefresh(results);
}

export async function refreshDueSources(maxAgeMs: number): Promise<PromptSourceRefreshSummary> {
    const sources = await Promise.all(
        enabledSources().map(async (source) => {
            const cached = await readSourceCache(source);
            const lastSuccess = cached?.lastSuccessAt ? new Date(cached.lastSuccessAt).getTime() : 0;
            return !lastSuccess || Boolean(cached?.lastError) || Date.now() - lastSuccess >= maxAgeMs ? source : null;
        }),
    );
    const results = await Promise.all(sources.filter((source): source is PromptSource => Boolean(source)).map(getOrStartRefresh));
    return summarizeRefresh(results);
}

export async function fetchPromptSourceStatuses(): Promise<Record<string, PromptSourceStatus>> {
    const entries = await Promise.all(
        usePromptSourceStore.getState().sources.map(async (source) => {
            const cache = await readSourceCache(source);
            return [source.id, { sourceId: source.id, count: cache?.items?.length || 0, lastSuccessAt: cache?.lastSuccessAt || "", lastError: cache?.lastError ? refreshFailure : "" }] as const;
        }),
    );
    return Object.fromEntries(entries);
}

function summarizeRefresh(completed: (PromptSourceRefreshResult | null)[]): PromptSourceRefreshSummary {
    const results = completed.filter((result) => result !== null);
    return {
        results,
        total: results.reduce((total, item) => total + item.count, 0),
        successCount: results.filter((item) => item.success).length,
        failureCount: results.filter((item) => !item.success).length,
    };
}

function filterPrompts(items: Prompt[], options: { keyword: string; category: string; tags: string[] }) {
    return items.filter((item) => {
        if (isActiveOption(options.category) && item.category !== options.category) return false;
        if (options.tags.length && !options.tags.some((tag) => item.tags.includes(tag))) return false;
        if (!options.keyword) return true;
        return [item.title, item.prompt, item.description, item.category, ...item.tags].join(" ").toLowerCase().includes(options.keyword);
    });
}

function collectTags(items: Prompt[]) {
    return Array.from(new Set(items.flatMap((item) => item.tags).filter(Boolean)));
}

function isActiveOption(value: string) {
    return value && value !== ALL_PROMPTS_OPTION && value !== "all";
}

export function formatPromptDate(value: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : formatDate(currentLocale(), date, { dateStyle: "medium" });
}
