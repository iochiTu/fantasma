/**
 * The page behind animated maps (lines that grow, trains and ships that move along them, areas, dates), which the agent guide's topic
 * "code" gives to assistants to copy: they change only STYLE, LINES, AREAS and SCENE. The map under it is OpenFreeMap's, drawn
 * by MapLibre without its labels (today's names and borders would be wrong in a story about the past); the course of lines and
 * areas comes from OpenStreetMap through Overpass, or from points. Kept apart so that the local agent's tests can run it as it
 * is. Everything is worked out from the time alone in `fantasmaiSeek`, so the preview and the clip show the same.
 */
export const MAP_PAGE = `<!doctype html><meta charset="utf-8"><style>
html, body { margin: 0; overflow: hidden; background: #e8ecea } #map, #map canvas, svg { position: absolute; inset: 0; width: 100vw; height: 100vh }
text { font-family: Arial, "PingFang SC", "Hiragino Sans", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif; font-weight: 800; paint-order: stroke; stroke: #fff; stroke-linejoin: round }
</style><div id="map"></div><svg id="top"></svg><script src="https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.2/dist/maplibre-gl.js"></script>
<script>
const STYLE = "https://tiles.openfreemap.org/styles/positron"; // or bright, liberty, dark
const WATER = "#b7d6e6"; // "" leaves it as the style has it
// osm: the tags of a line's route on OpenStreetMap, which knows today's lines. What is gone: points: [[lat, lon], …] instead.
const LINES = {
  14: { osm: '["route"="subway"]["ref"="14"]', color: "#6a2c91" },
};
const AREAS = {
  city: { osm: '["boundary"="administrative"]["admin_level"="8"]["name"="Paris"]', color: "#f0a43c" },
};
// at: second it starts. for: seconds it takes. until: second it goes. A place is a station of a line above, or [lat, lon].
const SCENE = [
  { at: 0, look: [48.855, 2.35], across: 13 }, // across: kilometres from the left edge to the right
  { at: 0.3, area: "city" },
  { at: 0.5, until: 5, date: "1998", note: "Line 14 opens" },
  { at: 0.8, for: 2, line: 14, from: "Madeleine", to: "Bibliothèque François Mitterrand" },
  { at: 0.8, stop: "Madeleine", side: "left" },
  { at: 2.8, stop: "Bibliothèque François Mitterrand", label: "Bibliothèque" },
  { at: 3, for: 2.5, until: 6, train: 14, from: "Madeleine", to: "Bibliothèque François Mitterrand" },
  { at: 5, date: "2024", note: "It reaches the airport" },
  { at: 5, for: 1.5, look: [48.8, 2.36], across: 44 },
  { at: 6, for: 2, line: 14, from: "Bibliothèque François Mitterrand", to: "Aéroport d'Orly" },
  { at: 8, stop: "Aéroport d'Orly", label: "Orly" },
];
window.fantasmaiReady = false;
const W = innerWidth, H = innerHeight, U = Math.min(W, H) / 1080, looks = SCENE.filter((it) => it.look).sort((a, b) => a.at - b.at), top_ = document.getElementById("top"), stations = {};
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";"), ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); }, far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
// Places on a flat map of the world that is 1 wide.
const flat = ([lat, lon]) => [(lon + 180) / 360, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2];
const zoomOf = ({ look, across }) => Math.log2(40075 * Math.cos(look[0] * Math.PI / 180) * W / (512 * across));
// A line comes in pieces, some of them backwards: puts together those that touch, at either end.
const join = (ways) => {
  const chains = [], left = ways.map((way) => way.geometry.map((p) => flat([p.lat, p.lon]))), touching = (end) => left.findIndex((way) => far(way[0], end) < 1e-9 || far(way.at(-1), end) < 1e-9);
  while (left.length) {
    const chain = left.shift(), before = chains.at(-1)?.at(-1);
    for (;;) {
      if (touching(chain.at(-1)) < 0 && touching(chain[0]) >= 0) chain.reverse();
      const end = chain.at(-1), i = touching(end);
      if (i < 0) break;
      const [way] = left.splice(i, 1);
      chain.push(...(far(way[0], end) < 1e-9 ? way : way.reverse()).slice(1));
    }
    if (before && far(chain.at(-1), before) < far(chain[0], before)) chain.reverse();
    chains.push(chain);
  }
  return chains;
};
const measure = (points) => { let sum = 0; const at = points.map((p, i) => sum += i ? far(p, points[i - 1]) : 0); return { points, at: at.map((d) => d / (sum || 1)), size: sum }; };
const load = async () => {
  const sources = [...Object.values(LINES), ...Object.values(AREAS)].filter((it) => it.osm);
  for (const it of [...Object.values(LINES), ...Object.values(AREAS)]) if (it.points) it.chains = [it.points.map(flat)];
  if (sources.length) {
    const reach = looks.map(({ look: [lat, lon], across }) => { const y = across * Math.max(1, H / W) / 2 / 111, x = across / 2 / 111 / Math.cos(lat * Math.PI / 180); return [lat - y, lon - x, lat + y, lon + x]; });
    const box = [0, 1, 2, 3].map((i) => Math[i < 2 ? "min" : "max"](...reach.map((r) => r[i])).toFixed(4));
    const query = "[out:json][timeout:25][bbox:" + box + "];" + sources.map((it) => "rel" + it.osm + "->.r;.r out geom 1;node(r.r);out;out count;").join("");
    let found;
    for (const server of ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"]) if (!found) found = await fetch(server, { method: "POST", body: new URLSearchParams({ data: query }) }).then((answer) => answer.ok ? answer.json() : undefined).catch(() => undefined);
    if (!found) throw new Error("OpenStreetMap's servers are busy: try again in a minute, or give points instead of osm.");
    let i = 0;
    for (const it of found.elements) {
      if (it.type === "count") { if (!sources[i].chains?.length) throw new Error("OpenStreetMap has nothing here for " + sources[i].osm); i++; }
      else if (it.type === "relation") sources[i].chains = join(it.members.filter((m) => m.type === "way" && m.geometry && !/platform|stop|inner|side_stream/.test(m.role)));
      else if (it.tags?.name) stations[it.tags.name] ??= [it.lat, it.lon];
    }
  }
  for (const line of Object.values(LINES)) line.path = measure(line.chains.flat());
  const style = typeof STYLE === "string" ? await (await fetch(STYLE)).json() : STYLE;
  style.layers = style.layers.filter((layer) => layer.type !== "symbol" && layer["source-layer"] !== "boundary");
  if (WATER) for (const layer of style.layers) if (layer["source-layer"] === "water" && layer.type === "fill") layer.paint = { ...layer.paint, "fill-color": WATER };
  window.map = new maplibregl.Map({ container: "map", style, interactive: false, attributionControl: false, fadeDuration: 0, center: [looks[0].look[1], looks[0].look[0]], zoom: zoomOf(looks[0]), canvasContextAttributes: { preserveDrawingBuffer: true } });
  await new Promise((ok) => map.once("load", ok));
  await window.fantasmaiSeek(0);
};
const place = (name) => { if (Array.isArray(name)) return flat(name); if (!stations[name]) { const alike = (other) => name.split(/[^\\p{L}]+/u).filter((word) => word.length > 1 && other.includes(word)).length; throw new Error("No station is called " + name + ". There are: " + Object.keys(stations).sort((a, b) => alike(b) - alike(a)).join(", ")); } return flat(stations[name]); };
// How far along a line, 0 to 1, the point nearest to a place is; and the part of a line between two such points.
const along = ({ points, at }, name, other) => {
  if (name === undefined) return other;
  const p = place(name); let best = [Infinity, 0];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]], d = far(a, b) || 1, k = Math.min(1, Math.max(0, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / d / d));
    const away = far(p, [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
    if (away < best[0]) best = [away, at[i - 1] + (at[i] - at[i - 1]) * k];
  }
  return best[1];
};
const part = ({ points, at }, a, b) => {
  const point = (k) => { let i = at.findIndex((d) => d >= k); if (i < 1) i = i ? at.length - 1 : 1; const s = (k - at[i - 1]) / (at[i] - at[i - 1] || 1); return points[i].map((v, c) => points[i - 1][c] + (v - points[i - 1][c]) * s); };
  const [from, to] = a < b ? [a, b] : [b, a], cut = [point(from), ...points.filter((_, i) => at[i] > from && at[i] < to), point(to)];
  return a < b ? cut : cut.reverse();
};
window.fantasmaiSeek = async (t) => {
  let [cx, cy] = flat(looks[0].look), zoom = zoomOf(looks[0]);
  // The middle moves with the size, so that a long zoom goes straight to its place instead of past it.
  for (const it of looks.slice(1)) if (t > it.at) { const e = ease((t - it.at) / (it.for ?? 0.001)), [x, y] = flat(it.look), by = zoomOf(it) - zoom, k = Math.abs(by) < 0.01 ? e : (1 - 2 ** (-by * e)) / (1 - 2 ** -by); cx += (x - cx) * k; cy += (y - cy) * k; zoom += by * e; }
  map.jumpTo({ center: [cx * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * cy))) * 180 / Math.PI], zoom });
  // Time stands still in here, so wait for the map's pictures by messages, not by a timer.
  for (map.redraw(); !map.areTilesLoaded(); map.redraw()) await new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = ok; c.port2.postMessage(0); });
  const S = 512 * 2 ** zoom, on = ([x, y]) => [((x - cx) * S + W / 2).toFixed(1), ((y - cy) * S + H / 2).toFixed(1)], d = (points) => "M" + points.map(on).join("L");
  const shape = (path, color, width, more = "") => '<path d="' + path + '" fill="none" stroke="' + color + '" stroke-width="' + width * U + '" stroke-linejoin="round" ' + more + "/>";
  const write = (text, x, y, size, color, anchor = "start") => '<text x="' + x + '" y="' + y + '" font-size="' + size * U + '" stroke-width="' + size * U / 6 + '" fill="' + color + '" text-anchor="' + anchor + '">' + esc(text) + "</text>";
  const layers = { area: "", line: "", train: "", stop: "", text: "" };
  for (const it of SCENE) {
    if (it.look || t < it.at || t >= (it.until ?? Infinity)) continue;
    const go = ease((t - it.at) / (it.for ?? 1)), seen = Math.min(1, (t - it.at) / 0.4, ((it.until ?? Infinity) - t) / 0.3), add = (layer, svg) => { layers[layer] += '<g opacity="' + seen.toFixed(3) + '">' + svg + "</g>"; };
    if (it.area !== undefined) { const area = AREAS[it.area], color = it.color ?? area.color, path = area.chains.map(d).join("Z") + "Z"; add("area", '<path d="' + path + '" fill="' + color + '" fill-opacity=".28" fill-rule="evenodd"/>' + shape(path, color, 5, 'stroke-dasharray="' + 16 * U + " " + 10 * U + '"')); }
    else if (it.line !== undefined) { const line = LINES[it.line], a = along(line.path, it.from, 0), b = along(line.path, it.to, 1), path = d(part(line.path, a, a + (b - a) * go)); layers.line += shape(path, "#fff", 20, 'stroke-linecap="round"') + shape(path, it.color ?? line.color, 13, it.dashed ? 'stroke-dasharray="' + 22 * U + " " + 14 * U + '"' : 'stroke-linecap="round"'); }
    else if (it.train !== undefined) {
      const { path } = LINES[it.train], long = 110 * U / (path.size * S), a = along(path, it.from, 0), b = along(path, it.to, 1), way = Math.sign(b - a) || 1, head = a + way * Math.min(long, Math.abs(b - a)) + (b - a - way * Math.min(long, Math.abs(b - a))) * go, cars = d(part(path, head - way * Math.min(long, Math.abs(head - a)), head));
      add("train", shape(cars, "#222", 36) + shape(cars, it.color ?? "#ffc91f", 28) + shape(cars, "#33424d", 12, 'stroke-dasharray="' + 14 * U + " " + 8 * U + '" stroke-dashoffset="' + -6 * U + '"'));
    } else if (it.ship !== undefined) {
      const still = Array.isArray(it.ship), path = still ? undefined : LINES[it.ship].path, a = still ? 0 : along(path, it.from, 0), b = still ? 0 : along(path, it.to, 1), spot = (k) => on(still ? flat(it.ship) : part(path, k, Math.min(1, k + 1e-6))[0]).map(Number), at = (p) => spot(a + (b - a) * Math.min(1, Math.max(0, p)));
      // Its bow points where it goes. On a stretch straight up or down, where the whole voyage goes, so that it doesn't turn to and fro.
      const [x, y] = at(go), [x0, y0] = at(go - 0.02), [x1, y1] = at(go + 0.02), dx = Math.abs(x1 - x0) > Math.abs(y1 - y0) / 2 ? x1 - x0 : at(1)[0] - at(0)[0], k = (it.size ?? 1) * U, box = (x, y, w, h, color) => '<path d="M' + x + " " + y + "h" + w + "v" + h + "h" + -w + 'z" fill="' + color + '"/>';
      add("train", '<g transform="translate(' + x + " " + y + ") scale(" + (it.side === "left" || dx < 0 ? -k : k) + " " + k + ')"><path d="M-55 -14V-40H-40V-54H-26V-40H-16V-27H46V-14H60L47 14H-49Z" fill="#fff" stroke="#fff" stroke-width="8" stroke-linejoin="round"/>' + box(-38, -52, 10, 14, "#c8442f") + box(-46, -38, 28, 24, "#f3ead8") + box(-42, -32, 20, 6, "#33424d") + box(-12, -26, 17, 12, "#c79a3f") + box(7, -26, 17, 12, "#5d7f8c") + box(26, -26, 17, 12, "#b7583c") + '<path d="M-55 -14H60L47 14H-49Z" fill="' + (it.color ?? "#2f4858") + '"/></g>');
    } else if (it.stop ?? it.closed) {
      const name = it.stop ?? it.closed, [x, y] = on(place(name)).map(Number), left = it.side === "left";
      add("stop", '<circle cx="' + x + '" cy="' + y + '" r="' + 13 * U + '" fill="' + (it.closed ? "#d8402f" : "#fff") + '" stroke="' + (it.closed ? "#fff" : "#222") + '" stroke-width="' + 6 * U + '"/>' + (it.closed ? shape("M" + (x - 6 * U) + " " + (y - 6 * U) + "l" + 12 * U + " " + 12 * U + "m0 " + -12 * U + "l" + -12 * U + " " + 12 * U, "#fff", 5) : "") + write(it.label ?? (typeof name === "string" ? name : ""), x + (left ? -28 : 28) * U, y + 13 * U, 38, "#222", left ? "end" : "start"));
    } else if (it.name) { const [x, y] = on(place(it.place)); add("text", write(it.name, x, y, it.size ?? 60, it.color ?? "#3c4a52", "middle")); }
    else add("text", write(it.date ?? "", 80 * U, 150 * U, 90, "#1d2b33") + write(it.note ?? "", 82 * U, 215 * U, 44, "#1d2b33"));
  }
  top_.innerHTML = layers.area + layers.line + layers.stop + layers.train + layers.text + write("OpenFreeMap © OpenMapTiles Data from OpenStreetMap", W - 20 * U, 34 * U, 20, "#555", "end");
};
load().then(() => { window.fantasmaiReady = true; }, (error) => { console.error(error); window.fantasmaiReady = true; window.fantasmaiSeek = undefined; });
</script>`;
