/**
 * The page behind 3D explainers (how a thing works, cut open), which the agent guide's topic "code" gives to assistants to copy:
 * a stage with light, camera moves, headline, captions and labels that stay on their models. It has no models to choose from on
 * purpose: the assistant draws its own, and the seed is only there to show how, so everything between "Your models" and "The stage"
 * is replaced. Kept apart so that the local agent's tests can run it as it is. Everything is worked out from the time alone in
 * `fantasmaiSeek`, so the preview and the clip show the same.
 */
export const STAGE_PAGE = `<!doctype html><meta charset="utf-8"><style>
html, body { margin: 0; overflow: hidden } canvas { position: absolute; inset: 0; width: 100vw; height: 100vh }
.words, .label { position: absolute; font-family: "Avenir Next", Arial, "PingFang SC", "Hiragino Sans", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif; font-weight: 900 }
.words { left: 6%; right: 6%; text-align: center; text-wrap: balance; line-height: 1.18; color: #fff; -webkit-text-stroke: .2em #1b1214; paint-order: stroke fill } .words b { color: #ffd84d } .words i { color: #ff7a5c; font-style: normal }
.label { padding: .4em .7em; border-radius: 2em; background: #fffdf6; color: #2a1a16; line-height: 1; white-space: nowrap }
</style><div id="headline" class="words"></div><div id="labels"></div><div id="caption" class="words"></div>
<script type="importmap">{ "imports": { "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js", "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/" } }</script>
<script>window.fantasmaiReady = false; addEventListener("error", () => { window.fantasmaiReady = true; }, true);</script>
<script type="module">
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
const HEADLINE = "How does a seed know<br>which way is <b>down</b>?"; // stays the whole time; "" for none. <b> is yellow, <i> is red
const BACK = { teal: ["#1f4f5a", "#5fa3a6"], blue: ["#1d3b6e", "#6f9bd1"], plum: ["#43295e", "#9a78b8"], ochre: ["#8a5a14", "#e0a94a"], red: ["#6b1f22", "#c96a5a"], green: ["#24523a", "#7db38a"] };

// ---- Tools for your models. Everything is in the same units: at a distance of 14 the picture is 7.5 high, and 4.2 wide in 9:16.
const scene = new THREE.Scene(), soft = (t, at = 0, long = 1) => { const x = Math.min(1, Math.max(0, (t - at) / long)); return x * x * (3 - 2 * x); };
let seed = 7; const random = () => (seed = seed * 16807 % 2147483647) / 2147483647; // the same numbers every time, so the preview and the clip match
const clay = (color, more) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5, ...more });
const model = () => { const group = new THREE.Group(); group.visible = false; scene.add(group); return group; }; // only show() makes it visible, for one moment
const add = (to, shape, material, at = [0, 0, 0]) => { const mesh = new THREE.Mesh(shape, material); mesh.position.set(...at); mesh.castShadow = mesh.receiveShadow = true; to.add(mesh); return mesh; };
const ball = (r) => new THREE.SphereGeometry(r, 48, 32);
// A layer of something cut open: top and bottom are its heights at x. Its cut side faces the camera at z = 0.
const layer = (top, bottom, deep = 3) => { const shape = new THREE.Shape(), xs = Array.from({ length: 161 }, (_, i) => i / 10 - 8); xs.forEach((x, i) => shape[i ? "lineTo" : "moveTo"](x, top(x))); xs.reverse().forEach((x) => shape.lineTo(x, bottom(x))); return new THREE.ExtrudeGeometry(shape, { depth: deep, bevelEnabled: false }).translate(0, 0, -deep); };
// A tube through points (a vessel, a root, a wire). grow(tube, 0 to 1) shows it up to there, with a round end.
const tube = (to, points, r, material) => { const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), mesh = add(to, new THREE.TubeGeometry(curve, 120, r, 16), material); mesh.userData = { curve, end: add(to, ball(r), material) }; add(to, ball(r), material, points[0]); grow(mesh, 1); return mesh; };
const grow = (mesh, k) => { const { curve, end } = mesh.userData, step = Math.round(k * 120); mesh.geometry.setDrawRange(0, step * 96); end.position.copy(curve.getPointAt(step / 120)); };
// A surface: draw it on a canvas of 1024 x 1024. As bumpMap (with color false), light is high and dark is low.
const surface = (draw, repeat = 1, color = true) => { const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1024; draw(canvas.getContext("2d")); const map = new THREE.CanvasTexture(canvas); map.wrapS = map.wrapT = THREE.RepeatWrapping; map.repeat.set(repeat, repeat); map.anisotropy = 8; if (color) map.colorSpace = THREE.SRGBColorSpace; return map; };
const show = (group, { at = [0, 0, 0], turn = [0, 0, 0], size = 1 } = {}) => { group.visible = true; group.position.set(...at); group.rotation.set(...turn); group.scale.setScalar(size); };

// ---- Your models: few, each used in several shots, each with a function that puts it in the state of a moment.
const ground = model(), grains = surface((c) => { c.fillStyle = "#7a5236"; c.fillRect(0, 0, 1024, 1024); for (let i = 0; i < 900; i++) { c.fillStyle = ["#5f3d27", "#94694a", "#6d4830"][i % 3]; c.beginPath(); c.arc(random() * 1024, random() * 1024, 4 + random() * 14, 0, 7); c.fill(); } }, 0.25);
add(ground, layer((x) => 1 + 0.06 * Math.sin(x * 3), () => -6), clay("#ffffff", { map: grains, bumpMap: grains, bumpScale: 3 }));
const bean = model(), white = clay("#f4e6c8"), leaf = clay("#79b655");
add(bean, ball(0.5), clay("#b5633f", { clearcoat: 0.8 })).scale.set(1.3, 0.85, 0.7);
const root = tube(bean, [[0, -0.2, 0.2], [0.05, -1, 0.2], [-0.1, -1.8, 0.2], [0.05, -2.7, 0.2]], 0.1, white), shoot = tube(bean, [[0, 0.2, 0.2], [0.1, 0.8, 0.2], [0, 1.3, 0.2], [0.05, 1.8, 0.2]], 0.09, leaf);
const turned = tube(bean, [[0, -0.2, 0.2], [0, -0.7, 0.2], [-0.4, -1.2, 0.2], [-1.2, -1.35, 0.2], [-2.2, -1.3, 0.2]], 0.1, white); // for a bean on its side: the same root, bent
const plant = (r, s, lying = 0) => { root.visible = root.userData.end.visible = !lying; turned.visible = turned.userData.end.visible = !!lying; grow(lying ? turned : root, r); shoot.visible = shoot.userData.end.visible = s > 0; grow(shoot, s); };
const cell = model(), starch = clay("#ffd35a", { roughness: 0.3 }), rests = Array.from({ length: 15 }, (_, i) => { const row = Math.floor(i / 5); return [(i % 5 - 2) * 0.4 + row % 2 * 0.2 - 0.1, -1.45 + row * 0.34, 0.1 * random()]; });
// See-through things need transparent: true from the start; switching it on later doesn't work.
add(cell, ball(1), clay("#bfe3a8", { transparent: true, opacity: 0.3, depthWrite: false })).scale.set(1.7, 2.1, 1);
const heavy = rests.map((at) => add(cell, ball(0.19), starch, at)), starts = rests.map(() => [(random() - 0.5) * 1.8, (random() - 0.2) * 2, (random() - 0.5) * 0.6]);
const sink = (k) => heavy.forEach((mesh, i) => { const fall = Math.min(1, Math.max(0, k * 1.6 - i * 0.04)) ** 2; mesh.position.set(...rests[i].map((v, c) => starts[i][c] + (v - starts[i][c]) * fall)); });

// ---- The shots, one after another. t counts from the start of the shot. for: its voice's length. camera and look: [from, to].
const SHOTS = [
  { for: 3.6, back: "teal", camera: [[2, 1.6, 15], [0.6, 0.6, 12]], look: [[0, 0, 0], [0, -0.3, 0]],
    captions: [[0, "A seed in the <b>dark</b>"], [1.4, "sends its root <i>down</i>"]],
    draw(t) { show(ground); show(bean, { at: [0, 0, 0.1] }); plant(soft(t, 0.8, 2.4), soft(t, 1.6, 2)); } },
  { for: 3.6, back: "plum", camera: [[0.6, 0.6, 13.5], [-0.4, 0.3, 12]], look: [[0, 0, 0], [0, 0, 0]],
    captions: [[0, "In the tip of the root"], [1.2, "<b>heavy grains</b>"], [2.1, "sink to the <i>bottom</i>"]],
    labels: [{ at: 1.2, text: "starch", on: () => heavy[12], side: [0, -110] }],
    draw(t) { show(cell, { at: [0, 0.95, 0], size: 0.8, turn: [0, 0.1 * Math.sin(t), 0] }); sink(soft(t, 1.1, 1.8)); } },
  { for: 3.8, back: "teal", camera: [[1.6, 1, 14], [0.2, 0.4, 11.5]], look: [[0, -0.4, 0], [0, -0.7, 0]],
    captions: [[0, "Lay it on its <b>side</b>"], [1.4, "and the root <i>turns down</i> again"]],
    draw(t) { show(ground); show(bean, { at: [-0.5, -0.3, 0.1], turn: [0, 0, Math.PI / 2] }); plant(soft(t, 0.6, 2.6), 0, 1); } },
];

// ---- The stage: nothing to change below.
const W = innerWidth, H = innerHeight, U = Math.min(W, H) / 1080, tall = H > W, find = (id) => document.getElementById(id), renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }), camera = new THREE.PerspectiveCamera(30, W / H, 0.1, 200);
renderer.setSize(W, H, false); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.82; document.body.prepend(renderer.domElement);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.45;
const sun = new THREE.DirectionalLight("#ffe8d0", 2.9), rim = new THREE.DirectionalLight("#ffb9a0", 1.5); sun.position.set(-4, 7, 8); rim.position.set(6, 3, -3); scene.add(sun, rim);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 7; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03; Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, far: 40 });
if (tall) camera.setViewOffset(W, H, 0, -0.07 * H, W, H); // the picture sits a little lower, clear of the headline
const backs = Object.fromEntries(Object.entries(BACK).map(([name, [top, bottom]]) => { const canvas = document.createElement("canvas"); canvas.width = Math.round(512 * W / H); canvas.height = 512; const c = canvas.getContext("2d"), fade = c.createLinearGradient(0, 0, 0, 512); fade.addColorStop(0, top); fade.addColorStop(1, bottom); c.fillStyle = fade; c.fillRect(0, 0, canvas.width, 512); c.fillStyle = "#ffffff12"; for (const [x, y, r] of [[0.87, 400, 80], [0.1, 180, 55], [0.55, 470, 45]]) { c.beginPath(); c.arc(x * canvas.width, y, r, 0, 7); c.fill(); } const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace; return [name, map]; }));
Object.assign(find("headline").style, { top: 8.5 * (tall ? 1 : 0.5) + "%", fontSize: (tall ? 72 : 60) * U + "px" }); find("headline").innerHTML = HEADLINE; Object.assign(find("caption").style, { top: (tall ? 71.5 : 78) + "%", fontSize: (tall ? 84 : 66) * U + "px" });
let from = 0; for (const shot of SHOTS) { shot.at = from; from += shot.for; } // render_code_clip's durationSec is the sum
window.fantasmaiSeek = (time) => {
  const shot = SHOTS.findLast((it) => time >= it.at - 1e-4) ?? SHOTS[0], t = Math.max(0, time - shot.at), k = soft(t, 0, shot.for), between = ([a, b]) => a.map((v, i) => v + ((b ?? a)[i] - v) * k);
  for (const it of scene.children) if (it.isGroup) it.visible = false;
  scene.background = backs[shot.back]; shot.draw(t);
  camera.position.set(...between(shot.camera)); camera.lookAt(...between(shot.look)); renderer.render(scene, camera);
  const line = shot.captions?.findLast(([at]) => t >= at); find("caption").innerHTML = line?.[1] ?? ""; if (line) find("caption").style.transform = "scale(" + (0.86 + 0.14 * soft(t, line[0], 0.14)) + ")";
  // on: a mesh, or [x, y, z]. side: how far the label is from it, in pixels of a picture 1080 wide.
  find("labels").innerHTML = (shot.labels ?? []).filter((it) => t >= it.at && t < (it.until ?? Infinity)).map((it) => { const on = it.on(), p = (on.isObject3D ? on.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(...on)).project(camera), [dx, dy] = it.side ?? [0, -90]; return '<div class="label" style="font-size:' + 44 * U + "px;left:" + ((p.x + 1) / 2 * W + dx * U) + "px;top:" + ((1 - p.y) / 2 * H + dy * U) + "px;transform:translate(-50%,-50%) scale(" + soft(t, it.at, 0.2) + ')">' + it.text + "</div>"; }).join("");
};
fantasmaiSeek(0); window.fantasmaiReady = true;
</script>`;
