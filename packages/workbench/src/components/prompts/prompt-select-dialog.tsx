import { SlidersHorizontal, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { type UIEvent, useEffect, useRef, useState } from "react";
import { Dialog } from "radix-ui";
import { toast } from "sonner";

import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { ALL_PROMPTS_OPTION, type Prompt } from "@workbench/services/api/prompts";
import { useCopyText } from "@workbench/hooks/use-copy-text";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { PromptCard } from "./prompt-card";
import { PromptDetailDialog } from "./prompt-detail-dialog";
import { PromptFilters, PromptLoading, PromptSearch } from "./prompt-list-controls";
import { ListEmpty } from "@workbench/components/ui/list-empty";
import { usePromptList } from "./use-prompt-list";

export function PromptSelectDialog({ open, onOpenChange, onSelect }: { open: boolean; onOpenChange: (open: boolean) => void; onSelect: (prompt: string) => void }) {
    const { t } = useTranslation(["workbench", "common"]);
    const trigger = useRef<HTMLElement | null>(null);
    const filterPane = useRef<HTMLElement>(null);
    const resultPane = useRef<HTMLDivElement>(null);
    const scroll = useRef({ filters: 0, results: 0 });
    const [keyword, setKeyword] = useState("");
    const [filtersOpen, setFiltersOpen] = useState(false);
    const [detail, setDetail] = useState<Prompt | null>(null);
    const copyText = useCopyText();
    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [selectedCategory, setSelectedCategory] = useState(ALL_PROMPTS_OPTION);
    const { query, items, tags: promptTags, categories: promptCategories } = usePromptList({ keyword, tags: selectedTags, category: selectedCategory, enabled: open });
    const selectPrompt = (prompt: string) => {
        if (!open) return;
        setDetail(null);
        onSelect(prompt);
        onOpenChange(false);
    };

    useEffect(() => {
        if (open && query.isError) {
            console.error("[prompt-picker] load prompts", query.error);
            toast.error(t("promptsUi.loadFailed"), workbenchMessageOptions.error);
        }
    }, [open, query.error, query.isError]);

    const handleListScroll = (event: UIEvent<HTMLDivElement>) => {
        const target = event.currentTarget;
        scroll.current.results = target.scrollTop;
        if (open && query.hasNextPage && !query.isFetchingNextPage && target.scrollTop + target.clientHeight >= target.scrollHeight - 160) void query.fetchNextPage();
    };

    return (
        <Dialog.Root open={open} onOpenChange={onOpenChange}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[1000] bg-black/45 duration-300 motion-safe:data-open:animate-in motion-safe:data-open:fade-in-0 motion-safe:data-closed:animate-out motion-safe:data-closed:fade-out-0" />
                <Dialog.Content aria-describedby={undefined} data-canvas-no-zoom
                    className="workbench-dialog fixed top-1/2 left-1/2 z-[1000] w-[calc(100%_-_16px)] max-w-[880px] max-sm:p-3 -translate-x-1/2 -translate-y-1/2 rounded-[8px] bg-(--workbench-elevated-panel) px-6 py-5 text-(--workbench-elevated-text) outline-none duration-300 motion-safe:data-open:animate-in motion-safe:data-open:fade-in-0 motion-safe:data-open:zoom-in-95 motion-safe:data-closed:animate-out motion-safe:data-closed:fade-out-0 motion-safe:data-closed:zoom-out-95"
                    onOpenAutoFocus={() => {
                        trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                        if (filterPane.current) filterPane.current.scrollTop = scroll.current.filters;
                        if (resultPane.current) resultPane.current.scrollTop = scroll.current.results;
                    }}
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();
                        if (trigger.current?.isConnected && (document.activeElement === document.body || event.currentTarget instanceof HTMLElement && event.currentTarget.contains(document.activeElement))) {
                            trigger.current.focus({ preventScroll: true });
                        }
                    }}>
                    <Dialog.Close aria-label={t("common:actions.close")} className="absolute right-3 top-3 grid size-10 cursor-pointer place-items-center rounded text-current/50 transition hover:bg-muted hover:text-current">
                        <X aria-hidden className="size-5" />
                    </Dialog.Close>
                    <Dialog.Title className="mb-3 pr-8 text-base font-semibold leading-6">{t("nav.prompts")}</Dialog.Title>
                    <div className="flex h-[min(72dvh,calc(100dvh-7rem))] min-h-0 flex-col gap-3 sm:grid sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-5" onWheelCapture={(event) => event.stopPropagation()}>
                        <Button variant="outline" aria-expanded={filtersOpen} className="min-h-10 sm:hidden" onClick={() => setFiltersOpen(!filtersOpen)}>
                            <SlidersHorizontal />{t("promptsUi.filters")}
                        </Button>
                        <aside ref={filterPane} onScroll={(event) => { scroll.current.filters = event.currentTarget.scrollTop; }} className={`thin-scrollbar min-h-0 overflow-y-auto border-border pr-2 max-sm:max-h-[25dvh] sm:border-r sm:pr-4 ${filtersOpen ? "" : "max-sm:hidden"}`}>
                            <PromptFilters className="space-y-5" categories={promptCategories} tags={promptTags} selectedCategory={selectedCategory} selectedTags={selectedTags}
                                onCategoryChange={setSelectedCategory} onTagsChange={setSelectedTags} />
                        </aside>
                        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
                            <PromptSearch value={keyword} onChange={setKeyword} placeholder={t("promptsUi.searchAll")} />
                            <div ref={resultPane} className="thin-scrollbar mt-4 min-h-0 flex-1 overflow-y-auto pr-2" onScroll={handleListScroll}>
                                {query.isLoading && <PromptLoading className="h-40" />}
                                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
                                    {items.map((item) => <PromptCard key={`${item.sourceId}:${item.id}`} item={item} onOpen={() => setDetail(item)} compact />)}
                                </div>
                                {query.isError ? <Button variant="outline" onClick={() => void query.refetch()}>{t("common:actions.retry")}</Button> : !query.isLoading && !items.length && <div className="text-center">
                                    <ListEmpty className="py-4" text={t("sidePrompts.noMatch")} />
                                    <Button variant="outline" className="whitespace-normal" onClick={() => { setKeyword(""); setSelectedCategory(ALL_PROMPTS_OPTION); setSelectedTags([]); }}>{t("assets.clearFilters")}</Button>
                                </div>}
                                {query.isFetchingNextPage && <PromptLoading className="py-4" small />}
                            </div>
                        </section>
                    </div>
                    <PromptDetailDialog prompt={detail} onClose={() => setDetail(null)} onUse={selectPrompt} onCopy={(text) => copyText(text, t("sidePrompts.copied"))} />
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}
