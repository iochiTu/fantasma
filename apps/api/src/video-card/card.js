// @ts-check
/**
 * The card assistants show in the chat for a whole video (video-card.ts): its plan with the price and a button, how far it is, or the
 * finished video with its post text; or for single pictures, clips and voices (show_files). It speaks MCP Apps (protocol 2026-01-26), which Claude and ChatGPT share, and is sent as it stands,
 * inside the page: it may import nothing. The functions above `card` are pure (tests/video-card.test.ts).
 */

/** @typedef {{ version: string, clips: number, credits: number }} Offer */
/** @typedef {{ shot: number, shows: string, voiceover?: string, dialogue?: string, pictureAssetId?: string }} Line */
/** @typedef {{ id: string, kind: "image" | "video" | "audio", url: string, link?: string, width?: number, height?: number }} Shown */
/**
 * What the whole-video tools answer (mcp-productions.ts); only what is shown here.
 * @typedef {{
 *   video?: { id: string, title: string, status: string, step?: string, version: string, aspectRatio: string, lengthSec: number, made?: Record<string, string>, file?: { url: string }, onUsersComputer?: boolean, spentCredits: number },
 *   script?: Line[], price?: { total: number } | null, balance?: number, versions?: Offer[], post?: { caption: string, hashtags: string[] },
 *   files?: Shown[], title?: string, link?: string,
 * }} Answer
 */
/** What only the card gets, in the result's `_meta`: pictures by their asset id, why it waits, whether it is joined on the user's computer. @typedef {{ pictures?: Record<string, string>, waitingFor?: string, long?: boolean, at?: number }} Extra */
/** @typedef {Record<string, any>} Texts */

/** The most pictures shown: more would need scrolling inside the card. */
const MOST_PICTURES = 8;
const MOST_LINES = 4;

/** The texts in the reader's language: "es-MX" gets "es", "zh-TW" the only Chinese there is. @param {Record<string, Texts>} all @param {string | undefined} locale */
export function textsFor(all, locale) {
    const wanted = (locale ?? "en").toLowerCase(), names = Object.keys(all);
    const name = names.find((item) => item.toLowerCase() === wanted) ?? names.find((item) => item.split("-")[0]?.toLowerCase() === wanted.split("-")[0]) ?? "en";
    return { locale: name, texts: /** @type {Texts} */ (all[name]) };
}

/** Like i18next: "a.b" with {{values}}, and _one or _other when there is a `count`. @param {Texts} texts @param {string} locale */
export function translator(texts, locale) {
    return (/** @type {string} */ key, /** @type {Record<string, string | number>} */ values = {}) => {
        const at = (/** @type {string} */ path) => path.split(".").reduce((/** @type {any} */ found, part) => found?.[part], texts);
        const text = (typeof values.count === "number" ? at(`${key}_${new Intl.PluralRules(locale).select(values.count)}`) ?? at(`${key}_other`) : undefined) ?? at(key) ?? key;
        return String(text).replace(/\{\{(\w+)\}\}/g, (_, name) => typeof values[name] === "number" ? new Intl.NumberFormat(locale).format(values[name]) : String(values[name] ?? ""));
    };
}

/** @param {number} seconds */
export const clock = (seconds) => { const whole = Math.max(0, Math.round(seconds)); return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`; };

/** The versions to choose from, the plan's own among them, and what the button will cost. @param {Answer} answer @param {string | undefined} chosen */
export function offer(answer, chosen) {
    const own = { version: answer.video?.version ?? "", clips: 0, credits: answer.price?.total ?? 0 }, versions = answer.versions ?? [];
    const picked = chosen && chosen !== own.version ? versions.find((item) => item.version === chosen) : undefined;
    return { versions: versions.map((item) => item.version === own.version ? { ...item, credits: own.credits } : item), picked: picked ?? own, changesVersion: Boolean(picked) };
}

/** How much of it is made, 0 to 1, from "3 of 6". @param {Record<string, string> | undefined} made @param {string | undefined} step */
export function progress(made, step) {
    if (step === "render" || step === "check") return 1;
    let done = 0, all = 0;
    // Clips take by far the longest.
    for (const [part, text] of Object.entries(made ?? {})) { const [a = 0, b = 0] = text.match(/\d+/g)?.map(Number) ?? [], weight = part === "clips" ? 6 : 1; done += a * weight; all += b * weight; }
    return all ? done / all : 0;
}

/** Seconds until it looks again; nothing for a video that only changes when somebody does something. @param {Answer} answer @param {Extra} extra */
export function lookAgainIn(answer, extra) {
    const { status, step } = answer.video ?? {};
    if (status === "running") return step === "render" ? 8 : 5;
    if (status === "writing") return 5;
    // The assistant may start or change it, or the user's computer appear.
    return status === "planned" || status === "waiting" && extra.waitingFor !== undefined ? 20 : undefined;
}

/** What is posted with it. @param {Answer["post"]} post */
export const postText = (post) => post ? [post.caption, post.hashtags.join(" ")].filter(Boolean).join("\n\n") : "";

/** What the user may want next, as buttons: the words of card.after. @param {Answer} answer @returns {string[]} */
export function choicesAfter({ video, files }) {
    if (video) return video.status === "done" ? ["change", "language", "cover"] : [];
    const kinds = new Set(files?.map(({ kind }) => kind));
    return kinds.has("image") && kinds.size === 1 ? ["another", "animate"] : kinds.size ? ["another"] : [];
}

/** The answer of a tool: its data, or why there is none. @param {any} result @returns {{ answer?: Answer, extra: Extra, problem?: string }} */
export function read(result) {
    let answer = result?.structuredContent;
    if (!answer) try { answer = JSON.parse(result?.content?.[0]?.text); } catch { /* Not ours. */ }
    if (result?.isError || !answer?.video && !answer?.files?.length) return { extra: {}, problem: typeof answer?.error?.message === "string" ? answer.error.message : "" };
    return { answer, extra: result?._meta?.["fantasmai/card"] ?? {} };
}

function card() {
    const all = JSON.parse(document.getElementById("texts")?.textContent ?? "{}"), root = /** @type {HTMLElement} */ (document.querySelector("main"));
    let { locale, texts } = textsFor(all, navigator.language), t = translator(texts, locale);
    /** @type {Answer | undefined} */ let answer;
    /** @type {Extra} */ let extra = {};
    /** @type {string | undefined} */ let version;
    /** @type {Answer["post"]} */ let post;
    let ready = false, busy = false, notice = "", nothing = false, shown = "", failures = 0, renewed = 0;
    /** @type {ReturnType<typeof setTimeout> | undefined} */ let timer;

    // ── The chat around it ──
    /** @type {Map<number, { resolve: (value: any) => void, reject: (error: Error) => void }>} */ const calls = new Map();
    let last = 0;
    const send = (/** @type {object} */ message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
    const request = (/** @type {string} */ method, /** @type {object} */ params) => new Promise((resolve, reject) => { calls.set(++last, { resolve, reject }); send({ id: last, method, params }); });
    /** What the assistant knows afterwards, without being asked to answer. Not every app has it. */
    const tell = (/** @type {string} */ text) => void request("ui/update-model-context", { content: [{ type: "text", text }] }).catch(() => undefined);
    const tool = (/** @type {string} */ name, /** @type {object} */ args) => request("tools/call", { name, arguments: args });

    window.addEventListener("message", ({ source, data }) => {
        if (source !== window.parent || data?.jsonrpc !== "2.0") return;
        if (data.method === undefined) {
            const call = calls.get(data.id);
            calls.delete(data.id);
            if (data.error) call?.reject(new Error(String(data.error.message ?? "")));
            else call?.resolve(data.result);
            return;
        }
        if (data.method === "ui/notifications/tool-result") return take(data.params);
        if (data.method === "ui/notifications/tool-cancelled") { nothing = true; return draw(); }
        if (data.method === "ui/notifications/host-context-changed") { context(data.params); return draw(); }
        if (data.id !== undefined) {
            if (data.method === "ui/resource-teardown") clearTimeout(timer);
            send({ id: data.id, ...(data.method === "ui/resource-teardown" || data.method === "ping" ? { result: {} } : { error: { code: -32601, message: "Method not found" } }) });
        }
    });

    const context = (/** @type {any} */ host) => {
        if (!host) return;
        if (host.theme) document.documentElement.dataset.theme = host.theme;
        for (const [name, value] of Object.entries(host.styles?.variables ?? {})) if (/^--[\w-]+$/.test(name) && typeof value === "string") document.documentElement.style.setProperty(name, value);
        if (host.locale) { ({ locale, texts } = textsFor(all, host.locale)); t = translator(texts, locale); }
        const inset = host.safeAreaInsets;
        if (inset) root.style.margin = [inset.top, inset.right, inset.bottom, inset.left].map((side) => `${Number(side) || 0}px`).join(" ");
    };

    // ── The video ──
    const take = (/** @type {any} */ result) => {
        const next = read(result);
        if (!next.answer) { if (!answer) { nothing = true; draw(); } return next.problem ?? ""; }
        nothing = false;
        ({ answer, extra } = { answer: next.answer, extra: next.extra });
        post = answer.post ?? post;
        if (!answer.versions?.some((item) => item.version === version)) version = undefined;
        draw();
        plan();
        return undefined;
    };
    const plan = () => {
        clearTimeout(timer);
        const seconds = answer && lookAgainIn(answer, extra);
        // Slower the longer the server doesn't answer.
        if (seconds) timer = setTimeout(() => document.hidden ? plan() : void refresh(), seconds * 1000 * Math.min(12, 2 ** failures));
    };
    const refresh = async () => {
        if (answer?.files) {
            try { take(await tool("show_files", { ids: answer.files.map(({ id }) => id), ...(answer.title ? { title: answer.title } : {}) })); } catch { /* The old links stay. */ }
            return;
        }
        if (!answer?.video) return;
        const before = answer.video.status;
        try {
            const problem = take(await tool("get_video", { id: answer.video.id, script: true }));
            failures = problem === undefined ? 0 : failures + 1;
            if (before !== "done" && answer.video.status === "done") tell(`The video ${answer.video.id} is finished, and the user sees it in the card.`);
        } catch { failures++; }
        plan();
    };
    document.addEventListener("visibilitychange", () => { if (!document.hidden && answer && lookAgainIn(answer, extra)) void refresh(); });

    /** Something the user pressed. Their click is the yes, so it starts exactly what the button said. */
    const act = async (/** @type {() => Promise<string | undefined | void>} */ work) => {
        if (busy) return;
        busy = true; notice = ""; draw();
        try {
            const problem = await work();
            if (problem !== undefined) notice = problem ? t("refused", { reason: problem }) : t("unreachable");
        } catch { notice = t("unreachable"); }
        busy = false; draw();
    };
    const start = () => act(async () => {
        const agreed = offer(/** @type {Answer} */ (answer), version), id = answer?.video?.id;
        const problem = take(await tool("get_video", { id, script: true }));
        if (problem !== undefined) return problem;
        if (answer?.video?.status !== "planned") return;
        const now = offer(/** @type {Answer} */ (answer), version);
        // The assistant changed it since this price was shown.
        if (now.picked.credits !== agreed.picked.credits || now.picked.version !== agreed.picked.version) { queueMicrotask(() => { notice = t("changed"); draw(); }); return; }
        const refused = take(await tool("start_video", { id, maxCredits: now.picked.credits, ...(now.changesVersion ? { version: now.picked.version } : {}) }));
        if (refused === undefined) tell(`The user pressed the button in the card and agreed to at most ${now.picked.credits} credits: video ${id} is being made. Don't start it again and don't ask about its price.`);
        return refused;
    });
    const goOn = () => act(async () => {
        const problem = take(await tool("start_video", { id: answer?.video?.id }));
        if (problem === undefined) tell(`The user pressed the button in the card to go on: video ${answer?.video?.id} is being made.`);
        return problem;
    });
    const stop = () => act(async () => {
        const problem = take(await tool("stop_video", { id: answer?.video?.id }));
        if (problem === undefined) tell(`The user stopped the video ${answer?.video?.id} in the card.`);
        return problem;
    });
    const copy = async () => {
        const field = /** @type {HTMLTextAreaElement} */ (document.querySelector("textarea"));
        field.select();
        // The clipboard is closed to pages in some chats; then the text stays selected.
        const done = await navigator.clipboard?.writeText(field.value).then(() => true, () => false) || (() => { try { return document.execCommand("copy"); } catch { return false; } })();
        notice = t(done ? "copied" : "selected"); draw();
    };

    const openLink = (/** @type {string | undefined} */ url) => void request("ui/open-link", { url }).catch(() => { notice = t("unreachable"); draw(); });
    /** Says it in the chat for the user, who pressed the button: the assistant answers. The library takes a list of contents, the specification's text one. */
    const say = (/** @type {string} */ words) => act(async () => {
        const content = { type: "text", text: words };
        await request("ui/message", { role: "user", content: [content] }).catch((error) => { if (/invalid|expected|format|schema/i.test(error.message)) return request("ui/message", { role: "user", content }); throw error; }).catch(() => { notice = t("sayIt", { words }); });
    });

    // ── What is seen ──
    const h = (/** @type {string} */ tag, /** @type {Record<string, any>} */ props = {}, /** @type {(Node | string | false | null | undefined)[]} */ ...children) => {
        const element = document.createElement(tag);
        for (const [name, value] of Object.entries(props)) if (value !== undefined && value !== false) name.startsWith("on") ? element.addEventListener(name.slice(2), value) : element.setAttribute(name, value === true ? "" : String(value));
        element.append(...children.filter((child) => child !== false && child !== null && child !== undefined).map((child) => /** @type {Node | string} */ (child)));
        return element;
    };
    const credits = (/** @type {number} */ count) => t("credits", { count });
    const button = (/** @type {string} */ label, /** @type {() => void} */ onclick, main = false, disabled = false) => h("button", { type: "button", class: main ? "main" : undefined, disabled: busy || disabled, onclick, "data-key": label }, label);
    const text = (/** @type {string} */ words, className = "quiet") => h("p", { class: className }, words);
    /** Pictures stay as they are while the rest is drawn again. @type {Map<string, HTMLElement>} */ const pictures = new Map();
    const pictureGrid = () => {
        const list = (answer?.script ?? []).filter((line) => line.pictureAssetId && extra.pictures?.[line.pictureAssetId]), [w, high] = (answer?.video?.aspectRatio ?? "1:1").split(":");
        if (!list.length) return null;
        const seen = list.length > MOST_PICTURES ? list.slice(0, MOST_PICTURES - 1) : list;
        return h("div", { class: "pictures", style: `--shape: ${Number(w)} / ${Number(high)}` }, ...seen.map((line) => {
            const id = /** @type {string} */ (line.pictureAssetId), known = pictures.get(id) ?? h("img", { src: extra.pictures?.[id], alt: t("picture", { number: line.shot }) });
            pictures.set(id, known);
            return known;
        }), list.length > seen.length && h("div", { class: "more" }, `+${list.length - seen.length}`));
    };
    const script = () => {
        const lines = answer?.script ?? [];
        if (!lines.length) return [];
        return [h("ol", {}, ...lines.slice(0, MOST_LINES).map((line) => h("li", {}, h("span", {}, String(line.shot)), h("span", {}, line.voiceover || line.dialogue || line.shows)))),
            lines.length > MOST_LINES && text(t("more", { count: lines.length - MOST_LINES }))];
    };
    const choices = () => {
        const { versions, picked } = offer(/** @type {Answer} */ (answer), version);
        if (versions.length < 2) return null;
        return h("fieldset", {}, h("legend", {}, t("versions.legend")), h("div", { class: "choices" }, ...versions.map((item) => h("label", {},
            h("input", { type: "radio", name: "version", checked: item.version === picked.version, disabled: busy, "data-key": item.version, onchange: () => { version = item.version; notice = ""; draw(); } }),
            h("span", {}, t(`versions.${item.version}`)), h("span", { class: "quiet" }, credits(item.credits))))));
    };
    /** @type {HTMLElement | undefined} */ let player;
    const play = (/** @type {string} */ url) => player ??= h("video", { src: url, style: `aspect-ratio: ${(answer?.video?.aspectRatio ?? "9:16").replace(":", " / ")}`, controls: true, playsinline: true, preload: "metadata", onerror: () => {
        // Its link has run out, in a chat opened again later.
        if (Date.now() - renewed < 60_000) return;
        renewed = Date.now(); player = undefined; shown = "";
        void refresh();
    } });

    /** What to do next, once there is something to see. */
    const after = () => {
        const next = choicesAfter(/** @type {Answer} */ (answer)), title = answer?.video?.title || answer?.title;
        return next.length > 0 && h("div", {}, text(t("after.ask")), h("div", { class: "actions after" }, ...next.map((key) => button(t(`after.${key}`), () => void say(title ? t("after.about", { title, words: t(`after.say.${key}`) }) : t(`after.say.${key}`))))));
    };
    const renew = () => { if (Date.now() - renewed < 60_000) return; renewed = Date.now(); shown = ""; pictures.clear(); void refresh(); };
    /** One file: a picture to press, or a player. They stay as they are while the rest is drawn again. */
    const file = (/** @type {Shown} */ item, /** @type {number} */ index) => {
        const known = pictures.get(item.id);
        if (known) return known;
        const label = t("file", { number: index + 1 }), shape = item.width && item.height ? `aspect-ratio: ${item.width} / ${item.height}` : undefined;
        const made = item.kind === "image" ? h("button", { type: "button", class: "picture", style: item.width && item.height ? `--ratio: ${item.width / item.height}` : undefined, "aria-label": t("openFile", { number: index + 1 }), onclick: () => openLink(item.link ?? item.url) }, h("img", { src: extra.pictures?.[item.id] ?? item.url, alt: label, style: shape, onerror: renew }))
            : h(item.kind, { src: item.url, controls: true, playsinline: item.kind === "video", preload: "metadata", poster: item.kind === "video" ? extra.pictures?.[item.id] : undefined, style: item.kind === "video" ? shape : undefined, "aria-label": label, onerror: renew });
        pictures.set(item.id, made);
        return made;
    };
    const filesBody = () => {
        const files = answer?.files ?? [], [first] = files;
        return [answer?.title && h("h1", {}, answer.title), h("div", { class: files.length > 1 ? "files many" : "files" }, ...files.map(file)),
            files.length === 1 && h("div", { class: "actions" }, button(t(first?.kind === "video" ? "open" : first?.kind === "audio" ? "openSound" : "openPicture"), () => openLink(first?.url), true), first?.link ? button(t("openPage"), () => openLink(first.link)) : null),
            files.length > 1 && text(t("pressPicture")), after()];
    };

    const body = () => {
        if (answer?.files) return filesBody();
        const { video, price, balance } = /** @type {Answer} */ (answer);
        if (!video) return [];
        const facts = [t(`status.${video.status}`), ...(video.lengthSec ? [clock(video.lengthSec)] : []), video.aspectRatio, ...(answer?.script?.length ? [t("shots", { count: answer.script.length })] : []), ...(video.status !== "planned" && video.status !== "writing" && video.spentCredits ? [t("spent", { credits: credits(video.spentCredits) })] : [])];
        const head = h("div", {}, h("h1", {}, video.title || t("untitled")), text(facts.join(" · ")));
        const actions = (/** @type {(Node | false | null)[]} */ ...items) => h("div", { class: "actions" }, ...items);
        const waits = extra.waitingFor;
        // Not one shot yet: there is nothing to go on with, only a script to wait for or to try again.
        const unwritten = !video.lengthSec;
        switch (video.status) {
            case "writing": return [head, text(t("writing")), actions(answer?.link ? button(t("openPage"), () => openLink(answer?.link)) : null, button(t("stop"), stop))];
            case "planned": {
                const { picked } = offer(/** @type {Answer} */ (answer), version), tooLittle = balance !== undefined && picked.credits > balance;
                return [head, ...script(), price ? choices() : null, extra.long && text(t("longVideo")),
                    !price ? text(t("noPrice")) : tooLittle ? text(t("short", { needed: credits(picked.credits), credits: credits(balance ?? 0) }), "bad") : balance !== undefined && text(t("balance", { credits: credits(balance) })),
                    price && actions(button(busy ? t("starting") : t("make", { credits: credits(picked.credits) }), start, true, tooLittle))];
            }
            case "running": {
                const share = Math.round(progress(video.made, video.step) * 100), counts = Object.entries(video.made ?? {}).filter(([, value]) => !value.endsWith(" of 0"));
                return [head, pictureGrid(), h("div", { class: "bar", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": share, "aria-label": t("status.running") }, h("div", { style: `width: ${Math.max(3, share)}%` })),
                    video.step === "cast" ? text(t("casting")) : video.step === "render" || video.step === "check" ? text(t("joining"))
                        : h("div", { class: "counts quiet" }, ...counts.map(([part, value]) => h("span", {}, `${t(`parts.${part}`)} ${value.replace(" of ", "/")}`))),
                    text(t(extra.long ? "keepOpen" : "closeChat")), actions(answer?.link ? button(t("watch"), () => openLink(answer?.link)) : null, button(t("stop"), stop))];
            }
            case "waiting":
                return [head, pictureGrid(), text(waits === "pictures" ? t("lookAtPictures") : waits === "computer" && extra.long ? t("longVideo") : t(`waits.${waits}`), ""),
                    waits === "pictures" ? actions(button(price?.total ? t("goOnFor", { credits: credits(price.total) }) : t("goOn"), goOn, true), button(t("stop"), stop))
                        : (waits === "renderer" || waits === "credits" || waits === "computer") && actions(button(t("tryAgain"), goOn, true))];
            case "stopped": return [head, pictureGrid(), !unwritten && text(t("stopped")), actions(button(t("goOn"), goOn, true))];
            case "failed": return [head, pictureGrid(), text(t(unwritten ? "notWritten" : "failed")), actions(button(t("tryAgain"), goOn, true))];
            default: {
                const words = postText(post), url = video.file?.url;
                return [head, url ? play(url) : text(t("onComputer")), words && h("textarea", { readonly: true, rows: Math.min(8, words.split("\n").length + Math.floor(words.length / 60)), "aria-label": t("copy") }, words),
                    actions(url ? button(t("open"), () => openLink(answer?.video?.file?.url), true) : null, answer?.link ? button(t("openPage"), () => openLink(answer?.link)) : null, words ? button(t("copy"), () => void copy()) : null), after()];
            }
        }
    };

    const draw = () => {
        const parts = answer ? [...body(), h("p", { class: "quiet", role: "status" }, notice)].filter(Boolean) : nothing ? [text(t("notShown"))] : [h("div", { class: "wait", style: "width: 55%" }), h("div", { class: "wait" }), h("div", { class: "wait", style: "width: 80%" })];
        // Only when something looks different, so that nobody loses their place, and never while the video plays.
        const next = parts.map((part) => typeof part === "object" && part instanceof HTMLElement ? part === player ? "player" : part.outerHTML : "").join("");
        if (next === shown) return;
        shown = next;
        const key = /** @type {HTMLElement | null} */ (document.activeElement)?.dataset?.key, chosen = document.querySelector("textarea")?.selectionEnd;
        if (!notice && parts.length && answer) parts.pop();
        const items = /** @type {Node[]} */ (parts);
        // The player keeps its place in the page, or it would start again.
        if (player && items.includes(player) && player.isConnected) {
            for (const child of [...root.children]) if (child !== player) child.remove();
            const place = items.indexOf(player);
            player.before(...items.slice(0, place)); player.after(...items.slice(place + 1));
        } else root.replaceChildren(...items);
        document.documentElement.lang = locale;
        if (chosen && notice === t("selected")) document.querySelector("textarea")?.select();
        if (key) /** @type {HTMLElement | null} */ (root.querySelector(`[data-key="${CSS.escape(key)}"]`))?.focus();
        // Not only when the next frame is drawn: a chat in the background draws none.
        if (ready) measure();
    };

    let size = "";
    const measure = () => {
        const box = root.getBoundingClientRect(), width = Math.ceil(document.documentElement.clientWidth), height = Math.ceil(box.bottom + window.scrollY + (parseFloat(getComputedStyle(root).marginBottom) || 0));
        if (size !== (size = `${width}x${height}`)) send({ method: "ui/notifications/size-changed", params: { width, height } });
    };
    new ResizeObserver(measure).observe(root);

    draw();
    // The library names itself in appInfo, the specification's example in clientInfo.
    const me = { name: "fantasmai-card", version: "1.0.0" }, able = { availableDisplayModes: ["inline"] };
    request("ui/initialize", { protocolVersion: "2026-01-26", appInfo: me, clientInfo: me, appCapabilities: able, capabilities: {} }).then((/** @type {any} */ host) => {
        context(host?.hostContext);
        ready = true;
        draw();
        measure();
        send({ method: "ui/notifications/initialized", params: {} });
    }).catch(() => undefined);
    // A chat opened again shows the old answer: its links may have run out, and more may have happened since.
    setTimeout(() => { if (answer && extra.at && Date.now() - extra.at > 60_000) void refresh(); }, 1500);
}

if (typeof document !== "undefined") card();
