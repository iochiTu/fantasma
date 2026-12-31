import { useSyncExternalStore } from "react";

/** Who is signed in, and which of the account's dialogs is open: its menu, the Profile page and other pages open them (account-menu.tsx). */
export type Account = { email: string; onSignOut: () => Promise<void>; onDeleted: () => Promise<void> };
export type AccountDialog = "invite" | "backup" | "deleteCopy" | "deleteAccount";

let account: Account = { email: "", onSignOut: async () => undefined, onDeleted: async () => undefined };
let dialog: AccountDialog | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const setAccount = (next: Account) => { account = next; };
export const accountNow = () => account;
export function openAccountDialog(next: AccountDialog | undefined) {
    dialog = next;
    listeners.forEach((listener) => listener());
}
export const useAccountDialog = () => useSyncExternalStore(subscribe, () => dialog);
