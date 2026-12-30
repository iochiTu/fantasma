import { test } from "node:test";
import assert from "node:assert/strict";
import { loudnessGainDb, renderRequestSchema } from "@fantasmai/contracts";
import { activeCaptions, captionMetrics, drawCaptions, layoutCaptions, popScale, wrapCaptionLines, type TextCanvasContext } from "../src/captions.ts";
import { LoudnessMeter, applyGain, applyLimiter, duckingGainPoints, gainAt, levelling, limiterCurve, measureLoudness, measureTruePeakDb } from "../src/loudness.ts";
import { buildRenderSchedule, fitRect, layersAt, segmentSampleTimestamps } from "../src/schedule.ts";

function sineStereo(freq: number, amplitude: number, seconds: number, sampleRate = 48_000): [Float32Array, Float32Array] {
    const length = Math.round(seconds * sampleRate);
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
        const value = amplitude * Math.sin((2 * Math.PI * freq * i) / sampleRate);
        left[i] = value;
        right[i] = value;
    }
    return [left, right];
}

test("render schedule computes clip timings, crossfade overlaps, alpha layers, Ken Burns zoom, fitRect and sample timestamps", () => {
    const request = renderRequestSchema.parse({
        kind: "render",
        aspectRatio: "16:9",
        resolution: "720p",
        clips: [
            { assetId: "clip1", startSec: 1, endSec: 4 },
            { assetId: "still1", durationSec: 3, motion: "zoom_in", crossfade: true },
            { assetId: "still2", durationSec: 2, motion: "none" },
        ],
    });
    const assets = new Map([
        ["clip1", { kind: "video" as const, durationSec: 6, width: 1280, height: 720 }],
        ["still1", { kind: "image" as const, width: 1024, height: 1024 }],
        ["still2", { kind: "image" as const, width: 720, height: 1280 }],
    ]);
    const schedule = buildRenderSchedule(request, assets);
    assert.deepEqual([schedule.width, schedule.height, schedule.fps, schedule.durationSec, schedule.totalFrames], [1280, 720, 30, 7.5, 225]);
    assert.deepEqual(
        schedule.segments.map((s) => [s.startSec, s.durationSec, s.trimStartSec, s.overlapInSec, s.overlapOutSec]),
        [
            [0, 3, 1, 0, 0.5],
            [2.5, 3, 0, 0.5, 0],
            [5.5, 2, 0, 0, 0],
        ],
    );

    // Normal playback inside clip1 (source time = trimStartSec + localTimeSec)
    const early = layersAt(schedule.segments, 0.5);
    assert.equal(early.length, 1);
    assert.deepEqual([early[0]!.segment.index, early[0]!.alpha, early[0]!.localTimeSec, early[0]!.zoomScale], [0, 1, 0.5, 1]);

    // Mid-crossfade at t = 2.75 s: outgoing at alpha 1, incoming at alpha 0.5, still1 zooming in
    const fade = layersAt(schedule.segments, 2.75);
    assert.equal(fade.length, 2);
    assert.deepEqual([fade[0]!.segment.index, fade[0]!.alpha], [0, 1]);
    assert.equal(fade[1]!.segment.index, 1);
    assert.ok(Math.abs(fade[1]!.alpha - 0.5) < 1e-6);
    assert.ok(Math.abs(fade[1]!.zoomScale - (1 + 0.1 * (0.25 / 3))) < 1e-6);

    // End of still1 zoom reaches 1.1x; still2 with motion "none" stays at 1.0x
    const endStill1 = layersAt(schedule.segments, 5.49);
    assert.equal(endStill1[0]!.segment.index, 1);
    assert.ok(endStill1[0]!.zoomScale > 1.09 && endStill1[0]!.zoomScale <= 1.1);
    const inStill2 = layersAt(schedule.segments, 6.5);
    assert.deepEqual([inStill2[0]!.segment.index, inStill2[0]!.zoomScale], [2, 1]);

    // Aspect fitting inside 1280x720 leaves pillarboxes on 1024x1024 and scales around center on zoom
    assert.deepEqual(fitRect(1024, 1024, 1280, 720, 1), { x: 280, y: 0, width: 720, height: 720 });
    const zoomed = fitRect(1024, 1024, 1280, 720, 1.1);
    assert.ok(Math.abs(zoomed.x - 244) < 1e-9 && Math.abs(zoomed.y + 36) < 1e-9 && Math.abs(zoomed.width - 792) < 1e-9 && Math.abs(zoomed.height - 792) < 1e-9);

    // A wide picture filling a tall frame: the middle, its left edge or its right one.
    assert.deepEqual([undefined, 0, 1].map((cropX) => Math.round(fitRect(1920, 1080, 720, 1280, 1, "fill", cropX).x) + 0), [-778, 0, -1556]);
    assert.equal(fitRect(1080, 1920, 1280, 720, 1, "fit", 0).x, 437.5);

    // Video sample timestamps for clip1 stay monotonic across [0..3) at 30fps -> 90 frames from 1.000s to 3.967s, each read a moment later (frame-times.test.ts)
    const stamps = segmentSampleTimestamps(schedule, 0);
    assert.equal(stamps.length, 90);
    assert.ok(stamps.every((time, frame) => Math.abs(time - (1 + frame / 30)) <= 0.001 + 1e-6));
});

test("caption metrics, CJK/Latin wrapping, active windows and bottom-up layout match server styling", () => {
    const landscape = captionMetrics(1280, 720);
    assert.deepEqual(landscape, {
        fontSize: 43,
        outlineWidth: 3,
        marginV: Math.round(720 * 0.08),
        marginH: Math.round(1280 * 0.07),
        maxWidth: 1280 - Math.round(1280 * 0.07) * 2,
        lineHeight: Math.round(43 * 1.25),
    });
    const portrait = captionMetrics(720, 1280);
    assert.equal(portrait.marginV, Math.round(1280 * 0.16), "portrait clears social bottom UI");
    // A clip's captions end higher, but only at the bottom of a portrait video.
    assert.equal(captionMetrics(720, 1280, {}, 0.23).marginV, Math.round(1280 * 0.23));
    assert.equal(captionMetrics(720, 1280, { position: "top" }, 0.23).marginV, portrait.marginV);
    assert.equal(captionMetrics(1280, 720, {}, 0.23).marginV, landscape.marginV);

    const monoMeasure = (line: string) => line.length * 10;
    assert.deepEqual(wrapCaptionLines("Hello brave new world\nSecond line", 115, monoMeasure), ["Hello brave", "new world", "Second line"]);
    assert.deepEqual(wrapCaptionLines("一二三四五六七", 35, monoMeasure), ["一二三", "四五六", "七"], "breaks unspaced CJK text");

    const cues = [
        { text: "Line one\nLine two", startSec: 1, endSec: 4 },
        { text: "Later", startSec: 3, endSec: 6 },
    ];
    assert.equal(activeCaptions(cues, 0.5, 10).length, 0);
    assert.equal(activeCaptions(cues, 3.5, 10).length, 2);
    assert.equal(activeCaptions(cues, 5.0, 5.0).length, 0, "clipped at durationSec");

    const laidOut = layoutCaptions(cues, 2, { width: 1280, height: 720, durationSec: 10 }, monoMeasure);
    assert.deepEqual(laidOut, [
        { text: "Line one", x: 640, y: 720 - landscape.marginV - landscape.lineHeight },
        { text: "Line two", x: 640, y: 720 - landscape.marginV },
    ]);

    const raised = layoutCaptions(cues, 2, { width: 720, height: 1280, durationSec: 10, style: { size: "large" }, bottom: 0.23 }, monoMeasure);
    assert.deepEqual(raised.map(({ y }) => y), [1280 - 294 - Math.round(54 * 1.25), 1280 - 294], "in the lower third, over the 22% that apps cover");

    const smallTop = captionMetrics(1280, 720, { size: "small" });
    assert.equal(smallTop.fontSize, Math.round(720 * 0.045));
    assert.deepEqual(layoutCaptions(cues, 2, { width: 1280, height: 720, durationSec: 10, style: { position: "top", size: "small" } }, monoMeasure), [
        { text: "Line one", x: 640, y: smallTop.marginV + smallTop.lineHeight },
        { text: "Line two", x: 640, y: smallTop.marginV + smallTop.lineHeight * 2 },
    ]);

    const largeCenter = captionMetrics(1280, 720, { size: "large" });
    assert.equal(largeCenter.fontSize, Math.round(720 * 0.075));
    const centerStartY = (720 - 2 * largeCenter.lineHeight) / 2 + largeCenter.lineHeight;
    assert.deepEqual(layoutCaptions(cues, 2, { width: 1280, height: 720, durationSec: 10, style: { position: "center", size: "large" } }, monoMeasure), [
        { text: "Line one", x: 640, y: centerStartY },
        { text: "Line two", x: 640, y: centerStartY + largeCenter.lineHeight },
    ]);
});

test("the spoken word never reaches the words beside it, and no word moves", () => {
    const size = { width: 1080, height: 1920, durationSec: 4 };
    for (const animation of ["pop", "highlight"] as const) for (const text of ["SOMEWHERE ABOVE", "IS FLYING.", "A UNDERSTANDING I"]) {
        const style = { size: "large" as const, animation }, { fontSize, outlineWidth } = captionMetrics(size.width, size.height, style), places = new Map<string, number>();
        for (let frame = 0; frame < 120; frame++) {
            // What is drawn, as [left, right] of each word with its outline, and of the box behind it.
            const drawn = new Map<string, [number, number]>(), measure = (word: string) => word.length * fontSize * (word === " " ? 0.25 : 0.62);
            let shift = 0, scale = 1, box: number[] = [];
            const ctx = new Proxy({
                measureText: (word: string) => ({ width: measure(word) }), translate: (x: number) => { shift = x; }, scale: (x: number) => { scale = x; }, restore: () => { shift = 0; scale = 1; },
                beginPath: () => { box = []; }, moveTo: (x: number) => box.push(x), lineTo: (x: number) => box.push(x), quadraticCurveTo: (_: number, __: number, x: number) => box.push(x),
                fill: () => drawn.set("box", [Math.min(...box), Math.max(...box)]),
                strokeText: (word: string, x: number) => { const half = (measure(word) / 2 + outlineWidth) * scale; drawn.set(word, [shift + x - half, shift + x + half]); },
                fillText: (word: string, x: number) => { const at = Math.round(shift + x); assert.equal(places.get(word) ?? at, at, `${word} moved`); places.set(word, at); },
            } as Record<string, unknown>, { get: (target, key) => target[key as string] ?? (() => undefined), set: () => true }) as unknown as TextCanvasContext;
            drawCaptions(ctx, [{ text, startSec: 0, endSec: 4 }], frame / 30, { ...size, style });
            const sorted = [...drawn.values()].sort((a, b) => a[0] - b[0]);
            assert.equal(sorted.length, text.split(" ").length);
            for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i]![0] - sorted[i - 1]![1] >= 0, `${animation}, "${text}" at ${frame / 30} s: ${sorted[i]![0] - sorted[i - 1]![1]}`);
        }
    }
});

test("in text without spaces the spoken word is drawn last, whole, and the text keeps its spacing", () => {
    const size = { width: 1080, height: 1920, durationSec: 4 };
    const at = (animation: "pop" | "karaoke", timeSec: number) => {
        const style = { size: "large" as const, animation }, { fontSize } = captionMetrics(size.width, size.height, style), drawn: { word: string; x: number }[] = [];
        let shift = 0;
        const ctx = new Proxy({
            measureText: (word: string) => ({ width: [...word].length * fontSize }), translate: (x: number) => { shift = x; }, restore: () => { shift = 0; },
            fillText: (word: string, x: number) => drawn.push({ word, x: shift + x }),
        } as Record<string, unknown>, { get: (target, key) => target[key as string] ?? (() => undefined), set: () => true }) as unknown as TextCanvasContext;
        drawCaptions(ctx, [{ text: "说到什么画面", startSec: 0, endSec: 3 }], timeSec, { ...size, style });
        const places = [...drawn].sort((a, b) => a.x - b.x);
        return { last: drawn.at(-1)!.word, words: places.map(({ word }) => word), room: (places[1]!.x - places[0]!.x) / fontSize - 2 };
    };
    const first = at("pop", 0.1);
    assert.deepEqual([first.last, first.words], ["说到", ["说到", "什么", "画面"]]);
    assert.equal(at("pop", 1.5).last, "什么");
    assert.ok(Math.abs(first.room) < 1e-6 && Math.abs(at("karaoke", 0.1).room) < 1e-6);
    assert.ok(popScale(1, 200, 100, true) > 1 && popScale(1, 200, 100, true) < popScale(1, 200, 100));
});

test("BS.1770 loudness meter, true peak, ducking envelope and gain leveling", () => {
    // Silence stays at -Infinity and receives 0 dB gain
    const silent = [new Float32Array(48_000), new Float32Array(48_000)];
    const silentMeasured = measureLoudness(silent, 48_000);
    assert.equal(silentMeasured.integrated, -Infinity);
    assert.equal(silentMeasured.truePeak, -Infinity);
    assert.equal(loudnessGainDb(silentMeasured), 0);

    // A 1 kHz stereo sine at amplitude 0.25 (~-12 dBFS peak, ~-12.04 LUFS integrated) levels cleanly to -16 LUFS
    const channels = sineStereo(997, 0.25, 2.0, 48_000);
    const before = measureLoudness(channels, 48_000);
    assert.ok(before.integrated > -13 && before.integrated < -11, `expected ~-12 LUFS, got ${before.integrated}`);
    assert.ok(Math.abs(before.truePeak - 20 * Math.log10(0.25)) < 0.2, `expected ~-12 dBTP, got ${before.truePeak}`);

    const gainDb = loudnessGainDb(before);
    applyGain(channels, gainDb);
    const after = measureLoudness(channels, 48_000);
    assert.ok(Math.abs(after.integrated + 16) < 0.25, `expected -16 LUFS after leveling, got ${after.integrated}`);

    // Sub-sample true peak catches inter-sample peak > sample peak
    const interSample = [new Float32Array([0, 0, 0, 0, 0, 0.9, 0.9, 0, 0, 0, 0, 0, 0])];
    assert.ok(measureTruePeakDb(interSample) > 20 * Math.log10(0.9));

    // Ducking merges close intervals (< releaseSec) and restores to 1 after releaseSec
    const points = duckingGainPoints(
        [{ startSec: 1, endSec: 2 }, { startSec: 2.2, endSec: 3.5 }],
        6,
        { duckGain: 0.25, attackSec: 0.02, releaseSec: 0.4 },
    );
    assert.deepEqual(points, [
        { timeSec: 0, gain: 1 },
        { timeSec: 0.98, gain: 1 },
        { timeSec: 1, gain: 0.25 },
        { timeSec: 3.5, gain: 0.25 },
        { timeSec: 3.9, gain: 1 },
    ]);
});

test("the loudness of a sound given in pieces is that of the whole", () => {
    // Quiet, loud and silent stretches, so that both gates matter.
    const length = 48_000 * 7 + 1234, loud = (i: number) => (i < 90_000 ? 0.02 : i < 200_000 ? 0.4 : i < 240_000 ? 0 : 0.2);
    const channels = [0, 1].map((side) => Float32Array.from({ length }, (_, i) => loud(i) * Math.sin(i * (0.05 + side * 0.4))));
    const whole = measureLoudness(channels, 48_000);
    for (const size of [997, 48_000, 100_003]) {
        const meter = new LoudnessMeter(48_000);
        for (let at = 0; at < length; at += size) meter.add(channels.map((samples) => samples.subarray(at, at + size)));
        const pieces = meter.result();
        assert.ok(Math.abs(pieces.integrated - whole.integrated) < 1e-9, `${pieces.integrated} and ${whole.integrated}`);
        assert.ok(Math.abs(pieces.truePeak - whole.truePeak) < 1e-9, `${pieces.truePeak} and ${whole.truePeak}`);
    }
    assert.deepEqual(new LoudnessMeter(48_000).result(), { integrated: -Infinity, truePeak: -Infinity });
});

test("one bang doesn't keep a quiet sound quiet: only the bang is turned down", () => {
    const rate = 48_000, bangAt = 3 * rate, make = () => {
        const channels = sineStereo(440, 0.05, 6, rate);
        for (const samples of channels) for (let i = 0; i < 960; i++) samples[bangAt + i] = 0.9 * Math.sin(i * 0.9);
        return channels;
    };
    const channels = make(), meter = new LoudnessMeter(rate);
    meter.add(channels);
    const { gainDb, curve } = levelling(meter, rate);
    assert.ok(curve);
    assert.ok(gainDb > 8, `turned up properly, got ${gainDb} dB`);
    applyLimiter(channels, curve, meter.blockSamples);
    applyGain(channels, gainDb);
    const after = measureLoudness(channels, rate);
    assert.ok(Math.abs(after.integrated + 16) < 1, `about -16 LUFS, got ${after.integrated}`);
    assert.ok(after.truePeak < -1.4, `within the limit, got ${after.truePeak} dBTP`);
    // Away from the bang only the gain is heard: a hundredth of a second before it, and a quarter after.
    const original = make(), linear = 10 ** (gainDb / 20);
    for (const at of [1000, bangAt - 480, bangAt + 960 + rate / 4]) assert.ok(Math.abs(channels[0]![at]! - original[0]![at]! * linear) < 1e-6, `sample ${at}`);

    // Measured and limited in pieces it is the same sound.
    const pieces = make(), size = 100_003, inPieces = new LoudnessMeter(rate), cut = (at: number) => pieces.map((samples) => samples.subarray(at, at + size));
    for (let at = 0; at < pieces[0]!.length; at += size) inPieces.add(cut(at));
    assert.deepEqual(limiterCurve(inPieces, gainDb, rate), curve);
    for (let at = 0; at < pieces[0]!.length; at += size) {
        applyLimiter(cut(at), curve, meter.blockSamples, at);
        applyGain(cut(at), gainDb);
    }
    assert.deepEqual(pieces, channels);

    // The loudness foretold for the limited sound is the one it has.
    assert.ok(Math.abs(meter.result(curve).integrated + gainDb - after.integrated) < 0.1);

    const calm = new LoudnessMeter(rate);
    calm.add(sineStereo(440, 0.05, 1, rate));
    assert.equal(limiterCurve(calm, 6, rate), null, "nothing to limit");
});

test("a volume is the same wherever a chapter begins", () => {
    const points = [{ timeSec: 2, gain: 0 }, { timeSec: 4, gain: 1 }, { timeSec: 4, gain: 0.5 }, { timeSec: 6, gain: 0.5 }];
    assert.deepEqual([0, 2, 3, 3.5, 4, 5, 9].map((at) => gainAt(points, at)), [0, 0, 0.5, 0.75, 0.5, 0.5, 0.5]);
});

test("a clip of a long video is read at the frames it is shown", () => {
    const clips = Array.from({ length: 200 }, (_, index) => ({ assetId: `clip${index}`, crossfade: index % 4 === 3 }));
    const schedule = buildRenderSchedule(renderRequestSchema.parse({ kind: "render", clips }), new Map(clips.map(({ assetId }) => [assetId, { kind: "video" as const, durationSec: 6.03, width: 720, height: 1280 }])));
    const times = schedule.segments.map(({ index }) => segmentSampleTimestamps(schedule, index));
    // Every frame shows one clip, or two while they dissolve.
    const shown = Array.from({ length: schedule.totalFrames }, (_, frame) => layersAt(schedule.segments, frame / schedule.fps).length);
    assert.equal(times.reduce((sum, list) => sum + list.length, 0), shown.reduce((sum, count) => sum + count, 0));
    assert.ok(times.every((list) => list.length >= 180 && list.every((time, index) => !index || time > list[index - 1]!)));
});
