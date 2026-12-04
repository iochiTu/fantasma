import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Dialog } from "radix-ui";
import { Plus } from "lucide-react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useCreateSessionStore } from "@workbench/stores/use-create-session-store";
import { SessionCard } from "./components/session-card";

export default function CreateHistoryPage() {
    const { t } = useTranslation(["workbench", "common"]);
    const navigate = useNavigate();
    const sessions = useCreateSessionStore((state) => state.sessions);
    const hydrated = useCreateSessionStore((state) => state.hydrated);
    const renameSession = useCreateSessionStore((state) => state.renameSession);
    const removeSessions = useCreateSessionStore((state) => state.removeSessions);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [deleteIds, setDeleteIds] = useState<string[]>([]);
    const [removing, setRemoving] = useState(false);
    const target = sessions.find((session) => session.id === deleteIds[0]);

    useEffect(() => { void useCreateSessionStore.getState().load(); }, []);

    const rename = async (id: string, title: string) => {
        try {
            await renameSession(id, title);
            toast.success(t("sidebar.renamed"), workbenchMessageOptions.success);
            return true;
        } catch (error) {
            console.error("[create-history] rename", error);
            toast.error(t("sidebar.renameFailed"), workbenchMessageOptions.error);
            return false;
        }
    };
    const toggleSelected = (id: string, selected: boolean) => setSelectedIds((current) => selected ? [...new Set([...current, id])] : current.filter((item) => item !== id));
    const closeDelete = () => { if (!removing) setDeleteIds([]); };
    const confirmRemove = async () => {
        if (!deleteIds.length || removing) return;
        const ids = deleteIds;
        setRemoving(true);
        try {
            await removeSessions(ids);
            setSelectedIds((current) => current.filter((id) => !ids.includes(id)));
            setDeleteIds([]);
            toast.success(ids.length > 1 ? t("create.historyPage.deletedMany", { count: ids.length }) : t("sidebar.deleted"), workbenchMessageOptions.success);
        } catch (error) {
            console.error("[create-history] remove", error);
            toast.error(t("create.historyPage.deleteFailed"), workbenchMessageOptions.error);
        } finally {
            setRemoving(false);
        }
    };

    return <main className="h-full overflow-y-auto bg-background text-foreground">
        <div className="mx-auto w-full max-w-6xl px-6 py-10">
            <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
                <div>
                    <p className="text-xs text-muted-foreground">{t("nav.create")}</p>
                    <h1 className="mt-2 text-2xl font-semibold tracking-tight">{t("create.historyPage.title")}</h1>
                    <p className="mt-2 text-sm text-muted-foreground">{hydrated ? t("create.historyPage.count", { count: sessions.length }) : t("create.historyPage.loading")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {selectedIds.length ? <Button type="button" size="sm" variant="outline" onClick={() => setDeleteIds(selectedIds)}>{t("create.historyPage.deleteSelected")}</Button> : null}
                    {sessions.length ? <Button type="button" size="sm" variant="outline" onClick={() => setDeleteIds(sessions.map((session) => session.id))}>{t("create.historyPage.deleteAll")}</Button> : null}
                    <Button type="button" size="sm" onClick={() => navigate("/")}><Plus className="size-4" />{t("create.newSession")}</Button>
                </div>
            </header>
            {hydrated && sessions.length ? <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {sessions.map((session) => <SessionCard key={session.id} session={session} selected={selectedIds.includes(session.id)} onToggle={toggleSelected} onRename={rename} onDelete={(item) => setDeleteIds([item.id])} />)}
            </div> : hydrated ? <div className="mt-6 rounded-xl border border-dashed border-border px-6 py-16 text-center text-sm text-muted-foreground">{t("create.historyPage.empty")}</div> : null}
        </div>
        <Dialog.Root open={deleteIds.length > 0} onOpenChange={(open) => { if (!open) closeDelete(); }}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[1100] bg-black/45" />
                <Dialog.Content className="fixed left-1/2 top-1/2 z-[1100] w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-popover p-5 text-popover-foreground shadow-xl outline-none">
                    <Dialog.Title className="text-base font-semibold">{t("sidebar.deleteTitle")}</Dialog.Title>
                    <Dialog.Description className="mt-2 text-sm text-muted-foreground">{deleteIds.length > 1 ? t("create.historyPage.deleteManyDescription", { count: deleteIds.length }) : t("sidebar.deleteDescription", { title: target?.title || t("create.untitledSession") })}</Dialog.Description>
                    <footer className="mt-5 flex justify-end gap-2">
                        <Button type="button" variant="outline" disabled={removing} onClick={closeDelete}>{t("common:actions.cancel")}</Button>
                        <Button type="button" variant="destructive" disabled={removing} aria-busy={removing} onClick={() => void confirmRemove()}>{removing ? t("common:actions.deleting") : t("common:actions.confirmDelete")}</Button>
                    </footer>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    </main>;
}
