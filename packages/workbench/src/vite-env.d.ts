/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
/** Release notes per interface language (changelog/<locale>.md). */
declare const __APP_RELEASES__: Record<string, import("@workbench/lib/release").ReleaseInfo[]>;
