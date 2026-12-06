import { ArrowRight } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";

import { fetchPrompts, type Prompt } from "@infinite-canvas/workbench/services/api/prompts";
import { ImagePreviewGroup } from "@infinite-canvas/workbench/components/ui/image-preview-group";
import { workbenchMessageOptions } from "@infinite-canvas/workbench/components/ui/sonner";
import { navigationTools } from "@/navigation";

import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import "./home.css";
import { Trans, useTranslation } from "react-i18next";

function Highlighter({ action, color, children }: { action: "highlight" | "underline"; color: string; children?: ReactNode }) {
    return (
        <span className="relative inline-block px-1">
            {action === "highlight" ? (
                <span className="absolute inset-x-0 bottom-0 top-1 rounded-sm opacity-45" style={{ backgroundColor: color }} />
            ) : (
                <span className="absolute inset-x-0 bottom-0 h-1 rounded-full opacity-80" style={{ backgroundColor: color }} />
            )}
            <span className="relative font-medium text-stone-800 dark:text-stone-200">{children}</span>
        </span>
    );
}

export default function IndexPage() {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate();
    const [primaryTool] = navigationTools;
    const [promptShowcase, setPromptShowcase] = useState<Prompt[]>([]);
    const [previewIndex, setPreviewIndex] = useState(0);
    const [previewOpen, setPreviewOpen] = useState(false);

    useEffect(() => {
        let active = true;
        void fetchPrompts({ pageSize: 12 })
            .then((data) => { if (active) setPromptShowcase(data.items); })
            .catch((error) => {
                if (!active) return;
                console.error("[home] load prompts", error);
                toast.error(t("workbench:promptsUi.loadFailed"), workbenchMessageOptions.error);
            });
        return () => { active = false; };
    }, [i18n.language]);

    return (
        <main className="web-home relative h-full overflow-y-auto bg-background bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] [background-size:16px_16px] text-stone-950 dark:bg-[radial-gradient(rgba(245,245,244,.18)_1px,transparent_1px)] dark:text-stone-100">
            <section className="relative mx-auto min-h-full max-w-7xl overflow-hidden px-6">
                <div className="pointer-events-none absolute left-[15%] top-24 size-20 rounded-full border border-dashed border-stone-200 dark:border-stone-800" />
                <div className="pointer-events-none absolute right-[23%] top-[48%] size-20 rounded-full border border-dashed border-stone-200 dark:border-stone-800" />

                <div className="relative flex min-h-[620px] flex-col items-center justify-center pt-10 text-center">
                    <h1 className="ai-title-aurora max-w-5xl text-balance text-5xl font-semibold tracking-normal sm:text-7xl lg:text-8xl">{t("workbench:home.title")}</h1>
                    <p className="mt-8 max-w-3xl text-balance text-lg leading-8 text-stone-500 dark:text-stone-400">
                        <Trans t={t} i18nKey="workbench:home.intro" components={{ underline: <Highlighter action="underline" color="#FF9800" />, highlight: <Highlighter action="highlight" color="#87CEFA" /> }} />
                    </p>
                    <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
                        <Button type="button" size="lg" onClick={() => navigate(`/${primaryTool.slug}`)}>
                            {t("workbench:home.start")}<ArrowRight className="size-4" />
                        </Button>
                        <Button type="button" size="lg" variant="outline" onClick={() => navigate("/canvas")}>
                            {t("workbench:home.openCanvas")}
                        </Button>
                    </div>
                </div>

                <section className="relative mx-auto mb-20 max-w-6xl border-t border-stone-200 pt-12 dark:border-stone-800">
                    <div className="mb-8 grid gap-4 md:grid-cols-[1fr_auto_1fr] md:items-start">
                        <div />
                        <div className="max-w-2xl text-center">
                            <h2 className="text-3xl font-semibold text-stone-950 dark:text-stone-100">{t("workbench:home.keepTitle")}</h2>
                            <p className="mt-3 text-base leading-7 text-stone-500 dark:text-stone-400">{t("workbench:home.keepBody")}</p>
                        </div>
                        <Button type="button" size="sm" variant="link" onClick={() => navigate("/prompts")} className="justify-self-center md:justify-self-end">
                            {t("workbench:home.viewPrompts")}<ArrowRight className="size-4" />
                        </Button>
                    </div>
                    <div className="grid auto-rows-[210px] gap-4 md:grid-cols-4">
                        {promptShowcase.map((item, index) => (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                    setPreviewIndex(index);
                                    setPreviewOpen(true);
                                }}
                                className={cn(
                                    "group relative cursor-pointer overflow-hidden border border-stone-200 bg-stone-100 text-left dark:border-stone-800 dark:bg-stone-900",
                                    index === 0 && "md:col-span-2 md:row-span-2",
                                    index === 3 && "md:col-span-2",
                                )}
                            >
                                <img src={item.coverUrl} alt={item.title} className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/35 to-transparent p-4 text-white">
                                    <div className="mb-2 flex flex-wrap gap-1.5">
                                        {item.tags.slice(0, 2).map((tag) => (
                                            <span key={tag} className="home-prompt-tag">{tag}</span>
                                        ))}
                                    </div>
                                    <h3 className="text-sm font-medium">{item.title}</h3>
                                    <p className="mt-1 line-clamp-2 text-xs leading-5 text-white/75">{item.prompt}</p>
                                </div>
                            </button>
                        ))}
                    </div>
                </section>
            </section>
            <ImagePreviewGroup items={promptShowcase.map((item) => ({ src: item.coverUrl, alt: item.title }))}
                open={previewOpen} current={previewIndex} onChange={setPreviewIndex} onOpenChange={setPreviewOpen} />
        </main>
    );
}
