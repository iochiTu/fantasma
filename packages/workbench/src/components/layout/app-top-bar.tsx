import type { ReactNode } from "react";

export function AppTopBar({ title, actions }: { title?: string; actions: ReactNode }) {
    return <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-background/90 px-6 backdrop-blur-xl">
        <div className="min-w-0 flex-1 truncate text-sm font-medium">{title}</div>
        <div className="flex shrink-0 items-center">{actions}</div>
    </header>;
}
