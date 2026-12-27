import { framingAt, framingPartAt, isStacked, splitViews, type FramingPart, type SplitHalf, type SplitPeople } from "@fantasmai/story-render/framing";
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
/** Whether two people are in a conversation is heard more finely than where the frame goes. At 0.2 and less it hears turns that aren't there. */
const QUICK_TURN_COST = 0.5;
/** People who each speak for less than this at a time are in a conversation; longer, it is an answer or a story. */
const QUICK_TURN_SEC = 6;
/** Two people aren't put together for less than this. */
const LEAST_SPLIT_SEC = 2;
/** Both have to be found in this much of a shot. */
const BOTH_PRESENT = 0.5;
/** The narrowest frame, and one half of it: what decides who fits and how near a half goes. Wider frames show more around them. */
const NARROW = 9 / 16, HALF = NARROW * 2;
/** How much of its half's height a face takes, if there is enough picture around it. */
const FACE_SHARE = 0.36;
/** How far down its half a face's middle is. Between the two there has to be room for the captions, and above them for a title: a large face goes up, but no more than its forehead allows. */
const FACE_AT = { first: (share: number) => Math.max(share * 0.6, Math.min(0.4, 0.57 - share / 2)), second: () => 0.47 };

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
function speakers(people: readonly Person[], count: number, turnCost = TURN_COST): number[] {
    const near = Math.round(LOOKS_PER_SEC * 0.5);
    const talk = people.map(({ faces }) => faces.map((_, index) => mean(faces.slice(Math.max(0, index - near), index + near + 1).map((face) => Math.min(SURE_TALK, face?.talk ?? 0)))));
    let scores = people.map((_, person) => talk[person]![0] ?? 0);
    const back: number[][] = [];
    for (let index = 1; index < count; index++) {
        const best = scores.indexOf(Math.max(...scores));
        const from = scores.map((score, person) => (scores[best]! - turnCost > score ? best : person));
        scores = from.map((before, person) => scores[before]! - (before === person ? 0 : turnCost) + talk[person]![index]!);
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

/** How far a face may be from the middle of a crop that shows `kept` of the picture's width: the head (about three quarters as wide as it is high, with hair more) stays inside. */
const reachIn = (kept: number, height: number, aspect: number) => Math.min(kept * 0.2, Math.max(kept * 0.1, (kept - height * 1.1 / aspect) / 2));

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
            const startsAt = from === 0 ? shot.startSec : looks[from]!.atSec;
            add({ startSec: startsAt, path: cameraPath(known, reachIn(kept, person.height, aspect)) }, (looks[to]?.atSec ?? shot.endSec) - startsAt);
            from = to;
        }
    }
    return parts;
}

/** Two people in one shot who don't fit in a narrow frame together. `turns`: when both speak, a little each. */
export type Pair = { startSec: number; endSec: number; people: SplitPeople; turns: [fromSec: number, toSec: number][] };

/** The shots that show two people, and how each would fill half of the frame. */
export function findPairs(found: FacesResult, { startSec, endSec }: { startSec: number; endSec: number }): Pair[] {
    const aspect = found.width / found.height;
    return shotsOf(found, startSec, endSec).flatMap((shot): Pair[] => {
        const { looks } = shot, people = peopleIn(shot, aspect);
        if (people.length !== 2 || shot.endSec - shot.startSec < LEAST_SPLIT_SEC || looks.filter((_, index) => people.every(({ faces }) => faces[index])).length < looks.length * BOTH_PRESENT) return [];
        const seen = people.map(({ faces, height }) => {
            const all = faces.filter((face) => face !== undefined);
            return { faces, height, x: median(all.map(({ x }) => x)), y: median(all.map(({ y }) => y)), wide: height * 1.1 / aspect };
        }).sort((a, b) => a.x - b.x);
        const [left, right] = seen as [(typeof seen)[number], (typeof seen)[number]], apart = right.x - left.x, whole = HALF / aspect;
        // Both fit in one frame, or their heads are too near each other to be apart.
        if (apart + (left.wide + right.wide) / 2 <= NARROW / aspect || apart < Math.max(left.wide, right.wide)) return [];
        // Neither half goes beyond the middle between them: in a call, that is where the other one's picture starts.
        const middle = (left.x + right.x) / 2;
        const half = (person: (typeof seen)[number], room: number, faceAt: (share: number) => number, keep: (x: number, wide: number) => number): SplitHalf => {
            const size = Math.min(1, Math.max(0.5, Math.min(person.height / FACE_SHARE, room / whole))), wide = whole * size;
            return {
                path: cameraPath(placesOf(looks, person.faces), reachIn(wide, person.height, aspect)).map(([atSec, x]) => [atSec, round(keep(x, wide))]),
                y: round(person.y + (0.5 - faceAt(person.height / size)) * size), size: round(size),
            };
        };
        const way = speakers(people, looks.length, QUICK_TURN_COST), turns: Pair["turns"] = [];
        let quick: { fromSec: number; toSec: number; count: number } | undefined;
        const close = () => { if (quick && quick.count > 1 && quick.toSec - quick.fromSec >= LEAST_SPLIT_SEC) turns.push([round(quick.fromSec), round(quick.toSec)]); quick = undefined; };
        for (let from = 0; from < way.length;) {
            let to = from + 1;
            while (to < way.length && way[to] === way[from]) to++;
            const fromSec = from === 0 ? shot.startSec : looks[from]!.atSec, toSec = looks[to]?.atSec ?? shot.endSec;
            if (toSec - fromSec >= QUICK_TURN_SEC) close();
            else quick = { fromSec: quick?.fromSec ?? fromSec, toSec, count: (quick?.count ?? 0) + 1 };
            from = to;
        }
        close();
        return [{ startSec: round(shot.startSec), endSec: round(shot.endSec), people: [half(left, middle, FACE_AT.first, (x, wide) => Math.min(x, middle - wide / 2)), half(right, 1 - middle, FACE_AT.second, (x, wide) => Math.max(x, middle + wide / 2))], turns }];
    });
}

/**
 * Where a clip's hook title covers less of the faces in the frame while it is shown. A whole face hidden for a moment is
 * worse than a chin for longer. While two people are one above the other, it goes between them anyway.
 */
export function titlePlace(found: FacesResult, startSec: number, frameAspect: number, parts: readonly FramingPart[]): HookTitlePlace {
    const kept = Math.min(1, frameAspect * found.height / found.width), frame = { width: 1000, height: Math.round(1000 / frameAspect) };
    /** Where the faces of a look are in the frame, up and down. */
    const inFrame = ({ atSec, faces }: FaceLook): { y: number; height: number }[] => {
        const { x, whole, split } = framingAt(parts, atSec), middle = Math.min(1 - kept / 2, Math.max(kept / 2, x)), scale = whole ? kept : 1;
        if (split && isStacked(frame)) return [];
        if (split) return splitViews(split, found, frame).flatMap(({ from, to }) => faces.filter((face) => face.x * found.width > from.x && face.x * found.width < from.x + from.width)
            .map((face) => ({ y: (to.y + (face.y * found.height - from.y) * to.height / from.height) / frame.height, height: face.height * found.height * to.height / from.height / frame.height })));
        return faces.filter((face) => whole || Math.abs(face.x - middle) <= kept / 2).map((face) => ({ y: 0.5 + (face.y - 0.5) * scale, height: face.height * scale }));
    };
    const covered = (place: HookTitlePlace) => {
        const band = hookTitleBand(place, frame);
        return found.looks.filter(({ atSec }) => atSec >= startSec && atSec < startSec + HOOK_TITLE_SEC).flatMap(inFrame)
            .reduce((sum, { y, height }) => sum + (Math.max(0, Math.min(y + height / 2, band.to) - Math.max(y - height / 2, band.from)) / height) ** 2, 0);
    };
    return covered("low") < covered("top") ? "low" : "top";
}

/** When a frame shows two people at once: while they take turns quickly, whenever both are in the picture, or never. */
export const TWO_PEOPLE = ["turns", "always", "never"] as const;
export type TwoPeople = (typeof TWO_PEOPLE)[number];

/**
 * The framing of a part of the file. `parts` follow the speaker, with the user's changes; `pairs` are the shots that could
 * show two people instead (`shownParts`). `titlePlace`: where its hook title is out of the way.
 */
export type Framing = { startSec: number; endSec: number; parts: FramingPart[]; pairs: Pair[]; titlePlace?: HookTitlePlace };

/** Whether a framing reaches over all of a clip, whose cut may have moved since. One from before two people were looked for doesn't. */
export const framingCovers = (framing: Framing | undefined, { startSec, endSec }: { startSec: number; endSec: number }): framing is Framing =>
    Boolean(framing?.pairs && framing.startSec <= startSec + 0.01 && framing.endSec >= endSec - 0.01);

const EDGE = 0.0005;
/** Puts `pieces` in the place of what `parts` show from `from` to `to`. What was there goes on after it. */
function replaced(parts: readonly FramingPart[], from: number, to: number, endSec: number, pieces: readonly FramingPart[]): FramingPart[] {
    const next = framingPartAt(parts, to);
    return [
        ...parts.filter(({ startSec }) => startSec < from - EDGE), ...pieces,
        ...(next && next.startSec < to - EDGE && to < endSec - EDGE ? [{ ...next, startSec: to }] : []),
        ...parts.filter(({ startSec }) => startSec >= to - EDGE),
    ];
}

/** What a frame shows over time: the speaker, or two people where that is wanted and the user hasn't said otherwise. */
export function shownParts({ parts, pairs, endSec }: Framing, twoPeople: TwoPeople): FramingPart[] {
    let shown = [...parts];
    if (twoPeople === "never") return shown;
    const byHand = parts.flatMap((part, index) => (part.byHand ? [[part.startSec, parts[index + 1]?.startSec ?? endSec] as const] : []));
    for (const pair of pairs) for (const wanted of twoPeople === "always" ? [[pair.startSec, pair.endSec] as const] : pair.turns) {
        const free = byHand.reduce<(readonly [number, number])[]>((left, [from, to]) => left.flatMap(([start, end]) => [[start, Math.min(end, from)] as const, [Math.max(start, to), end] as const].filter(([a, b]) => b > a)), [wanted]);
        for (const [from, to] of free) {
            // One person for a moment before or after it would be a flash: it reaches to the next change then, or to the end of the shot.
            const before = framingPartAt(shown, from)!, last = framingPartAt(shown, to)!, since = Math.max(before.startSec, pair.startSec);
            const until = last.byHand ? to : Math.min(shown[shown.indexOf(last) + 1]?.startSec ?? endSec, pair.endSec), end = until - to < FLASH_SEC ? Math.max(to, until) : to;
            let start = from - since < FLASH_SEC ? since : from;
            // A few frames of the shot before are too few to be seen, as for one person.
            if (!before.byHand && start - before.startSec < BLINK_SEC) start = before.startSec;
            if (end - start >= Math.min(LEAST_SPLIT_SEC, wanted[1] - wanted[0])) shown = replaced(shown, start, end, endSec, [{ startSec: start, path: [], split: pair.people }]);
        }
    }
    return shown;
}

/** Two people where none were found together: whoever the frame shows, and the same place on the other side. */
function guessedPair(x: number, startSec: number): SplitPeople {
    const left = Math.min(0.4, Math.min(x, 1 - x)), half = (at: number): SplitHalf => ({ path: [[startSec, round(at)]], y: 0.45, size: 0.75 });
    return [half(left), half(1 - left)];
}

/** `x`: a still crop around there, of one of the two halves with `half`. `show`: whoever speaks, both people, or the whole picture. */
export type FramingChange = { x: number; half?: 0 | 1 } | { show: "speaker" | "both" | "whole" };

/** The part shown at `atSec`, changed by the user. */
export function changeFraming(framing: Framing, atSec: number, change: FramingChange, twoPeople: TwoPeople): Framing {
    const { parts, pairs, endSec } = framing, shown = shownParts(framing, twoPeople), now = framingPartAt(shown, atSec);
    if (!now) return framing;
    const { startSec } = now, to = shown[shown.indexOf(now) + 1]?.startSec ?? endSec, still = (at: number): FramingPart["path"] => [[startSec, round(at)]];
    // Where the speaker is stays with a part that shows something else, so that a change back finds them.
    const { x } = framingAt(now.path.length ? [now] : parts, atSec), path = now.path.length ? now.path : still(x);
    const setFrom = (from: number, until: number, pieces: FramingPart[]): Framing => ({ ...framing, parts: replaced(parts, from, until, endSec, pieces.map((piece) => ({ ...piece, byHand: true }))) });
    const set = (...pieces: FramingPart[]) => setFrom(startSec, to, pieces);
    if ("x" in change) {
        if (!now.split || change.half === undefined) return set({ startSec, path: still(change.x) });
        const moved = (index: 0 | 1): SplitHalf => (index === change.half ? { ...now.split![index], path: still(change.x) } : now.split![index]);
        return set({ startSec, path, split: [moved(0), moved(1)] });
    }
    if (change.show === "whole") return set({ startSec, path, whole: true });
    if (change.show === "both") {
        const pair = pairs.find((one) => atSec >= one.startSec - EDGE && atSec < one.endSec - EDGE);
        if (!pair) return set({ startSec, path, split: guessedPair(x, startSec) });
        // Only their shot: a part goes on over a cut when the speaker stays in the same place.
        const from = Math.max(startSec, pair.startSec);
        return setFrom(from, Math.min(to, pair.endSec), [{ startSec: from, path, split: pair.people }]);
    }
    // Two people that nobody asked for here: back to what was found, which may be several parts.
    if (now.split && !now.byHand) return set(...parts.flatMap((part, index) => ((parts[index + 1]?.startSec ?? endSec) > startSec + EDGE && part.startSec < to - EDGE ? [{ ...part, startSec: Math.max(part.startSec, startSec) }] : [])));
    return set({ startSec, path: still(x) });
}

/** A newly found framing with the parts the user had changed in the one before, where both reach. */
export function keepChanges(found: Framing, before: Framing | undefined): Framing {
    let parts = found.parts;
    before?.parts.forEach((part, index) => {
        const from = Math.max(part.startSec, found.startSec), to = Math.min(before.parts[index + 1]?.startSec ?? before.endSec, found.endSec);
        if (part.byHand && to > from) parts = replaced(parts, from, to, found.endSec, [{ ...part, startSec: from }]);
    });
    return { ...found, parts };
}
