import type { Shot, StoryRecord } from "@fantasmai/contracts";
import { useEffect, useRef, useState } from "react";
import { errorCode } from "../api";
import { storyChanged } from "../queries";

/** Jobs the phone starts at once: the server runs only a few per user and answers RATE_LIMITED past that. */
export const AT_ONCE = 3;
/** When the server is busy with the user's other jobs: how long to wait before trying again. */
const RETRY_MS = 5000;

/** One thing a batch starts for a shot: its keyframe, voice line or clip. */
export type Start<K extends string> = { kind: K; shotId: string };

/**
 * Starts takes for shots a few at a time while the screen is open (the rest of a batch is dropped when it closes).
 * `running`: takes of these kinds the story shows running. `needs`: whether a shot still needs that take (a shot that
 * got one meanwhile is skipped). `ready`: whether it can start yet, given the items still queued or just started that the
 * story doesn't show yet (a shot waiting on another stays queued while later ones start). `start`: starts it, answering
 * with the story that shows it.
 */
export function useStartQueue<K extends string>({ story, shots, running, needs, ready, start, onFailure }: {
    story: StoryRecord;
    shots: Shot[];
    running: number;
    needs: (kind: K, shot: Shot) => boolean;
    ready?: (kind: K, shot: Shot, pending: Start<K>[]) => boolean;
    start: (kind: K, shot: Shot) => Promise<{ story: StoryRecord; takeId: string }>;
    onFailure: (error: unknown) => void;
}) {
    // Takes this screen started that the story doesn't show yet: react-query hands the new story to the screen a tick
    // after the queue moves on, so without these the next start would see one fewer running and start too many.
    const [started, setStarted] = useState<(Start<K> & { takeId: string })[]>([]);
    const shown = new Set(shots.flatMap((shot) => [...shot.takes, ...shot.voiceTakes, ...shot.clipTakes].map((take) => take.id)));
    const unseen = started.filter((item) => !shown.has(item.takeId));
    const active = running + unseen.length;
    const [queue, setQueue] = useState<Start<K>[]>([]);
    const [retry, setRetry] = useState(0);
    const starting = useRef(false);
    // The latest callbacks, so the effect runs on what changes (the queue, the story) and not on every render.
    const latest = useRef({ shots, needs, ready, start, onFailure, unseen });
    latest.current = { shots, needs, ready, start, onFailure, unseen };

    useEffect(() => {
        if (!queue.length || starting.current || active >= AT_ONCE) return;
        const { shots: current, needs: wanted, ready: canStart, start: begin, onFailure: fail, unseen: justStarted } = latest.current;
        const shotOf = (item: Start<K>) => current.find((entry) => entry.id === item.shotId);
        // Shots that got their take meanwhile (or are gone) leave the queue.
        const stale = queue.filter((item) => { const shot = shotOf(item); return !shot || !wanted(item.kind, shot); });
        if (stale.length) return void setQueue((items) => items.filter((item) => !stale.includes(item)));
        // The first one that can start; the rest wait for the story to change. Takes just started count as pending too:
        // until the story shows them running, a shot waiting on one would otherwise look free to go.
        const pending = [...queue, ...justStarted];
        const next = queue.find((item) => !canStart || canStart(item.kind, shotOf(item)!, pending));
        if (!next) return;
        const shot = shotOf(next)!;
        const advance = () => setQueue((items) => items.filter((item) => !(item.kind === next.kind && item.shotId === next.shotId)));
        starting.current = true;
        begin(next.kind, shot).then((result) => {
            starting.current = false;
            setStarted((items) => [...items, { kind: next.kind, shotId: next.shotId, takeId: result.takeId }]);
            storyChanged(result.story, { charged: true });
            advance();
        }, (error: unknown) => {
            starting.current = false;
            // Other jobs of the user's fill the server's slots: wait and try the same shot again.
            if (errorCode(error) === "RATE_LIMITED") return void setTimeout(() => setRetry((count) => count + 1), RETRY_MS);
            fail(error);
            setQueue([]);
        });
    }, [queue, active, retry, story]);

    return {
        queue,
        /** Takes running, counting ones just started that the story doesn't show yet. */
        active,
        waiting: (kind: K) => queue.filter((item) => item.kind === kind).length,
        enqueue: (kind: K, shotIds: string[]) => {
            onFailure(undefined);
            setQueue((current) => [...current, ...shotIds.map((shotId) => ({ kind, shotId }))]);
        },
        stop: (kind: K) => setQueue((current) => current.filter((item) => item.kind !== kind)),
    };
}
