import { type UIEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";

import { PromptMasonry } from "@workbench/components/prompts/prompt-masonry";
import { PromptSearch } from "@workbench/components/prompts/prompt-list-controls";
import { ListEmpty } from "@workbench/components/ui/list-empty";
import { FadeContent, Skeleton } from "@workbench/components/ui/react-bits";
import { usePromptList } from "@workbench/components/prompts/use-prompt-list";
import { PromptDetailDialog } from "@workbench/components/prompts/prompt-detail-dialog";
import { useCopyText } from "@workbench/hooks/use-copy-text";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ALL_PROMPTS_OPTION, type Prompt } from "@workbench/services/api/prompts";
import { stageCreateDraft } from "@workbench/services/create/draft";
import { savePromptAssets } from "@workbench/services/prompt-assets";
import { t } from "@workbench/lib/i18n";
import { useTranslation } from "react-i18next";

export default function PromptsPage() {
    useTranslation();
    const navigate = useNavigate();
    const [titleKeyword, setTitleKeyword] = useState("");
    const [selectedCategory, setSelectedCategory] = useState(ALL_PROMPTS_OPTION);
    const [selectedPrompt, setSelectedPrompt] = useState<Prompt | null>(null);
    const copyText = useCopyText();
    const { query, items: promptItems, categories: promptCategoryOptions, total: totalPrompts } = usePromptList({ keyword: titleKeyword, tags: [], category: selectedCategory });

    const filtered = titleKeyword.trim() || selectedCategory !== ALL_PROMPTS_OPTION;

    const savePromptAsset = async (item: Prompt) => {
        try {
            const result = await savePromptAssets(item);
            if (result.imageFailed) toast.warning(t("workbench:promptsUi.coverFailed"), workbenchMessageOptions.warning);
            else toast.success(t("workbench:promptsUi.savedToAssets"), workbenchMessageOptions.success);
        } catch (error) {
            console.error("[prompts] save asset", error);
            toast.error(t("workbench:assets.saveFailed"), workbenchMessageOptions.error);
        }
    };

    const handleListScroll = (event: UIEvent<HTMLDivElement>) => {
        const target = event.currentTarget;
        if (query.hasNextPage && !query.isError && !query.isFetchingNextPage && target.scrollTop + target.clientHeight >= target.scrollHeight - 160) void query.fetchNextPage();
    };

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
            <main className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-6 sm:px-6 lg:py-8" onScroll={handleListScroll}>
                <div className="mx-auto max-w-7xl">
                    <FadeContent y={6} duration={0.22} className="flex flex-wrap items-baseline gap-3">
                        <h1 className="studio-title">{t("workbench:nav.prompts")}</h1>
                        {query.data && <p className="text-sm text-muted-foreground">{t("workbench:promptsUi.total", { count: totalPrompts })}</p>}
                    </FadeContent>
                    <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">{t("workbench:promptsUi.hint")}</p>
                    <div className="mt-5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <div className="min-w-0 flex-[1_1_19rem]">
                                <PromptSearch value={titleKeyword} onChange={setTitleKeyword} placeholder={t("workbench:promptsUi.searchAll")} />
                            </div>
                            <Select value={selectedCategory} onValueChange={setSelectedCategory}>
                                <SelectTrigger className="h-10! w-full sm:w-56" aria-label={t("workbench:promptsUi.source")}><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    {promptCategoryOptions.map((option) => <SelectItem key={option} value={option}>{option === ALL_PROMPTS_OPTION ? t("workbench:promptsUi.allSources") : option}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        </div>
                        <section className="min-w-0">
                            {query.isLoading ? <div role="status" aria-label={t("workbench:sidePrompts.loading")} className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                                {(["aspect-[3/4]", "aspect-square", "aspect-[4/5]", "aspect-[3/4]", "aspect-[4/5]", "aspect-[3/4]", "aspect-square", "aspect-[4/5]"] as const).map((ratio, index) => (
                                    <Skeleton key={index} className={`${ratio} w-full rounded-xl`} />
                                ))}
                            </div> : <div className="mt-5">
                                <PromptMasonry items={promptItems} onOpen={setSelectedPrompt} onCopy={(item) => copyText(item.prompt, t("workbench:sidePrompts.copied"))} onSave={(item) => void savePromptAsset(item)} />
                                {!promptItems.length && !query.isError && <div className="py-12 text-center">
                                    <ListEmpty className="py-3" text={filtered ? t("workbench:sidePrompts.noMatch") : t("workbench:sidePrompts.none")} />
                                    {filtered && <Button variant="outline" onClick={() => { setTitleKeyword(""); setSelectedCategory(ALL_PROMPTS_OPTION); }}>{t("workbench:assets.clearFilters")}</Button>}
                                </div>}
                            </div>}
                            <div className="mt-6 text-center text-sm text-muted-foreground">
                                {query.isError ? <>
                                    <p role="alert" className="mb-3">{t("workbench:promptsUi.loadFailed")}</p>
                                    <Button variant="outline" disabled={query.isFetching} onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}>{t("common:actions.retry")}</Button>
                                </> : query.isFetchingNextPage ? t("common:status.loading") : query.hasNextPage ? (
                                    <Button variant="outline" onClick={() => void query.fetchNextPage()}>{t("workbench:promptsUi.more")}</Button>
                                ) : promptItems.length > 0 ? t("common:status.end") : null}
                            </div>
                        </section>
                    </div>
                </div>
            </main>

            <PromptDetailDialog prompt={selectedPrompt} onUse={(prompt) => {
                stageCreateDraft({ type: "image", prompt, files: [], submit: false });
                navigate("/create");
            }} onClose={() => setSelectedPrompt(null)} onCopy={(prompt) => copyText(prompt, t("workbench:sidePrompts.copied"))} onSaveAsset={savePromptAsset} />
        </div>
    );
}

