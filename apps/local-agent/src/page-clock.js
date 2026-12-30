/**
 * Runs in a captured page before its own scripts (capture.ts) and takes over its clock, so every frame shows exactly the
 * moment it stands for, however long the computer takes to draw it. Until capture starts, time stands still at 0 while the
 * page loads. Plain JavaScript in one function: it is sent to the page as text.
 */
export function pageClock() {
    const KEY = "__fantasmaiClock";
    if (window[KEY]) return;
    const real = {
        raf: window.requestAnimationFrame.bind(window), timeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
        Date: window.Date, play: HTMLMediaElement.prototype.play, pause: HTMLMediaElement.prototype.pause,
    };
    const started = real.Date.now();
    let now = 0, capturing = false, nextId = 1;

    // ── Clocks ──
    performance.now = () => now;
    const FakeDate = function Date(...args) {
        if (!new.target) return new real.Date(started + now).toString();
        return Reflect.construct(real.Date, args.length ? args : [started + now], new.target);
    };
    FakeDate.prototype = real.Date.prototype;
    FakeDate.now = () => started + now;
    FakeDate.parse = real.Date.parse;
    FakeDate.UTC = real.Date.UTC;
    window.Date = FakeDate;

    // ── Timers and animation frames ──
    const timers = new Map();
    let frames = new Map();
    const report = (error) => { real.timeout(() => { throw error; }, 0); };
    const call = (callback, args) => { try { callback(...args); } catch (error) { report(error); } };
    const later = (callback, delay, args, every) => {
        const id = nextId++, run = typeof callback === "function" ? callback : new Function(String(callback));
        const ms = Math.max(0, Number(delay) || 0);
        const timer = { id, run, args, due: now + ms, every: every ? Math.max(1, ms) : 0 };
        timers.set(id, timer);
        // "As soon as possible" timers keep loading going while time stands still.
        if (!capturing && !every && ms <= 4) timer.real = real.timeout(() => { if (timers.delete(id)) call(run, args); }, ms);
        return id;
    };
    const cancel = (id) => {
        const timer = timers.get(id);
        if (timer?.real) real.clearTimeout(timer.real);
        timers.delete(id);
    };
    window.setTimeout = (callback, delay, ...args) => later(callback, delay, args, false);
    window.setInterval = (callback, delay, ...args) => later(callback, delay, args, true);
    window.clearTimeout = cancel;
    window.clearInterval = cancel;
    const runFrames = () => {
        const due = frames;
        frames = new Map();
        for (const callback of due.values()) call(callback, [now]);
    };
    window.requestAnimationFrame = (callback) => {
        const id = nextId++;
        // While loading, frames are drawn for real at time 0, so loaders that wait for one go on.
        if (!capturing && !frames.size) real.raf(() => { if (!capturing) runFrames(); });
        frames.set(id, callback);
        return id;
    };
    window.cancelAnimationFrame = (id) => { frames.delete(id); };
    window.requestIdleCallback = (callback) => later(() => callback({ didTimeout: false, timeRemaining: () => 10 }), 1, [], false);
    window.cancelIdleCallback = cancel;

    // ── CSS animations, transitions and the Web Animations API ──
    const animations = new WeakMap();
    const syncAnimations = () => {
        for (const animation of document.getAnimations()) {
            const known = animations.get(animation);
            try {
                if (animation.playState === "running" && (!known || !known.held)) {
                    animation.pause();
                    animations.set(animation, { held: true, from: now, at: 0, rate: animation.playbackRate });
                    animation.currentTime = animation.playbackRate < 0 ? animation.effect?.getComputedTiming().endTime ?? 0 : 0;
                    if (animation.playbackRate < 0) animations.get(animation).at = animation.currentTime;
                } else if (known?.held) {
                    if (animation.playState === "running") {
                        // The page started it again from where it is.
                        known.at = Number(animation.currentTime) || 0;
                        known.from = now;
                        animation.pause();
                    }
                    const time = known.at + (now - known.from) * known.rate, end = Number(animation.effect?.getComputedTiming().endTime);
                    if (known.rate > 0 && Number.isFinite(end) && time >= end) { animations.set(animation, { held: false }); animation.finish(); } else animation.currentTime = Math.max(0, time);
                }
            } catch { /* an animation without an effect or timeline */ }
        }
        for (const svg of document.querySelectorAll("svg")) {
            if (svg.ownerSVGElement || !svg.querySelector("animate, animateTransform, animateMotion, set")) continue;
            svg.pauseAnimations();
            svg.setCurrentTime(now / 1000);
        }
    };

    // ── <video> and <audio> ──
    const media = new Map();
    HTMLMediaElement.prototype.play = function play() {
        if (!media.get(this)?.playing) media.set(this, { playing: true, from: now, at: this.currentTime });
        return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function pause() {
        media.set(this, { playing: false });
        real.pause.call(this);
    };
    const syncMedia = async () => {
        for (const element of document.querySelectorAll("video, audio")) if (element.autoplay && !media.has(element)) media.set(element, { playing: true, from: now, at: 0 });
        await Promise.all([...media].map(([element, state]) => {
            if (!state.playing || element.tagName !== "VIDEO" || !(element.duration > 0)) return undefined;
            if (!element.paused) real.pause.call(element);
            const time = state.at + ((now - state.from) / 1000) * element.playbackRate;
            const last = element.duration - 0.001, exact = element.loop ? time % element.duration : Math.min(time, last);
            // A millisecond later: WebM rounds its times to one, so at the exact time the frame before is often still there.
            const target = Math.max(exact, Math.min(exact + 0.001, last));
            if (Math.abs(element.currentTime - target) < 0.001) return undefined;
            return new Promise((resolve) => {
                const done = () => { real.clearTimeout(timer); element.removeEventListener("seeked", done); resolve(); };
                const timer = real.timeout(done, 3000);
                element.addEventListener("seeked", done);
                element.currentTime = target;
            });
        }));
    };

    const children = () => [...document.querySelectorAll("iframe")].map((frame) => { try { return frame.contentWindow?.[KEY]; } catch { return undefined; } }).filter(Boolean);
    const drawn = () => new Promise((resolve) => real.raf(() => real.raf(resolve)));

    Object.defineProperty(window, KEY, { value: {
        /** Whether the page says it is ready: `window.fantasmaiReady` false holds the capture; anything else, or nothing, doesn't. */
        ready: () => window.fantasmaiReady !== false,
        begin() {
            capturing = true;
            for (const timer of timers.values()) if (timer.real) { real.clearTimeout(timer.real); timer.real = undefined; }
            for (const child of children()) child.begin();
        },
        /** Moves time on to `ms`, running what was due on the way. `show`: wait until the result is on screen. */
        async advance(ms, show) {
            for (let runs = 0; runs < 100_000; runs++) {
                let next;
                for (const timer of timers.values()) if (timer.due <= ms && (!next || timer.due < next.due)) next = timer;
                if (!next) break;
                now = Math.max(now, next.due);
                if (next.every) next.due += next.every; else timers.delete(next.id);
                call(next.run, next.args);
            }
            now = ms;
            runFrames();
            if (typeof window.fantasmaiSeek === "function") {
                try { await window.fantasmaiSeek(ms / 1000); } catch (error) { report(error); }
            }
            // What the callbacks promised (React renders, resolved awaits) happens before the picture is taken.
            await new Promise((resolve) => { const channel = new MessageChannel(); channel.port1.onmessage = resolve; channel.port2.postMessage(0); });
            syncAnimations();
            await Promise.all([syncMedia(), ...children().map((child) => child.advance(ms, false))]);
            if (show) await drawn();
        },
        /** Fonts and pictures already asked for. */
        async loaded() {
            await document.fonts?.ready;
            await Promise.all([...document.images].filter((image) => image.loading !== "lazy" || image.complete).map((image) => image.decode().catch(() => undefined)));
            await Promise.all([...document.querySelectorAll("video")].filter((video) => video.readyState < 2 && (video.currentSrc || video.src)).map((video) => new Promise((resolve) => {
                video.addEventListener("loadeddata", resolve, { once: true });
                video.addEventListener("error", resolve, { once: true });
                video.preload = "auto";
                real.timeout(resolve, 10_000);
            })));
            syncAnimations();
        },
    } });
    // CSS animations start as the page is drawn: hold them at their first moment while it loads.
    const hold = () => { if (!capturing) { syncAnimations(); real.timeout(hold, 30); } };
    document.addEventListener("DOMContentLoaded", hold);
}
