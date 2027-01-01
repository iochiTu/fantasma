import { Copy, FilePenLine, FolderPlus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCallback, useRef, useState } from "react";
import { Dialog } from "radix-ui";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";

import { formatPromptDate, type Prompt } from "@workbench/services/api/prompts";

type PromptDetailDialogProps = {
    prompt: Prompt | null;
    onClose: () => void;
    onUse?: (text: string) => void;
    onCopy: (prompt: string) => void;
    onSaveAsset?: (prompt: Prompt) => void;
    container?: HTMLElement | null;
};

export function PromptDetailDialog({ prompt: selected, onClose, onCopy, onUse, onSaveAsset, container: parent }: PromptDetailDialogProps) {
    const { t } = useTranslation(["workbench", "common"]);
    const [closing, setClosing] = useState<{ prompt: Prompt; container?: HTMLElement | null } | null>(null);
    const prompt = selected ?? closing?.prompt;
    const container = selected ? parent : closing?.container;
    const trigger = useRef<HTMLElement | null>(null);
    const scrollTop = useRef(0);
    const restoreScroll = useCallback((element: HTMLDivElement | null) => {
        if (element) element.scrollTop = scrollTop.current;
    }, []);
    const layer = { zIndex: container ? 1200 : 1000 };
    return (
        <Dialog.Root open={Boolean(selected)} onOpenChange={(open) => {
            if (open || !selected) return;
            setClosing({ prompt: selected, container: parent });
            onClose();
        }}>
            {prompt && <Dialog.Portal container={container}>
                <Dialog.Overlay className="fixed inset-0 bg-black/45 duration-300 motion-safe:data-open:animate-in motion-safe:data-open:fade-in-0 motion-safe:data-closed:animate-out motion-safe:data-closed:fade-out-0" style={layer} />
                <Dialog.Content aria-describedby={undefined} style={layer}
                    className="workbench-dialog prompt-detail fixed top-1/2 left-1/2 w-[calc(100%_-_16px)] flex max-h-[calc(100dvh-1rem)] max-w-[720px] flex-col overflow-hidden max-sm:p-4 -translate-x-1/2 -translate-y-1/2 rounded-[8px] bg-(--workbench-elevated-panel) px-6 py-5 text-(--workbench-elevated-text) outline-none duration-300 motion-safe:data-open:animate-in motion-safe:data-open:fade-in-0 motion-safe:data-open:zoom-in-95 motion-safe:data-closed:animate-out motion-safe:data-closed:fade-out-0 motion-safe:data-closed:zoom-out-95"
                    onOpenAutoFocus={() => {
                        trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                    }}
                    onEscapeKeyDown={(event) => event.stopPropagation()}
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();
                        setClosing(null);
                        if (trigger.current?.isConnected && (document.activeElement === document.body || document.activeElement === container || event.currentTarget instanceof HTMLElement && event.currentTarget.contains(document.activeElement))) {
                            trigger.current.focus({ preventScroll: true });
                        }
                    }}>
                    <Dialog.Close aria-label={t("common:actions.close")} className="absolute right-2 top-2 grid size-10 cursor-pointer place-items-center rounded text-current/50 transition hover:bg-muted hover:text-current">
                        <X aria-hidden className="size-5" />
                    </Dialog.Close>
                    <Dialog.Title className="mb-2 line-clamp-2 shrink-0 pr-9 [overflow-wrap:anywhere] text-base font-semibold leading-6">{prompt.title}</Dialog.Title>
                    <div className="flex h-[calc(85dvh_-_55px)] min-h-0 flex-col overflow-hidden">
                        <div ref={restoreScroll} onScroll={(event) => { scrollTop.current = event.currentTarget.scrollTop; }} role="region" aria-label={t("promptsUi.content")} tabIndex={0}
                            className="min-h-0 min-w-0 flex-1 overflow-y-auto border-y border-border py-3 pr-1 [overflow-wrap:anywhere]">
                            <div className="space-y-3 pb-3">
                                {prompt.coverUrl && <img src={prompt.coverUrl} alt={prompt.title} className="max-h-[30dvh] w-full rounded-lg bg-muted object-contain" onError={(event) => { event.currentTarget.hidden = true; }} />}
                                {prompt.referenceImageUrls.length > 1 && <div className="grid grid-cols-6 gap-2">
                                    {prompt.referenceImageUrls.filter((url) => url !== prompt.coverUrl).slice(0, 6).map((url) => (
                                        <img key={url} src={url} alt="" className="aspect-square w-full rounded-md object-cover" loading="lazy" />
                                    ))}
                                </div>}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                {prompt.tags.map((tag) => <span key={tag} className="prompt-detail-tag">{tag}</span>)}
                            </div>
                            {prompt.description && <p className="mt-4 text-sm leading-6 text-muted-foreground">{prompt.description}</p>}
                            {prompt.preview && <pre className="mt-4 whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs leading-5 text-muted-foreground">{prompt.preview}</pre>}
                            <p className="mt-4 whitespace-pre-wrap text-sm leading-7 text-foreground">{prompt.prompt}</p>
                            {(prompt.createdAt || prompt.updatedAt) && <div className="mt-4 text-xs text-muted-foreground">
                                {prompt.createdAt && t("promptsUi.created", { date: formatPromptDate(prompt.createdAt) })}
                                {prompt.createdAt && prompt.updatedAt && " · "}
                                {prompt.updatedAt && t("promptsUi.updated", { date: formatPromptDate(prompt.updatedAt) })}
                            </div>}
                        </div>
                        <div className="flex max-h-[35dvh] shrink-0 flex-wrap gap-2 overflow-y-auto pt-3 pb-1 text-sm [&_button]:h-auto [&_button]:min-h-10 [&_button]:whitespace-normal max-sm:[&_button]:grow">
                            {onUse && <Button size="sm" type="button" onClick={() => onUse(prompt.prompt)}><FilePenLine className="size-4" />{t("promptsUi.use")}</Button>}
                            <Button size="sm" type="button" variant={onUse ? "outline" : "default"} onClick={() => onCopy(prompt.prompt)}><Copy className="size-4" />{t("promptsUi.copy")}</Button>
                            {onSaveAsset && <Button type="button" size="sm" variant="outline" onClick={() => onSaveAsset(prompt)}><FolderPlus className="size-4" />{t("promptsUi.saveAssetShort")}</Button>}
                        </div>
                    </div>
                </Dialog.Content>
            </Dialog.Portal>}
        </Dialog.Root>
    );
}
