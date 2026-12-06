import { REFERRAL_LINK_PARAM, referralCodeSchema } from "@fantasmai/contracts";

/**
 * An invite code from a link (…/?invite=CODE), kept until the user has signed in and it has been applied
 * (./referral). No workbench imports: this runs before sign-in.
 */
const PENDING_KEY = "fantasmai:pendingInvite";

export function pendingInvite(): string | null {
    try { return localStorage.getItem(PENDING_KEY); } catch { return null; }
}

export function setPendingInvite(code: string | null) {
    try {
        if (code) localStorage.setItem(PENDING_KEY, code);
        else localStorage.removeItem(PENDING_KEY);
    } catch { /* private mode: the user can still type the code in Invite friends */ }
}

/** Remembers the invite code from the address and removes it from the address bar. True if a code is waiting. */
export function captureInviteFromUrl(): boolean {
    const url = new URL(location.href);
    const raw = url.searchParams.get(REFERRAL_LINK_PARAM);
    if (raw !== null) {
        const parsed = referralCodeSchema.safeParse(raw);
        if (parsed.success) setPendingInvite(parsed.data);
        url.searchParams.delete(REFERRAL_LINK_PARAM);
        history.replaceState(history.state, "", url);
    }
    return Boolean(pendingInvite());
}
