import { PURCHASE_RETURN_PARAM } from "@fantasmai/contracts";

/**
 * The purchase id Stripe Checkout adds to the address when it sends the user back (…/?purchase=pur_…).
 * Taken out of the address at startup, before the workbench loads, and confirmed once signed in (./billing).
 * No workbench imports: this runs before sign-in.
 */
let returned: string | null = null;

export function capturePurchaseFromUrl() {
    const url = new URL(location.href);
    const id = url.searchParams.get(PURCHASE_RETURN_PARAM);
    if (id === null) return;
    if (/^pur_[A-Za-z0-9-]{1,64}$/.test(id)) returned = id;
    url.searchParams.delete(PURCHASE_RETURN_PARAM);
    history.replaceState(history.state, "", url);
}

/** The purchase the user just came back from paying for, once. */
export function takeReturnedPurchase(): string | null {
    const id = returned;
    returned = null;
    return id;
}
