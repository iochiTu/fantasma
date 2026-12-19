import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Check, Pencil, Trash2, X } from "lucide-react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { SpotlightCard } from "@workbench/components/ui/react-bits";
import type { CreateSession } from "@workbench/services/create/logs";

export function SessionCard({ session, selected, onToggle, onRename, onDelete }: {
    session: CreateSession;
    selected: boolean;
    onToggle: (id: string, selected: boolean) => void;
    onRename: (id: string, title: string) => Promise<boolean>;
    onDelete: (session: CreateSession) => void;
}) {
    const { t, i18n } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate();
    const [editing, setEditing] = useState(false);
    const [title, setTitle] = useState(session.title);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!editing) setTitle(session.title);
    }, [session.title, editing]);

    const open = () => { if (!editing) navigate(`/create?session=${encodeURIComponent(session.id)}`); };
    const startEditing = () => { setTitle(session.title || t("create.untitledSession")); setEditing(true); };
    const cancel = () => { setTitle(session.title); setEditing(false); };
    const save = async () => {
        if (saving) return;
        setSaving(true);
        if (await onRename(session.id, title)) setEditing(false);
        setSaving(false);
    };

    return <SpotlightCard className="group flex min-h-44 cursor-pointer flex-col justify-between rounded-2xl bg-[#f1eee8] p-5 transition-[transform,background-color] duration-200 hover:-translate-y-0.5 hover:bg-[#ebe6dc] dark:bg-white/5 dark:hover:bg-white/10" onClick={open}>
        <div className="flex items-start gap-3">
            <input
                type="checkbox"
                checked={selected}
                onClick={(event) => event.stopPropagation()}
                onChange={(event) => onToggle(session.id, event.target.checked)}
                className="mt-2 size-4 accent-stone-950 dark:accent-stone-100"
                aria-label={t("create.historyPage.select", { title: session.title || t("create.untitledSession") })}
            />
            <div className="min-w-0 flex-1">
                {editing ? <Input aria-label={t("sidebar.renameLabel")} value={title} autoFocus onClick={(event) => event.stopPropagation()} onChange={(event) => setTitle(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing) void save();
                        if (event.key === "Escape") cancel();
                    }} /> : <h2 className="truncate text-xl font-semibold">{session.title || t("create.untitledSession")}</h2>}
                <p className="mt-3 text-sm leading-6 text-stone-600 dark:text-stone-400">{t("create.historyPage.records", { count: session.count })}</p>
            </div>
        </div>
        <div className="mt-8 flex items-end justify-between gap-3">
            <p className="text-xs text-stone-500">{t("create.historyPage.updatedAt", { time: formatTime(session.updatedAt, i18n.language) })}</p>
            <div className="flex items-center gap-1" onClick={(event) => event.stopPropagation()}>
                {editing ? <>
                    <Button variant="ghost" size="icon-xs" disabled={saving || !title.trim()} onClick={() => void save()} aria-label={t("create.historyPage.saveName")}><Check className="size-4" /></Button>
                    <Button variant="ghost" size="icon-xs" disabled={saving} onClick={cancel} aria-label={t("create.historyPage.cancelRename")}><X className="size-4" /></Button>
                </> : <>
                    <Button variant="ghost" size="icon-xs" onClick={startEditing} aria-label={t("common:actions.rename")}><Pencil className="size-4" /></Button>
                    <Button variant="ghost" size="icon-xs" onClick={() => onDelete(session)} aria-label={t("common:actions.delete")}><Trash2 className="size-4" /></Button>
                </>}
            </div>
        </div>
    </SpotlightCard>;
}

function formatTime(value: number, locale: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(locale, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}
