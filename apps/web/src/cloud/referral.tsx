import {
    normalizeReferralCode,
    redeemReferralResponseSchema,
    referralLink,
    referralResponseSchema,
    type ReferralSummary,
} from "@fantasmai/contracts";
import { formatDate } from "@fantasmai/i18n";
import { useDialogReturnFocus } from "@workbench/hooks/use-dialog-return-focus";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Label } from "@infinite-canvas/plugin-sdk/ui/label";
import { Check, Copy, Link } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { t } from "@workbench/lib/i18n";
import { CloudApiError, cloudJson } from "./api";
import { copyText } from "./clipboard";
import { refreshCredits } from "./credits";
import { pendingInvite, setPendingInvite } from "./invite-link";

async function redeem(code: string): Promise<ReferralSummary> {
    const result = await cloudJson("/v1/referrals/redeem", redeemReferralResponseSchema, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
    });
    void refreshCredits();
    return result.referral;
}

const credits = (count: number) => t("common:credits.amount", { count });

/** After sign-in: applies an invite code from a link. Kept for the next start only if the API couldn't be reached. */
export async function redeemPendingInvite() {
    const code = pendingInvite();
    if (!code) return;
    try {
        const referral = await redeem(code);
        setPendingInvite(null);
        toast.success(t("common:referral.applied", { credits: credits(referral.inviteeCredits) }), workbenchMessageOptions.success);
    } catch (error) {
        if (error instanceof CloudApiError && error.code === "NETWORK") return;
        setPendingInvite(null);
        // An existing account opening a friend's link learns why nothing happened.
        toast.error(error instanceof Error ? error.message : t("errors:INTERNAL"), workbenchMessageOptions.error);
    }
}

function CopyButton({ value, label, icon: Icon }: { value: string; label: string; icon: typeof Copy }) {
    const { t } = useTranslation(["common"]);
    const [copied, setCopied] = useState(false);
    useEffect(() => {
        if (!copied) return;
        const timer = setTimeout(() => setCopied(false), 2000);
        return () => clearTimeout(timer);
    }, [copied]);
    return <Button type="button" variant="outline" onClick={() => {
        void copyText(value).then((ok) => { if (ok) setCopied(true); });
    }}>
        {copied ? <Check aria-hidden /> : <Icon aria-hidden />}
        <span aria-live="polite">{copied ? t("common:referral.copied") : label}</span>
    </Button>;
}

function RedeemForm({ referral, onRedeemed }: { referral: ReferralSummary; onRedeemed: (next: ReferralSummary) => void }) {
    const { t, i18n } = useTranslation(["common", "errors"]);
    const [code, setCode] = useState("");
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();
    const submit = async () => {
        if (!code.trim() || busy) return;
        setBusy(true);
        setProblem(undefined);
        try {
            onRedeemed(await redeem(normalizeReferralCode(code)));
            toast.success(t("common:referral.applied", { credits: credits(referral.inviteeCredits) }), workbenchMessageOptions.success);
        } catch (error) {
            setProblem(error instanceof Error ? error.message : t("errors:INTERNAL"));
        } finally {
            setBusy(false);
        }
    };
    return <form className="flex flex-col gap-2 border-t border-border pt-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <Label htmlFor="cloud-invite-code">{t("common:referral.haveCode")}</Label>
        {referral.redeemBy ? <p className="text-xs text-muted-foreground">
            {t("common:referral.haveCodeHint", { date: formatDate(i18n.language, referral.redeemBy), bonus: credits(referral.inviteeCredits) })}
        </p> : null}
        <div className="flex gap-2">
            <Input id="cloud-invite-code" autoComplete="off" spellCheck={false} maxLength={16} value={code} placeholder={t("common:referral.codeLabel")}
                className="min-h-11 uppercase tracking-widest" onChange={(event) => setCode(event.target.value)} />
            <Button type="submit" disabled={busy || !code.trim()}>{busy ? t("common:referral.applying") : t("common:referral.apply")}</Button>
        </div>
        {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
    </form>;
}

/** Invite friends: the user's code and link to share, what invites earned, and a field for new accounts to enter a code. */
export function ReferralDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
    const { t } = useTranslation(["common", "errors"]);
    const returnFocus = useDialogReturnFocus();
    const [referral, setReferral] = useState<ReferralSummary>();
    const [attempt, setAttempt] = useState(0);
    const [problem, setProblem] = useState<string>();
    useEffect(() => {
        if (!open) return;
        let current = true;
        setReferral(undefined);
        setProblem(undefined);
        cloudJson("/v1/referrals", referralResponseSchema)
            .then((result) => { if (current) setReferral(result.referral); })
            .catch((error: unknown) => { if (current) setProblem(error instanceof Error ? error.message : t("errors:INTERNAL")); });
        return () => { current = false; };
    }, [open, attempt, t]);
    const waiting = referral ? referral.invited - referral.rewarded : 0;
    return <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent {...returnFocus} className="workbench-dialog max-h-[calc(100dvh-2rem)] overflow-y-auto max-sm:p-4 sm:max-w-md [&_button:not(.absolute)]:h-auto [&_button:not(.absolute)]:min-h-11 [&_button]:whitespace-normal">
            <DialogHeader>
                <DialogTitle>{t("common:referral.title")}</DialogTitle>
                <DialogDescription role={problem ? "alert" : undefined}>
                    {referral ? t("common:referral.pitch", { bonus: credits(referral.inviteeCredits), reward: credits(referral.referrerCredits) }) : problem ?? t("common:status.loading")}
                </DialogDescription>
            </DialogHeader>
            {problem && <Button type="button" variant="outline" onClick={() => setAttempt((value) => value + 1)}>{t("common:actions.retry")}</Button>}
            {referral ? <>
                <div className="rounded-md bg-muted px-4 py-3">
                    <p className="text-xs text-muted-foreground">{t("common:referral.yourCode")}</p>
                    <p className="font-mono text-2xl font-semibold tracking-[0.2em] select-all">{referral.code}</p>
                </div>
                <div className="grid gap-2 min-[400px]:grid-cols-2">
                    <CopyButton value={referralLink(location.origin, referral.code)} label={t("common:referral.copyLink")} icon={Link} />
                    <CopyButton value={referral.code} label={t("common:referral.copyCode")} icon={Copy} />
                </div>
                {referral.invited ? <div className="text-sm">
                    <p>{t("common:referral.invited", { count: referral.invited })} · {t("common:referral.earned", { credits: credits(referral.creditsEarned) })}</p>
                    {waiting > 0 && referral.rewarded < referral.maxRewards ? <p className="text-xs text-muted-foreground">{t("common:referral.waiting", { count: waiting })}</p> : null}
                    {referral.rewarded >= referral.maxRewards ? <p className="text-xs text-muted-foreground">{t("common:referral.capReached", { max: referral.maxRewards })}</p> : null}
                </div> : null}
                {referral.canRedeem ? <RedeemForm referral={referral} onRedeemed={setReferral} />
                    : referral.redeemedCode ? <p className="text-xs text-muted-foreground">{t("common:referral.joinedWith", { code: referral.redeemedCode })}</p> : null}
            </> : null}
        </DialogContent>
    </Dialog>;
}
