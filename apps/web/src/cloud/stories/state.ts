import { storyHasRunningTakes, type Shot, type StoryRecord, type StorySummary } from "@fantasmai/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { CloudApiError } from "../api";
import { refreshCredits } from "../credits";
import { primeAssets, storiesApi } from "./api";

const POLL_MS = 3_000;

/** The user's stories, newest change first. */
export function useStories() {
    const [stories, setStories] = useState<StorySummary[]>();
    const [error, setError] = useState<unknown>();
    const load = useCallback(() => {
        setError(undefined);
        storiesApi.list().then(({ stories: next }) => setStories(next), setError);
    }, []);
    useEffect(load, [load]);
    return { stories, error, reload: load };
}

/**
 * One story, kept current: every answer that carries the story replaces it (an older version never does), and while a
 * take is being made it is read again every few seconds. `charged` refreshes the credits shown in the account menu.
 */
export function useStory(id: string) {
    const [story, setStory] = useState<StoryRecord>();
    const [error, setError] = useState<unknown>();
    const apply = useCallback((next: StoryRecord, options: { charged?: boolean } = {}) => {
        primeAssets(next.assets);
        // Same version: takes moved on (they don't change the version). Lower: a read that left before a change landed.
        setStory((current) => !current || current.id !== next.id || next.version >= current.version ? next : current);
        if (options.charged) void refreshCredits();
    }, []);
    const reload = useCallback(() => {
        setError(undefined);
        return storiesApi.get(id).then(({ story: next }) => apply(next), setError);
    }, [id, apply]);
    useEffect(() => {
        setStory(undefined);
        void reload();
    }, [reload]);
    const running = story ? storyHasRunningTakes(story) : false;
    useEffect(() => {
        if (!running) return;
        const timer = setInterval(() => void storiesApi.get(id).then(({ story: next }) => apply(next), () => undefined), POLL_MS);
        return () => clearInterval(timer);
    }, [id, running, apply]);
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
