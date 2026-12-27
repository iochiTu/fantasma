import { framingAt, framingPartAt, type FramingPart } from "@fantasmai/story-render/framing";
import { HOOK_TITLE_SEC, hookTitleBand, type HookTitlePlace } from "@fantasmai/story-render/title";
import { LOOKS_PER_SEC, type Face, type FaceLook, type FacesResult } from "./faces";

/** One person in one shot: where they are at each look, if they were found. */
type Person = { faces: (Face | undefined)[]; count: number; height: number };
type Shot = { startSec: number; endSec: number; looks: FaceLook[] };

/** Most a face may move from one look to the next, in its own heights. */
const STEP = 0.9;
/** Not found for longer than this, it is someone new. */
const LOST_SEC = 1.5;
/** Someone found in less of the shot than this is a mistake, or just passing by. */
const PRESENT = 0.35;
/** People much smaller than the largest one are in the background. */
const BACKGROUND = 0.45;
/** What it costs to look at someone else. A turn of about a second pays for it, a "yes" in between doesn't. */
const TURN_COST = 1;
/** A mouth that changes more than this is surely speaking; more says nothing new. */
const SURE_TALK = 0.4;
/** A shot this short stays with whoever is where the frame was, if someone is. */
const FLASH_SEC = 0.8;
/** A part this short is a frame or two between two shots. */
const BLINK_SEC = 0.25;
/** A stretch this short on the way to somewhere else isn't stopped at. */
const PASS_SEC = 1.5;
/** The frame needs this long for the shortest and the longest move. */
const MOVE_SEC = { least: 0.5, most: 1.2 };
/** Two frames this close are the same one: no jump for so little. In a short shot more is let go. */
const SAME_X = { usual: 0.03, short: 0.12 };

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
const round = (value: number) => Math.round(value * 1000) / 1000;

function shotsOf({ cuts, looks }: FacesResult, startSec: number, endSec: number): Shot[] {
    const starts = [startSec, ...cuts.filter((cut) => cut > startSec + 0.01 && cut < endSec)];
    return starts.map((from, index) => {
        const to = starts[index + 1] ?? endSec;
        return { startSec: from, endSec: to, looks: looks.filter(({ atSec }) => atSec >= from - 0.0005 && atSec < to - 0.0005) };
    });
}

/** Who is in a shot, in front, for a good part of it. */
function peopleIn({ looks }: Shot, aspect: number): Person[] {
    const people: { faces: (Face | undefined)[]; last: number }[] = [];
    looks.forEach(({ atSec, faces }, index) => {
        const free = new Set(people.filter(({ last }) => atSec - looks[last]!.atSec <= LOST_SEC));
        const pairs = faces.flatMap((face) => [...free].map((person) => {
            const then = person.faces[person.last]!;
            return { face, person, away: Math.hypot((face.x - then.x) * aspect, face.y - then.y) / Math.max(face.height, then.height) };
        })).sort((a, b) => a.away - b.away);
        const placed = new Set<Face>();
        for (const { face, person, away } of pairs) {
            if (away > STEP || placed.has(face) || !free.has(person)) continue;
            person.faces[index] = face;
            person.last = index;
            placed.add(face);
            free.delete(person);
        }
        for (const face of faces) if (!placed.has(face)) people.push({ faces: Object.assign(new Array<Face | undefined>(looks.length).fill(undefined), { [index]: face }), last: index });
    });
    const found = people.map(({ faces }) => ({ faces, count: faces.filter(Boolean).length, height: median(faces.flatMap((face) => (face ? [face.height] : []))) }))
        .filter(({ count }) => count >= Math.max(1, looks.length * PRESENT));
    const tallest = Math.max(0, ...found.map(({ height }) => height));
    return found.filter(({ height }) => height >= tallest * BACKGROUND);
}

/** Who speaks at each look: the best way through the shot, where changing over costs something (Viterbi). */
function speakers(people: readonly Person[], count: number): number[] {
    const near = Math.round(LOOKS_PER_SEC * 0.5);
    const talk = people.map(({ faces }) => faces.map((_, index) => mean(faces.slice(Math.max(0, index - near), index + near + 1).map((face) => Math.min(SURE_TALK, face?.talk ?? 0)))));
    let scores = people.map((_, person) => talk[person]![0] ?? 0);
    const back: number[][] = [];
    for (let index = 1; index < count; index++) {
        const best = scores.indexOf(Math.max(...scores));
        const from = scores.map((score, person) => (scores[best]! - TURN_COST > score ? best : person));
        scores = from.map((before, person) => scores[before]! - (before === person ? 0 : TURN_COST) + talk[person]![index]!);
        back.push(from);
    }
    const way = [scores.indexOf(Math.max(...scores))];
    for (const from of back.reverse()) way.push(from[way.at(-1)!]!);
    return way.reverse();
}

/** Places of one face over time, without gaps and single slips. */
function placesOf(looks: readonly FaceLook[], faces: readonly (Face | undefined)[]): { atSec: number; x: number }[] {
    const seen = looks.flatMap(({ atSec }, index) => (faces[index] ? [{ atSec, x: faces[index].x }] : []));
    return seen.map(({ atSec }, index) => ({ atSec, x: median(seen.slice(Math.max(0, index - 2), index + 3).map(({ x }) => x)) }));
}

/**
 * The camera's way: still as long as the face stays within `reach` of the middle, then a soft move to where it is next.
 * Someone who keeps walking is followed without stopping.
 */
function cameraPath(places: readonly { atSec: number; x: number }[], reach: number): [number, number][] {
    if (!places.length) return [];
    const stays: { fromSec: number; toSec: number; x: number }[] = [];
    for (let from = 0; from < places.length;) {
        let low = places[from]!.x, high = low, to = from + 1;
        for (; to < places.length; to++) {
            const { x } = places[to]!;
            if (Math.max(high, x) - Math.min(low, x) > reach * 2) break;
            low = Math.min(low, x);
            high = Math.max(high, x);
        }
        const middle = median(places.slice(from, to).map(({ x }) => x));
        stays.push({ fromSec: places[from]!.atSec, toSec: places[to]?.atSec ?? places[to - 1]!.atSec, x: Math.min(low + reach, Math.max(high - reach, middle)) });
        from = to;
    }
    if (stays.length === 1) return [[round(stays[0]!.fromSec), round(stays[0]!.x)]];

    // Corners: where a move starts and ends. A short stay between two moves is passed in its middle.
    const corners: [number, number][] = [];
    stays.forEach((stay, index) => {
        const half = (other: typeof stay | undefined) => (other ? Math.min(MOVE_SEC.most, Math.max(MOVE_SEC.least, Math.abs(other.x - stay.x) * 4)) / 2 : 0);
        const from = stay.fromSec + half(stays[index - 1]), to = stay.toSec - half(stays[index + 1]);
        const inner = index > 0 && index < stays.length - 1;
        if ((inner && stay.toSec - stay.fromSec < PASS_SEC) || to <= from) corners.push([index === 0 ? stay.fromSec : index === stays.length - 1 ? stay.toSec : (stay.fromSec + stay.toSec) / 2, stay.x]);
        else corners.push([from, stay.x], [to, stay.x]);
    });
    const at = (sec: number) => {
        const next = corners.findIndex(([time]) => time > sec);
        if (next === 0) return corners[0]![1];
        if (next < 0) return corners.at(-1)![1];
        const [a, from] = corners[next - 1]!, [b, to] = corners[next]!;
        return from + (to - from) * (sec - a) / (b - a);
    };
    // Rounded corners: the average of a moment around each point, so a move starts and stops softly.
    const soft = (sec: number) => mean(Array.from({ length: 9 }, (_, index) => at(sec + (index - 4) * 0.06)));
    const path: [number, number][] = [];
    const first = places[0]!.atSec, last = places.at(-1)!.atSec;
    for (let sec = first; sec < last + 0.1; sec += 0.1) {
        const point: [number, number] = [round(Math.min(sec, last)), round(soft(sec))];
        // Points on a still stretch are left out, but for its two ends.
        if (path.length > 1 && path.at(-1)![1] === point[1] && path.at(-2)![1] === point[1]) path[path.length - 1] = point;
        else path.push(point);
    }
    return path;
}

/** Someone small in a corner, alone: a webcam beside a screen recording or a game. */
const isCornerCamera = (face: Face) => face.height < 0.22 && Math.abs(face.x - 0.5) > 0.28 && (face.y > 0.65 || face.y < 0.25);

/**
 * What a narrower frame shows of a clip: whoever speaks, held still while they stay about where they are. The frame
 * jumps only when the picture does or someone else speaks. A shot without a face, and a screen recording with a small
 * camera in a corner, are shown whole.
 */
export function followSpeaker(found: FacesResult, { startSec, endSec }: { startSec: number; endSec: number }, frameAspect: number): FramingPart[] {
    const aspect = found.width / found.height, kept = Math.min(1, frameAspect / aspect);
    const parts: FramingPart[] = [];
    const add = (part: FramingPart, lengthSec: number) => {
        const before = parts.at(-1);
        if (before) {
            if (before.whole && part.whole) return;
            const still = !before.whole && !part.whole && Math.max(...part.path.map(([, x]) => Math.abs(x - before.path.at(-1)![1]))) < (lengthSec < FLASH_SEC ? SAME_X.short : SAME_X.usual);
            if (still || (part.whole && lengthSec < FLASH_SEC)) return;
        }
        // A blink takes the frame of what follows it, and so does an opening moment without a face: a clip often starts just before a cut.
        if (before && part.startSec - before.startSec < (parts.length > 1 ? BLINK_SEC : before.whole ? FLASH_SEC : 0)) parts.pop();
        parts.push({ ...part, startSec: round(before && parts.at(-1) !== before ? before.startSec : part.startSec) });
    };
    for (const shot of shotsOf(found, startSec, endSec)) {
        const { looks } = shot, people = peopleIn(shot, aspect);
        const alone = people.length === 1 ? people[0]!.faces.filter((face) => face !== undefined) : [];
        if (!people.length || (alone.length && alone.filter(isCornerCamera).length > alone.length / 2)) {
            add({ startSec: shot.startSec, path: [], whole: true }, shot.endSec - shot.startSec);
            continue;
        }
        const before = parts.at(-1)?.path.at(-1)?.[1] ?? NaN;
        const staying = shot.endSec - shot.startSec < FLASH_SEC ? people.findIndex(({ faces }) => Math.abs(faces.find((face) => face !== undefined)!.x - before) < SAME_X.short) : -1;
        const way = people.length > 1 && staying < 0 ? speakers(people, looks.length) : looks.map(() => Math.max(0, staying));
        for (let from = 0; from < way.length;) {
            let to = from + 1;
            while (to < way.length && way[to] === way[from]) to++;
            const person = people[way[from]!]!, faces = person.faces.slice(from, to);
            // A turn may start before the face is found again: then it is where it is seen next, or was last.
            const places = placesOf(looks.slice(from, to), faces), known = places.length ? places : placesOf(looks, person.faces).slice(0, 1);
            // Room for the head (about three quarters as wide as it is high, with hair more) inside the frame.
            const reach = Math.min(kept * 0.2, Math.max(kept * 0.1, (kept - person.height * 1.1 / aspect) / 2));
            const startsAt = from === 0 ? shot.startSec : looks[from]!.atSec;
            add({ startSec: startsAt, path: cameraPath(known, reach) }, (looks[to]?.atSec ?? shot.endSec) - startsAt);
            from = to;
        }
    }
    return parts;
}

/** Where a clip's hook title covers less of the faces in the frame while it is shown. A whole face hidden for a moment is worse than a chin for longer. */
export function titlePlace(found: FacesResult, startSec: number, frameAspect: number, parts: readonly FramingPart[]): HookTitlePlace {
    const kept = Math.min(1, frameAspect * found.height / found.width), frame = { width: 1000, height: Math.round(1000 / frameAspect) };
    const covered = (place: HookTitlePlace) => {
        const band = hookTitleBand(place, frame);
        return found.looks.filter(({ atSec }) => atSec >= startSec && atSec < startSec + HOOK_TITLE_SEC).reduce((sum, { atSec, faces }) => {
            const { x, whole } = framingAt(parts, atSec), middle = Math.min(1 - kept / 2, Math.max(kept / 2, x)), scale = whole ? kept : 1;
            return faces.reduce((all, face) => {
                if (!whole && Math.abs(face.x - middle) > kept / 2) return all;
                const y = 0.5 + (face.y - 0.5) * scale, half = face.height * scale / 2;
                return all + (Math.max(0, Math.min(y + half, band.to) - Math.max(y - half, band.from)) / (half * 2)) ** 2;
            }, sum);
        }, 0);
    };
    return covered("low") < covered("top") ? "low" : "top";
}

/** The framing of a part of the file. `titlePlace`: where its hook title is out of the way. */
export type Framing = { startSec: number; endSec: number; parts: FramingPart[]; titlePlace?: HookTitlePlace };

/** Whether a framing reaches over all of a clip, whose cut may have moved since. */
export const framingCovers = (framing: Framing | undefined, { startSec, endSec }: { startSec: number; endSec: number }): framing is Framing =>
    Boolean(framing && framing.startSec <= startSec + 0.01 && framing.endSec >= endSec - 0.01);

/** The part shown at `atSec`, changed by the user: a still crop around `x`, or the whole picture. */
export function changeFraming(framing: Framing, atSec: number, change: { x: number } | { whole: boolean }): Framing {
    const now = framingPartAt(framing.parts, atSec), { x } = framingAt(framing.parts, atSec);
    return {
        ...framing,
        parts: framing.parts.map((part): FramingPart => {
            if (part !== now) return part;
            if ("whole" in change && change.whole) return { ...part, whole: true, byHand: true };
            return { startSec: part.startSec, path: [[part.startSec, round("x" in change ? change.x : x)]], byHand: true };
        }),
    };
}

/** A newly found framing with the parts the user had changed in the one before, where both reach. */
export function keepChanges(found: Framing, before: Framing | undefined): Framing {
    let parts = found.parts;
    before?.parts.forEach((part, index) => {
        const from = Math.max(part.startSec, found.startSec), to = Math.min(before.parts[index + 1]?.startSec ?? before.endSec, found.endSec);
        if (!part.byHand || to <= from) return;
        const next = framingPartAt(parts, to);
        parts = [
            ...parts.filter(({ startSec }) => startSec < from - 0.0005), { ...part, startSec: from },
            // What was found goes on after it.
            ...(next && next.startSec < to - 0.0005 && to < found.endSec - 0.0005 ? [{ ...next, startSec: to }] : []),
            ...parts.filter(({ startSec }) => startSec >= to - 0.0005),
        ];
    });
    return { ...found, parts };
}
