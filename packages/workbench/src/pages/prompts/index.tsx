import { type UIEvent, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { PromptMasonry } from "@workbench/components/prompts/prompt-masonry";
import { FilterGroup, PromptSearch } from "@workbench/components/prompts/prompt-list-controls";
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

    useEffect(() => {
        if (query.isError) {
            console.error("[prompts] load list", query.error);
            toast.error(t("workbench:promptsUi.loadFailed"), workbenchMessageOptions.error);
        }
    }, [query.error, query.isError]);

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
        if (query.hasNextPage && !query.isFetchingNextPage && target.scrollTop + target.clientHeight >= target.scrollHeight - 160) void query.fetchNextPage();
    };

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
            <main className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-6 sm:px-6 lg:py-8" onScroll={handleListScroll}>
                <div className="mx-auto max-w-7xl">
                    <FadeContent y={6} duration={0.22} className="flex flex-wrap items-baseline gap-3">
                        <h1 className="text-2xl font-semibold tracking-tight">{t("workbench:promptsUi.centerTitle")}</h1>
                        <p className="mt-1 text-sm text-muted-foreground">{t("workbench:promptsUi.total", { count: totalPrompts })}</p>
                    </FadeContent>
                    <div className="mt-6 min-w-0">
                        <PromptSearch value={titleKeyword} onChange={setTitleKeyword} placeholder={t("workbench:promptsUi.searchAll")} />
                        <div className="mt-4"><FilterGroup label={t("workbench:promptsUi.category")} options={promptCategoryOptions} selected={[selectedCategory]} onChange={setSelectedCategory} /></div>
                        <section className="min-w-0">
                            {query.isLoading ? <div role="status" aria-label={t("workbench:sidePrompts.loading")} className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                                {(["aspect-[3/4]", "aspect-square", "aspect-[4/5]", "aspect-[3/4]", "aspect-[4/5]", "aspect-[3/4]", "aspect-square", "aspect-[4/5]"] as const).map((ratio, index) => (
                                    <Skeleton key={index} className={`${ratio} w-full rounded-xl`} />
                                ))}
                            </div> : <div className="mt-5">
                                <PromptMasonry items={promptItems} onOpen={setSelectedPrompt} onCopy={(item) => copyText(item.prompt, t("workbench:sidePrompts.copied"))} onSave={(item) => void savePromptAsset(item)} />
                                {!promptItems.length && <ListEmpty className="py-16" text={t("workbench:sidePrompts.noMatch")} />}
                            </div>}
                            <div className="mt-6 text-center text-xs text-muted-foreground">{query.isFetchingNextPage ? t("common:status.loading") : query.hasNextPage ? t("common:status.loadMore") : promptItems.length > 0 ? t("common:status.end") : null}</div>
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

