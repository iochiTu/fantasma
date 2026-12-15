import { type Shot, type StoryRecord, type StorySummary } from "@fantasmai/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t } from "@workbench/lib/i18n";
import { useAssetStore } from "@workbench/stores/use-asset-store";
import { CloudApiError } from "../api";
import { refreshCredits } from "../credits";
import { storiesApi } from "./api";
import { deriveStory, type LocalStory } from "./local-model";
import { onStoryChange, readStories, readStory, storyFiles } from "./local-store";
import { followTakes } from "./takes";

/** The user's stories in this browser, newest change first; takes they left running are followed until their files are in. */
export function useStories() {
    const [stories, setStories] = useState<StorySummary[]>();
    const [error, setError] = useState<unknown>();
    const load = useCallback(() => {
        setError(undefined);
        storiesApi.list().then(({ stories: next }) => setStories(next), setError);
        void readStories().then((docs) => docs.forEach(followTakes), () => undefined);
    }, []);
    useEffect(load, [load]);
    useEffect(() => onStoryChange(() => void storiesApi.list().then(({ stories: next }) => setStories(next), () => undefined)), []);
    return { stories, error, reload: load };
}

/**
 * One story, kept current: it is read again whenever this tab or another one changes it, and shown with the Library as
 * it is now (a deleted file drops out). Takes still being made are followed. `charged` refreshes the credits shown in
 * the account menu.
 */
export function useStory(id: string) {
    const [doc, setDoc] = useState<LocalStory>();
    const [error, setError] = useState<unknown>();
    const assets = useAssetStore((state) => state.assets);
    const hydrated = useAssetStore((state) => state.hydrated || Boolean(state.loadError));
    const story = useMemo<StoryRecord | undefined>(() => (doc && hydrated ? deriveStory(doc, storyFiles(assets)) : undefined), [doc, assets, hydrated]);
    const reload = useCallback(() => {
        setError(undefined);
        return readStory(id).then((next) => {
            if (next) setDoc(next);
            else setError(new CloudApiError("NOT_FOUND", t("errors:NOT_FOUND"), 404));
        }, setError);
    }, [id]);
    useEffect(() => {
        setDoc(undefined);
        void reload();
        return onStoryChange((changed) => { if (changed === id) void reload(); });
    }, [id, reload]);
    useEffect(() => { if (doc) followTakes(doc); }, [doc]);
    // Every change is saved before it answers, so the story the screens get back is read again from storage.
    const apply = useCallback((_next: StoryRecord, options: { charged?: boolean } = {}) => {
        void reload();
        if (options.charged) void refreshCredits();
    }, [reload]);
    return { story, error, apply, reload };
}

/** Jobs the page starts at once: the server runs only a few per user and answers RATE_LIMITED past that. */
export const AT_ONCE = 3;
const RETRY_MS = 5_000;

export type Start<K extends string> = { kind: K; shotId: string };

/**
 * Starts takes for shots a few at a time while the page is open (the rest of a batch is dropped when it closes), like
 * the phone's start queue. `needs`: whether a shot still needs that take. `ready`: whether it can start yet, given what
 * is still queued or was just started and isn't in the story yet. `start`: starts it, answering with the story.
 */
export function useStartQueue<K extends string>({ shots, running, needs, ready, start, onStarted, onFailure }: {
    shots: Shot[];
    running: number;
    needs: (kind: K, shot: Shot) => boolean;
    ready?: (kind: K, shot: Shot, pending: Start<K>[]) => boolean;
    start: (kind: K, shot: Shot) => Promise<{ story: StoryRecord; takeId: string }>;
    onStarted: (story: StoryRecord) => void;
    onFailure: (error: unknown) => void;
}) {
    // Takes started here that the story doesn't show yet: they count as running, and as pending for `ready`.
    const [started, setStarted] = useState<(Start<K> & { takeId: string })[]>([]);
    const shown = new Set(shots.flatMap((shot) => [...shot.takes, ...shot.voiceTakes, ...shot.clipTakes].map((take) => take.id)));
    const unseen = started.filter((item) => !shown.has(item.takeId));
    const active = running + unseen.length;
    const [queue, setQueue] = useState<Start<K>[]>([]);
    const [retry, setRetry] = useState(0);
    const starting = useRef(false);
    const latest = useRef({ shots, needs, ready, start, onStarted, onFailure, unseen });
    latest.current = { shots, needs, ready, start, onStarted, onFailure, unseen };

    useEffect(() => {
        if (!queue.length || starting.current || active >= AT_ONCE) return;
        const { shots: current, needs: wanted, ready: canStart, start: begin, onStarted: done, onFailure: fail, unseen: justStarted } = latest.current;
        const shotOf = (item: Start<K>) => current.find((entry) => entry.id === item.shotId);
        const stale = queue.filter((item) => { const shot = shotOf(item); return !shot || !wanted(item.kind, shot); });
        if (stale.length) return void setQueue((items) => items.filter((item) => !stale.includes(item)));
        const pending = [...queue, ...justStarted];
        const next = queue.find((item) => !canStart || canStart(item.kind, shotOf(item)!, pending));
        if (!next) return;
        const advance = () => setQueue((items) => items.filter((item) => !(item.kind === next.kind && item.shotId === next.shotId)));
        starting.current = true;
        begin(next.kind, shotOf(next)!).then((result) => {
            starting.current = false;
            setStarted((items) => [...items, { ...next, takeId: result.takeId }]);
            done(result.story);
            advance();
        }, (error: unknown) => {
            starting.current = false;
            if (error instanceof CloudApiError && error.code === "RATE_LIMITED") return void setTimeout(() => setRetry((count) => count + 1), RETRY_MS);
            fail(error);
            setQueue([]);
        });
    }, [queue, active, retry, shots]);

    return {
        /** Takes running, counting ones just started that the story doesn't show yet. */
        active,
        busy: queue.length > 0 || active > 0,
        waiting: (kind: K) => queue.filter((item) => item.kind === kind).length,
        enqueue: (kind: K, shotIds: string[]) => {
            latest.current.onFailure(undefined);
            setQueue((current) => [...current, ...shotIds.map((shotId) => ({ kind, shotId }))]);
        },
        stop: (kind: K) => setQueue((current) => current.filter((item) => item.kind !== kind)),
    };
}
