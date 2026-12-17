import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@infinite-canvas/plugin-sdk/ui/alert-dialog";
import { useTranslation } from "react-i18next";

/** A question asked before the user's own work is replaced. Canceling does nothing. */
export type Question = { title: string; body: string; actions: { label: string; secondary?: boolean; run: () => void }[] };

export function AskDialog({ question, onClose }: { question: Question | null; onClose: () => void }) {
    const { t } = useTranslation("common");
    return <AlertDialog open={Boolean(question)} onOpenChange={(open) => { if (!open) onClose(); }}>
        {question ? <AlertDialogContent>
            <AlertDialogHeader>
                <AlertDialogTitle>{question.title}</AlertDialogTitle>
                <AlertDialogDescription className="break-words">{question.body}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
                <AlertDialogCancel>{t("actions.cancel")}</AlertDialogCancel>
                {question.actions.map((action) => <AlertDialogAction key={action.label} variant={action.secondary ? "outline" : "default"} onClick={action.run}>
                    {action.label}
                </AlertDialogAction>)}
            </AlertDialogFooter>
        </AlertDialogContent> : null}
    </AlertDialog>;
}
