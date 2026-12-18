import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { storage } from "@workbench/services/storage/runtime";
import { BookmarkPlus, Library, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { ShortCharacter } from "../store";
import type { Question } from "./ask-dialog";
import { AssetImage } from "../../stories/media";

const libraryKey = "fantasmai:shorts:references";

export async function readReferenceLibrary() {
    return await storage.state.getItem<ShortCharacter[]>(libraryKey) ?? [];
}

/** Copies retain the library file IDs, never a project's shot selections. */
export function ReferenceLibrary({ cast, disabled, onCopy, onAsk }: {
    cast: ShortCharacter[];
    disabled: boolean;
    onCopy: (draft: ShortCharacter) => void;
    onAsk: (question: Question) => void;
}) {
    const { t } = useTranslation(["workbench", "common"]);
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [items, setItems] = useState<ShortCharacter[]>([]);
    const [pending, setPending] = useState(false);
    const [failed, setFailed] = useState(false);

    const read = async () => {
        setPending(true);
        try {
            setItems(await readReferenceLibrary());
            setFailed(false);
        } catch {
            setFailed(true);
        } finally {
            setPending(false);
        }
    };
    const write = async (next: ShortCharacter[]) => {
        setPending(true);
        try {
            await storage.state.setItem(libraryKey, next);
            setItems(next);
            setQuery("");
        } catch {
            toast.error(t("cloud.stories.saveFailed"), workbenchMessageOptions.error);
        } finally {
            setPending(false);
        }
    };
    const save = (member: ShortCharacter) => {
        const previous = items.find((item) => item.name.toLowerCase() === member.name.toLowerCase());
        const copy = { ...member, id: previous?.id ?? crypto.randomUUID(), allShots: false };
        const run = () => void write([copy, ...items.filter((item) => item.id !== previous?.id)]);
        if (!previous) return run();
        onAsk({
            title: t("cloud.shorts.library.replace", { name: member.name }),
            body: t("cloud.shorts.library.independent"),
            actions: [{ label: t("common:actions.save"), run }],
        });
    };
    const matches = items.filter((item) => [item.name, item.description, t(`cloud.shorts.library.${item.kind ?? "character"}`)]
        .join(" ").toLowerCase().includes(query.trim().toLowerCase()));

    return <Dialog open={open} onOpenChange={(show) => {
        setOpen(show);
        if (show) { setQuery(""); void read(); }
    }}>
        <DialogTrigger asChild>
            <Button type="button" size="sm" variant="outline" disabled={disabled || pending}>
                <Library aria-hidden />{t("cloud.shorts.library.title")}
            </Button>
        </DialogTrigger>
        <DialogContent className="workbench-dialog max-h-[90dvh] overflow-y-auto sm:max-w-xl">
            <DialogHeader>
                <DialogTitle>{t("cloud.shorts.library.title")}</DialogTitle>
                <DialogDescription>{t("cloud.shorts.library.independent")}</DialogDescription>
            </DialogHeader>
            {failed ? <Button onClick={() => void read()} disabled={pending}>{t("common:actions.retry")}</Button>
                : pending ? <p role="status">{t("common:status.loading")}</p> : <>
                {cast.length > 0 && <div className="flex flex-wrap gap-2 border-b border-border pb-4">
                    <h4 className="w-full text-xs font-medium text-muted-foreground">{t("cloud.shorts.library.saveFrom")}</h4>
                    {cast.map((member) => <Button key={member.id} type="button" size="sm" variant="outline" className="max-w-full"
                        onClick={() => save(member)}>
                        <BookmarkPlus aria-hidden /><span className="truncate">{member.name}</span>
                    </Button>)}
                </div>}
                <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
                    aria-label={t("cloud.shorts.library.search")} placeholder={t("cloud.shorts.library.search")} />
                {!matches.length && <p className="text-sm text-muted-foreground">{t("common:status.empty")}</p>}
                {matches.map((item) => <div key={item.id} className="flex items-center gap-2">
                    <AssetImage assetId={item.refAssetIds[0]} aspect="1:1" alt="" thumb className="size-14 shrink-0" />
                    <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{item.name}</p>
                        <p className="line-clamp-2 break-words text-xs text-muted-foreground">
                            {t(`cloud.shorts.library.${item.kind ?? "character"}`)} · {item.description || item.refAssetIds.length}
                        </p>
                    </div>
                    <Button type="button" variant="secondary" size="sm" onClick={() => {
                        setOpen(false);
                        onCopy({ ...item, id: crypto.randomUUID() });
                    }}><Plus aria-hidden />{t("common:actions.add")}</Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={t("cloud.shorts.library.delete", { name: item.name })}
                        onClick={() => onAsk({
                            title: t("cloud.shorts.library.delete", { name: item.name }),
                            body: t("cloud.shorts.library.independent"),
                            actions: [{ label: t("common:actions.delete"), run: () => void write(items.filter((row) => row.id !== item.id)) }],
                        })}><Trash2 aria-hidden /></Button>
                </div>)}
            </>}
        </DialogContent>
    </Dialog>;
}
