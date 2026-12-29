/**
 * The see-through page over a "Ranking the funniest … moments" video, which the agent guide's topic "code" gives to assistants
 * to copy: a title on white, a numbered list that says which place is playing, and rings or words over a moment. They change
 * only TITLE, RANKS and EXTRAS. Kept apart so that the local agent's tests can run it as it is.
 */
export const RANKING_PAGE = `<!doctype html><meta charset="utf-8"><style>
html, body { margin: 0; background: transparent }
#title { position: absolute; inset: 0 0 auto; height: 340px; box-sizing: border-box; padding: 120px 80px 0; background: #fff; text-align: center; font: 88px/96px Impact, "Arial Black", sans-serif }
.place, .words { position: absolute; font: 900 72px/1 Arial, sans-serif; color: #fff; -webkit-text-stroke: 12px #000; paint-order: stroke fill; white-space: nowrap }
.place { left: 80px } .place span { margin-left: 18px; font-size: 48px; color: #fff }
.words { transform: translate(-50%, -50%); color: #ff3b30 }
.ring { position: absolute; box-sizing: border-box; border: 16px solid #e2231a; border-radius: 50%; transform: translate(-50%, -50%) }
</style><div id="title"></div><div id="list"></div><div id="extras"></div>
<script>
const TITLE = [["Ranking", "#000"], ["Funniest", "#d9302c"], ["Cat", "#3f8cf4"], ["Moments", "#000"]];
// In playing order, the best last. sec: how long its clip plays, exactly as in render_local_video.
const RANKS = [
  { place: 3, sec: 6, note: "1%" },
  { place: 2, sec: 7, note: "50%" },
  { place: 1, sec: 9, note: "100%" },
];
// Over the clip of a place, from its second at, for so many seconds. x, y: the middle.
const EXTRAS = [
  { place: 3, at: 0, for: 1.5, ring: 480, x: 560, y: 1000 },
  { place: 2, at: 3, for: 2, words: "*judging you*", x: 600, y: 1350 },
];
const colors = { 1: "#ffd54a", 2: "#c3c8d0", 3: "#c98f55" }, add = (parent, kind, text) => { const el = document.createElement("div"); el.className = kind; el.textContent = text ?? ""; return document.getElementById(parent).appendChild(el); };
for (const [word, color] of TITLE) { const el = document.createElement("span"); el.style.color = color; el.textContent = word; document.getElementById("title").append(el, " "); }
let end = 0;
for (const rank of RANKS) { rank.from = end; end += rank.sec; rank.until = end; }
const gap = Math.min(110, 900 / RANKS.length);
for (const rank of [...RANKS].sort((a, b) => a.place - b.place)) {
  const el = add("list", "place", rank.place + "."); el.style.color = colors[rank.place] ?? "#fff"; el.style.top = 500 + (rank.place - 1) * gap + "px";
  rank.el = el.appendChild(document.createElement("span")); rank.el.textContent = rank.note;
}
for (const extra of EXTRAS) {
  const el = extra.el = add("extras", extra.ring ? "ring" : "words", extra.words); el.style.left = extra.x + "px"; el.style.top = extra.y + "px";
  if (extra.ring) el.style.width = el.style.height = extra.ring + "px";
  extra.from = RANKS.find((rank) => rank.place === extra.place).from + extra.at; extra.until = extra.from + extra.for;
}
window.fantasmaiSeek = (t) => { for (const { el, from, until } of [...RANKS, ...EXTRAS]) el.style.visibility = t >= from - 0.001 && t < until - 0.001 ? "visible" : "hidden"; };
window.fantasmaiSeek(0);
</script>`;
