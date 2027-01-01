import { useCanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import { useSyncExternalStore } from "react";
import { useLocalStories } from "../projects/state";
import { useShortProjects } from "../shorts/store";
import { useTranscripts } from "../transcripts/store";

/** Whether Tools is in the top bar: as the user chose, else once this browser holds something made with them. */
const KEY = "fantasmai:tools-in-bar", NOTICE_KEY = "fantasmai:new-menu-told";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* for this visit only */ } listeners.forEach((listener) => listener()); };

/** What was made with the tools in this browser; undefined until all of it is read. */
export function useHandmade(): { shorts: number; stories: number; videos: number; canvases: number } | undefined {
    const { projects } = useShortProjects(), stories = useLocalStories(), transcripts = useTranscripts();
    const canvases = useCanvasStore((state) => state.projects.length), read = useCanvasStore((state) => state.hydrated);
    return projects && stories && transcripts && read ? { shorts: projects.length, stories: stories.length, videos: transcripts.length, canvases } : undefined;
}

export function useToolsShown(): boolean {
    const chosen = useSyncExternalStore(subscribe, () => read(KEY)), made = useHandmade();
    return chosen ? chosen === "on" : Boolean(made && Object.values(made).some(Boolean));
}
export const showTools = (on: boolean) => write(KEY, on ? "on" : "off");

/** The menu was explained, or there was nothing to explain. */
export const useMenuTold = () => useSyncExternalStore(subscribe, () => read(NOTICE_KEY)) !== null;
export const menuTold = () => write(NOTICE_KEY, "1");
