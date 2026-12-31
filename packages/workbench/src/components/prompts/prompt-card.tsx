import { ChevronRight, Copy, FileText, FolderPlus } from "lucide-react";
import { t } from "@workbench/lib/i18n";
import { useState } from "react";

import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { Skeleton } from "@workbench/components/ui/react-bits";

import type { Prompt } from "@workbench/services/api/prompts";

type PromptCardProps = {
    item: Prompt;
    onOpen: () => void;
    onCopy: () => void;
    onSave?: () => void;
    compact?: boolean;
};

export function PromptCard({ item, onOpen, onCopy, onSave, compact = false }: PromptCardProps) {
    const [imageState, setImageState] = useState<"loading" | "loaded" | "failed">("loading");
    const hasCover = item.coverUrl && imageState !== "failed";
    if (!compact) return (
        <article className="prompt-card overflow-hidden">
            <button type="button" aria-label={item.title} className="group block w-full cursor-pointer text-left focus-visible:outline-2 focus-visible:-outline-offset-2" onClick={onOpen}>
                {hasCover ? (
                    <span className={cn("relative block", imageState === "loading" && "aspect-[3/4]")}>
                        {imageState === "loading" && <Skeleton className="absolute inset-0 rounded-none" />}
                        <img src={item.coverUrl} alt="" className={cn("block h-auto w-full transition-opacity duration-300", imageState === "loading" && "opacity-0")} loading="lazy" onLoad={() => setImageState("loaded")} onError={() => setImageState("failed")} />
                    </span>
                ) : (
                    <span className="block bg-muted p-5 text-muted-foreground">
                        <FileText className="mb-2 size-5" />
                        <span className="line-clamp-5 [overflow-wrap:anywhere]">{item.prompt}</span>
                    </span>
                )}
                <span className="flex items-center gap-2 px-3 pt-3 pb-1 font-semibold group-hover:underline">
                    <span className="line-clamp-2 flex-1 [overflow-wrap:anywhere]">{item.title}</span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </span>
            </button>
            <div className="flex flex-wrap gap-1 px-1.5 pb-1.5 text-sm">
                <Button type="button" variant="ghost" className="min-h-10" onClick={onCopy}><Copy />{t("common:actions.copy")}</Button>
                {onSave && <Button type="button" variant="ghost" className="h-auto min-h-10 whitespace-normal" onClick={onSave}><FolderPlus />{t("workbench:promptsUi.saveAssetShort")}</Button>}
            </div>
        </article>
    );
    return (
        <article className="prompt-card group cursor-pointer overflow-hidden transition-transform duration-200 hover:-translate-y-1">
            <button type="button" aria-label={item.title} className="prompt-card-cover block cursor-pointer text-left" onClick={onOpen}>
                {hasCover ? <img src={item.coverUrl} alt={item.title} className="aspect-square w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" onError={() => setImageState("failed")} />
                    : <span className="grid aspect-square w-full place-items-center bg-stone-100 text-stone-400 dark:bg-stone-900 dark:text-stone-600"><FileText className="size-8" /></span>}
            </button>
            <button type="button" className="block w-full cursor-pointer text-left" onClick={onOpen}>
                <div className="px-3 py-2.5"><h2 className="line-clamp-1 text-sm font-semibold text-stone-950 dark:text-stone-100">{item.title}</h2></div>
            </button>
        </article>
    );
}
