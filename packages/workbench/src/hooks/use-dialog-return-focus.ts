import { useRef } from "react";

/** Controlled dialogs opened from several places have no single Radix trigger. */
export function useDialogReturnFocus() {
    const opener = useRef<HTMLElement | null>(null);
    return {
        onOpenAutoFocus() {
            opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        },
        onCloseAutoFocus(event: Event) {
            event.preventDefault();
            opener.current?.focus({ preventScroll: true });
            opener.current = null;
        },
    };
}
