/**
 * The page behind "cut-out" memes (cats from green-screen clips on one picture, with labels), which the agent guide's topic
 * "code" gives to assistants to copy and fill in: they change only SCENE. Kept apart so that the local agent's tests can run
 * it as it is. It draws each moment in `fantasmaiSeek`, so every clip shows exactly its frame, in the preview too: a clip is asked
 * for a millisecond later, since WebM rounds its times to one and would often answer with the frame before.
 */
export const COLLAGE_PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0}canvas{display:block}video{position:absolute;width:2px;height:2px;opacity:0}</style><canvas id="out" width="1080" height="1920"></canvas>
<script>
// In drawing order. at/until: seconds of the scene. x, y: middle. w: width. from/to: the part of the clip that repeats.
const SCENE = [
  { file: "room.jpg", x: 540, y: 960, w: 1080 },
  { file: "mom.mp4", key: true, x: 230, y: 900, w: 420, label: "*Mom:" },
  { file: "dad.mp4", key: true, x: 850, y: 900, w: 420, flip: true, label: "*Dad:" },
  { file: "me.mp4", key: true, at: 1.5, x: 540, y: 1330, w: 420, from: 0.5, to: 2, label: "*Me:" },
  { text: "“Yayyy!”", at: 2, until: 4, x: 540, y: 1100 },
  { title: "POV: Opening Christmas gifts", y: 330 },
];
const out = document.getElementById("out").getContext("2d");
window.fantasmaiReady = false;
const load = async (item) => {
  if (!item.file) return;
  const video = /\\.(mp4|webm|mov)$/i.test(item.file), el = item.el = document.createElement(video ? "video" : "img");
  el.muted = true; el.preload = "auto"; el.src = item.file; document.body.append(el);
  if (video) await new Promise((ok, no) => { el.onloadeddata = ok; el.onerror = () => no(new Error("Can't read " + item.file)); }); else { await el.decode(); el.remove(); }
  const [w, h] = video ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight];
  item.h = item.w * h / w;
  item.pad = new OffscreenCanvas(Math.round(item.w), Math.round(item.h)).getContext("2d", { willReadFrequently: true });
};
// Takes out the color of the clip's top corners (or keyColor: [r, g, b]), and the green shine it leaves on fur.
const cutOut = (item, { width, height } = item.pad.canvas) => {
  const image = item.pad.getImageData(0, 0, width, height), p = image.data, at = (x, y) => [...p.slice((y * width + x) * 4, (y * width + x) * 4 + 3)];
  const key = item.keyColor ??= at(4, 4), main = key[1] >= key[2] ? 1 : 2, other = 3 - main;
  const strength = (r, i) => r[i + main] - Math.max(r[i], r[i + other]), full = strength(key, 0);
  for (let i = 0; i < p.length; i += 4) {
    const a = Math.min(1, Math.max(0, (0.6 - strength(p, i) / full) / 0.5));
    if (a && a < 1) for (const c of [0, 1, 2]) p[i + c] = (p[i + c] - 0.7 * (1 - a) * key[c]) / (1 - 0.7 * (1 - a));
    p[i + main] = Math.min(p[i + main], a < 1 ? (p[i] + p[i + other]) / 2 : Math.max(p[i], p[i + other]));
    p[i + 3] = 255 * a;
  }
  item.pad.putImageData(image, 0, 0);
};
const write = (text, x, y, size, color) => { out.font = "800 " + size + "px Arial, sans-serif"; out.textAlign = "center"; out.textBaseline = "middle"; if (color === "#fff") { out.lineWidth = size / 5; out.lineJoin = "round"; out.strokeStyle = "#000"; out.strokeText(text, x, y); } out.fillStyle = color; out.fillText(text, x, y); };
window.fantasmaiSeek = async (t) => {
  const shown = SCENE.filter(({ at = 0, until = 1e9 }) => t >= at && t < until);
  await Promise.all(shown.filter(({ el }) => el?.duration).map(({ el, at = 0, from = 0, to = el.duration }) => new Promise((ok) => { el.onseeked = ok; el.currentTime = from + (t - at) % (to - from - 0.02) + 0.001; })));
  for (const item of shown) {
    const { x, y, w, h, el, pad } = item;
    if (el) {
      pad.clearRect(0, 0, w, h); pad.drawImage(el, 0, 0, pad.canvas.width, pad.canvas.height);
      if (item.key) cutOut(item);
      out.save(); out.translate(x, y); if (item.flip) out.scale(-1, 1); out.drawImage(pad.canvas, -w / 2, -h / 2); out.restore();
      if (item.label) write(item.label, x, y + h / 2 - 20, 60, "#fff");
    } else if (item.title) { out.font = "800 64px Arial, sans-serif"; const wide = out.measureText(item.title).width + 60; out.fillStyle = "#fff"; out.beginPath(); out.roundRect(540 - wide / 2, y - 60, wide, 120, 20); out.fill(); write(item.title, 540, y, 64, "#000"); }
    else write(item.text, x, y, 72, "#fff");
  }
};
Promise.all(SCENE.map(load)).then(() => { window.fantasmaiReady = true; });
</script>`;
