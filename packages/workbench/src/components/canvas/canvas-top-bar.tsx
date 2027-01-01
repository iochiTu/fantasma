import type { ScopeBinding } from "@infinite-canvas/plugin-sdk/runtime";
import { UserStatusActions } from "@workbench/components/layout/user-status-actions";

export function CanvasTopBar({ canvasScope }: { canvasScope: ScopeBinding }) {
    // On phones the right side drops what the menu drawer or the bottom bar also offers, and the canvas name gives way instead of being covered.
    return <div className="pointer-events-none absolute left-0 right-0 top-0 z-50 flex h-16 items-center justify-between gap-2 pl-1 pr-4 max-md:pr-2">
        <div className="pointer-events-auto flex min-w-0 flex-1 items-center gap-2">
            <UserStatusActions variant="canvas" region="canvas-leading" canvasScope={canvasScope} />
        </div>
        <div className="pointer-events-auto flex shrink-0 items-center gap-1.5 max-md:gap-1 max-sm:[&_[data-application-action='builtin:fantasmai-credits']]:hidden max-md:[&_[data-drawer-action]]:hidden max-md:[&_[data-application-action='builtin:shortcuts']]:hidden">
            <UserStatusActions variant="canvas" canvasScope={canvasScope} />
        </div>
    </div>;
}
