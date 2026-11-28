// Traffic Viewer — data/traffic.json（preprocess.js で生成）を読み込んで分析表示する
const REGION = { "81": "北海道", "82": "東北", "83": "関東", "84": "北陸", "85": "中部", "86": "近畿", "87": "中国", "88": "四国", "89": "九州", "90": "沖縄" };
const ROAD = { "1": "高速自動車国道", "3": "一般国道" };
const DOW = ["日", "月", "火", "水", "木", "金", "土"];
const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0];
const NS = "http://www.w3.org/2000/svg";

const $ = (s) => document.querySelector(s);
const fmt = (v, d = 0) => v == null || !isFinite(v) ? "—" : v.toLocaleString("ja-JP", { maximumFractionDigits: d, minimumFractionDigits: d });
const pct = (v, d = 1) => v == null || !isFinite(v) ? "—" : (v * 100).toFixed(d) + "%";
const sgnPct = (v, d = 1) => v == null || !isFinite(v) ? "—" : (v >= 0 ? "+" : "") + (v * 100).toFixed(d) + "%";
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const roadName = (r) => ROAD[r] ?? `種別${r}`;
const regionName = (r) => REGION[r] ?? r;

// ---------- data ----------
const D = await (await fetch("data/traffic.json")).json();
const N = D.points.length, T = D.days.length;
const P = D.points.map(([code, region, pref, road, cam, lat, lng], i) => ({ i, code, region, pref, road, cam, lat, lng }));
const dates = D.days.map(s => new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8))));
const dow = dates.map(d => d.getUTCDay());
const dayLabel = (t) => `${D.days[t].slice(0, 4)}/${D.days[t].slice(4, 6)}/${D.days[t].slice(6, 8)}(${DOW[dow[t]]})`;
const toISO = (t) => `${D.days[t].slice(0, 4)}-${D.days[t].slice(4, 6)}-${D.days[t].slice(6, 8)}`;
const fromISO = (s) => { const k = s.replaceAll("-", ""); let t = D.days.findIndex(d => d >= k); return t < 0 ? T - 1 : t; };

const VEH = { all: "全車", s: "小型車", l: "大型車", u: "車種判別不能" };
const DIR = { both: "両方向", u: "上り", d: "下り" };

// 車種・方向の選択に応じた派生系列
//   X.vol: 選択車種×選択方向（分析の主対象）  X.tot / X.lrg: 全車 / 大型（選択方向）→ 大型車比率
//   X.upv / X.bothv: 選択車種の上り / 両方向 → 上り比率
const X = { vol: [], tot: [], lrg: [], upv: [], bothv: [] };
function derive() {
  const cls = S.veh === "all" ? ["s", "l", "u"] : [S.veh];
  const dirs = S.dir === "both" ? ["u", "d"] : [S.dir];
  const sum = (i, keys) => {
    const arrs = keys.map(k => D[k][i]);
    // 方向ごとに欠測がありうるので、構成系列のどれかが欠測なら欠測
    return arrs[0].map((_, t) => {
      let s = 0;
      for (const a of arrs) { if (a[t] == null) return null; s += a[t]; }
      return s;
    });
  };
  for (let i = 0; i < N; i++) {
    X.vol[i] = sum(i, dirs.flatMap(d => cls.map(c => d + c)));
    X.tot[i] = sum(i, dirs.flatMap(d => ["s", "l", "u"].map(c => d + c)));
    X.lrg[i] = sum(i, dirs.map(d => d + "l"));
    X.upv[i] = sum(i, cls.map(c => "u" + c));
    X.bothv[i] = sum(i, ["u", "d"].flatMap(d => cls.map(c => d + c)));
    // 地点ごとの全期間平均（指数化の基準）
    let s = 0, n = 0;
    for (const v of X.vol[i]) if (v != null) { s += v; n++; }
    P[i].base = n ? s / n : null;
  }
}
// センサー異常値の影響を抑えるため比は [0,3] に丸める
const ratio = (i, t) => {
  const v = X.vol[i][t], b = P[i].base;
  if (v == null || !b) return null;
  return Math.min(3, v / b);
};
const metricLabel = () => [S.veh !== "all" || S.dir === "both" ? VEH[S.veh] : "", S.dir !== "both" ? DIR[S.dir] : ""].filter(Boolean).join("・");

// ---------- state ----------
const S = {
  veh: "all", dir: "both",
  region: "", road: "", cam: "",
  a: Math.max(0, T - 28), b: T - 1,
  cmp: "prev", trend: "index", map: "vol",
  sel: null, sortK: "avg", sortAsc: false, q: "",
};

// ---------- filters UI ----------
for (const r of [...new Set(P.map(p => p.region))].sort()) $("#f-region").append(new Option(regionName(r), r));
for (const r of [...new Set(P.map(p => p.road))].sort()) $("#f-road").append(new Option(roadName(r), r));
$("#f-from").min = $("#f-to").min = toISO(0);
$("#f-from").max = $("#f-to").max = toISO(T - 1);
$("#meta").textContent = `${dayLabel(0)} 〜 ${dayLabel(T - 1)}・${N.toLocaleString()} 地点`;

const PRESETS = [["直近7日", 7], ["直近4週", 28], ["直近3か月", 91], ["直近1年", 364], ["全期間", T]];
for (const [label, n] of PRESETS) {
  const b = document.createElement("button");
  b.textContent = label;
  b.onclick = () => setPeriod(Math.max(0, T - n), T - 1);
  $("#presets").append(b);
}
const syncInputs = () => {
  $("#f-veh").value = S.veh; $("#f-dir").value = S.dir;
  $("#f-region").value = S.region; $("#f-road").value = S.road; $("#f-cam").value = S.cam;
  $("#f-from").value = toISO(S.a); $("#f-to").value = toISO(S.b); $("#f-cmp").value = S.cmp;
};
const setPeriod = (a, b) => { S.a = Math.min(a, b); S.b = Math.max(a, b); render(); };
$("#f-veh").onchange = e => { S.veh = e.target.value; derive(); render(); };
$("#f-dir").onchange = e => { S.dir = e.target.value; derive(); render(); };
$("#f-region").onchange = e => { S.region = e.target.value; render(); };
$("#f-road").onchange = e => { S.road = e.target.value; render(); };
$("#f-cam").onchange = e => { S.cam = e.target.value; render(); };
$("#f-from").onchange = e => setPeriod(fromISO(e.target.value), S.b);
$("#f-to").onchange = e => setPeriod(S.a, fromISO(e.target.value));
$("#f-cmp").onchange = e => { S.cmp = e.target.value; render(); };
const seg = (id, key) => $(id).querySelectorAll("button").forEach(btn => btn.onclick = () => {
  $(id).querySelectorAll("button").forEach(x => x.classList.toggle("on", x === btn));
  S[key] = btn.dataset.v; render();
});
seg("#trend-mode", "trend"); seg("#map-mode", "map");
$("#q").oninput = e => { S.q = e.target.value.trim(); renderTable(); };
$("#theme").onclick = () => {
  const dark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "light" : "dark";
  render();
};

// ---------- tooltip ----------
const tip = $("#tip");
const showTip = (html, x, y) => {
  tip.innerHTML = html; tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.min(innerWidth - w - 8, x + 14) + "px";
  tip.style.top = (y + h + 20 > innerHeight ? y - h - 10 : y + 14) + "px";
};
const hideTip = () => { tip.hidden = true; };

// ---------- computations ----------
const cmpRange = () => {
  const len = S.b - S.a + 1;
  const [a, b] = S.cmp === "yoy" ? [S.a - 364, S.b - 364] : [S.a - len, S.a - 1];
  return a < 0 ? null : [a, b];
};
const inFilter = (p) => (!S.region || p.region === S.region) && (!S.road || p.road === S.road) && (S.cam === "" || String(p.cam) === S.cam);

function pointStats(i, a, b) {
  let sv = 0, st = 0, sl = 0, su = 0, sb = 0, n = 0;
  const V = X.vol[i], Tt = X.tot[i], L = X.lrg[i], U = X.upv[i], B = X.bothv[i];
  for (let t = a; t <= b; t++) if (V[t] != null) { sv += V[t]; st += Tt[t]; sl += L[t]; su += U[t]; sb += B[t]; n++; }
  return { n, avg: n ? sv / n : null, totAvg: n ? st / n : null, large: st ? sl / st : null, up: sb ? su / sb : null };
}

function compute() {
  const pts = P.filter(inFilter);
  const cr = cmpRange();
  const len = S.b - S.a + 1;
  const rows = [];
  for (const p of pts) {
    const s = pointStats(p.i, S.a, S.b);
    if (!s.n || !s.avg) continue;
    let chg = null;
    if (cr && s.n >= len * 0.5) {
      const c = pointStats(p.i, cr[0], cr[1]);
      if (c.n >= len * 0.5 && c.avg > 0) chg = s.avg / c.avg - 1;
    }
    rows.push({ p, ...s, chg, cover: s.n });
  }
  // 日別の指数と地点平均
  const idx = new Array(T).fill(null), mean = new Array(T).fill(null), cnt = new Array(T).fill(0);
  for (let t = 0; t < T; t++) {
    let si = 0, sm = 0, n = 0;
    for (const p of pts) {
      const r = ratio(p.i, t);
      if (r == null) continue;
      si += r; sm += X.vol[p.i][t]; n++;
    }
    if (n >= Math.max(3, pts.length * 0.2)) { idx[t] = si / n * 100; mean[t] = sm / n; cnt[t] = n; }
  }
  return { pts, rows, idx, mean, cnt, cr };
}

const movingAvg = (arr, w = 7) => arr.map((_, t) => {
  let s = 0, n = 0;
  for (let k = t - Math.floor(w / 2); k <= t + Math.floor(w / 2); k++) if (arr[k] != null) { s += arr[k]; n++; }
  return n >= Math.ceil(w / 2) && arr[t] != null ? s / n : null;
});
const avgRange = (arr, a, b) => { let s = 0, n = 0; for (let t = a; t <= b; t++) if (arr[t] != null) { s += arr[t]; n++; } return n ? s / n : null; };

// ---------- SVG helpers ----------
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  parent?.append(e);
  return e;
};
const niceTicks = (lo, hi, n = 5) => {
  const span = hi - lo || 1, step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0);
  const ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(10));
  return ticks;
};
const shortNum = (v) => Math.abs(v) >= 1e4 ? (v / 1e4).toLocaleString("ja-JP", { maximumFractionDigits: 1 }) + "万" : v.toLocaleString("ja-JP");

/** 時系列ライン（全期間）。選択期間を帯で表示し、ドラッグで期間選択できる */
function lineChart(host, { series, yfmt = shortNum, band, onBrush, tipTitle = dayLabel, refLine }) {
  host.innerHTML = "";
  const W = host.clientWidth, H = host.clientHeight;
  const m = { l: 52, r: 14, t: 10, b: 26 };
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}` }, host);
  const all = series.flatMap(s => s.values).filter(v => v != null);
  if (!all.length) { host.innerHTML = `<div class="empty">データがありません</div>`; return; }
  let lo = Math.min(...all), hi = Math.max(...all);
  const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  if (refLine != null) { lo = Math.min(lo, refLine); hi = Math.max(hi, refLine); }
  const yt = niceTicks(lo, hi); lo = Math.min(lo, yt[0]); hi = Math.max(hi, yt.at(-1));
  const x = (t) => m.l + (W - m.l - m.r) * (T === 1 ? .5 : t / (T - 1));
  const y = (v) => m.t + (H - m.t - m.b) * (1 - (v - lo) / (hi - lo));
  const gAx = el("g", { class: "axis" }, svg);
  for (const v of yt) {
    el("line", { class: "gridline", x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }, gAx);
    el("text", { x: m.l - 6, y: y(v) + 4, "text-anchor": "end" }, gAx).textContent = yfmt(v);
  }
  if (refLine != null) el("line", { class: "baseline", x1: m.l, x2: W - m.r, y1: y(refLine), y2: y(refLine) }, svg);
  // 月ラベル
  let lastX = -1e9;
  for (let t = 0; t < T; t++) {
    if (D.days[t].slice(6) !== "01") continue;
    const X = x(t); if (X - lastX < 34) continue; lastX = X;
    const mo = +D.days[t].slice(4, 6);
    el("line", { x1: X, x2: X, y1: H - m.b, y2: H - m.b + 4, stroke: css("--text-secondary") }, gAx);
    el("text", { x: X, y: H - 8, "text-anchor": "middle" }, gAx).textContent = mo === 1 || t < 31 ? `${D.days[t].slice(0, 4)}/${mo}` : `${mo}月`;
  }
  if (band) el("rect", { x: x(band[0]) - 1, y: m.t, width: Math.max(2, x(band[1]) - x(band[0]) + 2), height: H - m.t - m.b, fill: css("--series-1"), opacity: .09 }, svg);
  for (const s of series) {
    let d = "", pen = false;
    s.values.forEach((v, t) => {
      if (v == null) { pen = false; return; }
      d += (pen ? "L" : "M") + x(t).toFixed(1) + "," + y(v).toFixed(1); pen = true;
    });
    el("path", { d, fill: "none", stroke: s.color, "stroke-width": s.width ?? 2, "stroke-opacity": s.opacity ?? 1, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
  }
  // hover & brush
  const cross = el("line", { class: "crosshair", y1: m.t, y2: H - m.b, visibility: "hidden" }, svg);
  const dots = series.map(s => el("circle", { r: 4, fill: s.color, stroke: css("--surface-1"), "stroke-width": 2, visibility: "hidden" }, svg));
  const brush = el("rect", { y: m.t, height: H - m.t - m.b, fill: css("--series-2"), opacity: .15, visibility: "hidden" }, svg);
  const hit = el("rect", { x: m.l, y: 0, width: W - m.l - m.r, height: H, fill: "transparent", style: "cursor: crosshair" }, svg);
  const tOf = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = (ev.clientX - r.left) * W / r.width;
    return Math.max(0, Math.min(T - 1, Math.round((px - m.l) / (W - m.l - m.r) * (T - 1))));
  };
  let drag = null;
  hit.addEventListener("pointermove", ev => {
    const t = tOf(ev);
    cross.setAttribute("x1", x(t)); cross.setAttribute("x2", x(t)); cross.setAttribute("visibility", "visible");
    series.forEach((s, k) => {
      const v = s.values[t];
      dots[k].setAttribute("visibility", v == null || s.noDot ? "hidden" : "visible");
      if (v != null) { dots[k].setAttribute("cx", x(t)); dots[k].setAttribute("cy", y(v)); }
    });
    if (drag != null) {
      brush.setAttribute("visibility", "visible");
      brush.setAttribute("x", x(Math.min(drag, t))); brush.setAttribute("width", Math.abs(x(t) - x(drag)) + 1);
    }
    const rowsHtml = series.filter(s => !s.noTip).map(s =>
      `<div class="row"><span><span class="sw" style="background:${s.color}"></span>${s.name}</span><b>${s.values[t] == null ? "—" : s.fmt ? s.fmt(s.values[t]) : fmt(s.values[t])}</b></div>`).join("");
    showTip(`<div><b>${tipTitle(t)}</b></div>${rowsHtml}${onBrush ? `<div class="note" style="margin:4px 0 0">ドラッグで期間を選択</div>` : ""}`, ev.clientX, ev.clientY);
  });
  hit.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); dots.forEach(d => d.setAttribute("visibility", "hidden")); hideTip(); });
  if (onBrush) {
    hit.addEventListener("pointerdown", ev => { drag = tOf(ev); hit.setPointerCapture(ev.pointerId); });
    hit.addEventListener("pointerup", ev => {
      if (drag == null) return;
      const t = tOf(ev), a = Math.min(drag, t), b = Math.max(drag, t);
      drag = null; brush.setAttribute("visibility", "hidden");
      if (b - a >= 1) onBrush(a, b);
    });
  }
}

/** 縦棒（曜日など）: base を基準線に上下へ伸ばす */
function columnChart(host, { labels, values, base = 0, yfmt = (v) => fmt(v), tips }) {
  host.innerHTML = "";
  const W = host.clientWidth, H = host.clientHeight, m = { l: 40, r: 8, t: 18, b: 22 };
  if (!values.some(v => v != null)) { host.innerHTML = `<div class="empty">データがありません</div>`; return; }
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}` }, host);
  const vs = values.filter(v => v != null);
  let lo = Math.min(base, ...vs), hi = Math.max(base, ...vs);
  const pad = (hi - lo) * 0.12 || 1; if (lo < base) lo -= pad; hi += pad;
  const yt = niceTicks(lo, hi, 4); lo = Math.min(lo, yt[0]); hi = Math.max(hi, yt.at(-1));
  const y = (v) => m.t + (H - m.t - m.b) * (1 - (v - lo) / (hi - lo));
  const g = el("g", { class: "axis" }, svg);
  for (const v of yt) {
    el("line", { class: "gridline", x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }, g);
    el("text", { x: m.l - 6, y: y(v) + 4, "text-anchor": "end" }, g).textContent = yfmt(v);
  }
  const bw = (W - m.l - m.r) / labels.length, barW = Math.min(44, bw * 0.62);
  labels.forEach((lab, k) => {
    const cx = m.l + bw * (k + .5), v = values[k];
    el("text", { x: cx, y: H - 6, "text-anchor": "middle" }, g).textContent = lab;
    if (v == null) return;
    const y0 = y(base), y1 = y(v), up = v >= base;
    const h = Math.max(1, Math.abs(y1 - y0)), r = Math.min(4, h / 2), x0 = cx - barW / 2;
    // データ端のみ角丸
    const top = up ? y1 : y0, bot = up ? y0 : y1;
    const d = up
      ? `M${x0},${bot}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + barW - r}Q${x0 + barW},${top} ${x0 + barW},${top + r}V${bot}Z`
      : `M${x0},${top}V${bot - r}Q${x0},${bot} ${x0 + r},${bot}H${x0 + barW - r}Q${x0 + barW},${bot} ${x0 + barW},${bot - r}V${top}Z`;
    const bar = el("path", { d, fill: up ? css("--series-1") : css("--series-2") }, svg);
    const lbl = el("text", { x: cx, y: up ? y1 - 5 : y1 + 13, "text-anchor": "middle", class: "axis" }, svg);
    lbl.innerHTML = `<tspan style="fill:var(--text-primary)">${yfmt(v)}</tspan>`;
    const hitR = el("rect", { x: cx - bw / 2, y: m.t, width: bw, height: H - m.t - m.b, fill: "transparent" }, svg);
    hitR.addEventListener("pointermove", ev => { bar.setAttribute("opacity", .8); showTip(tips?.[k] ?? `<b>${lab}</b> ${yfmt(v)}`, ev.clientX, ev.clientY); });
    hitR.addEventListener("pointerleave", () => { bar.setAttribute("opacity", 1); hideTip(); });
  });
  el("line", { class: "baseline", x1: m.l, x2: W - m.r, y1: y(base), y2: y(base) }, svg);
}

/** 横棒（地域別） */
function barChart(host, { items, onClick, selected }) {
  host.innerHTML = "";
  if (!items.length) { host.innerHTML = `<div class="empty">データがありません</div>`; return; }
  const W = host.clientWidth, m = { l: 56, r: 70, t: 4, b: 4 };
  const rowH = Math.min(26, (host.clientHeight - m.t - m.b) / items.length);
  const H = m.t + m.b + rowH * items.length;
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, style: `height:${H}px` }, host);
  const max = Math.max(...items.map(d => d.v));
  const x = (v) => m.l + (W - m.l - m.r) * v / max;
  items.forEach((d, k) => {
    const yy = m.t + k * rowH, bh = rowH - 6;
    const w = Math.max(2, x(d.v) - m.l), r = Math.min(4, bh / 2);
    el("text", { x: m.l - 8, y: yy + rowH / 2 + 4, "text-anchor": "end", class: "axis" }, svg).innerHTML = `<tspan style="fill:var(--text-primary)">${d.label}</tspan>`;
    const bar = el("path", {
      d: `M${m.l},${yy + 3}H${m.l + w - r}Q${m.l + w},${yy + 3} ${m.l + w},${yy + 3 + r}V${yy + 3 + bh - r}Q${m.l + w},${yy + 3 + bh} ${m.l + w - r},${yy + 3 + bh}H${m.l}Z`,
      fill: selected && selected !== d.key ? css("--series-1-soft") : css("--series-1"),
    }, svg);
    el("text", { x: m.l + w + 6, y: yy + rowH / 2 + 4, class: "axis" }, svg).textContent = fmt(d.v);
    const hit = el("rect", { x: 0, y: yy, width: W, height: rowH, fill: "transparent", style: "cursor:pointer" }, svg);
    hit.addEventListener("pointermove", ev => { bar.setAttribute("opacity", .8); showTip(d.tip, ev.clientX, ev.clientY); });
    hit.addEventListener("pointerleave", () => { bar.setAttribute("opacity", 1); hideTip(); });
    hit.addEventListener("click", () => onClick?.(d.key));
  });
}

// ---------- map ----------
const map = L.map("map", { preferCanvas: true, zoomSnap: 0.5 }).setView([36.5, 137.5], 5);
L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png", {
  attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html">地理院タイル</a>', maxZoom: 18,
}).addTo(map);
const renderer = L.canvas({ padding: 0.3 });
const markers = P.map(p => {
  const mk = L.circleMarker([p.lat, p.lng], { renderer, radius: 4, weight: 1 });
  mk.on("click", () => selectPoint(p.i, false));
  mk.on("mouseover", (e) => mk._tipHtml && showTip(mk._tipHtml, e.originalEvent.clientX, e.originalEvent.clientY));
  mk.on("mouseout", hideTip);
  return mk;
});
const markerLayer = L.layerGroup(markers).addTo(map);

const quantileBins = (vals, k) => {
  const s = vals.filter(v => v != null).sort((a, b) => a - b);
  return Array.from({ length: k - 1 }, (_, j) => s[Math.floor(s.length * (j + 1) / k)] ?? 0);
};
const binOf = (v, edges) => { let k = 0; while (k < edges.length && v >= edges[k]) k++; return k; };

function renderMap(C) {
  const rowOf = new Map(C.rows.map(r => [r.p.i, r]));
  const seq = Array.from({ length: 7 }, (_, k) => css(`--seq-${k}`));
  const div = ["--div-neg-2", "--div-neg-1", "--div-0", "--div-pos-1", "--div-pos-2"].map(css);
  const surface = css("--surface-1"), sel = css("--series-2"), muted = css("--text-secondary");
  let colorOf, legend;
  if (S.map === "vol") {
    const edges = quantileBins(C.rows.map(r => r.avg), 7);
    colorOf = (r) => seq[binOf(r.avg, edges)];
    legend = `平均交通量（${metricLabel()}・台/日・7分位）` + seq.map((c, k) => `<span class="sw" style="background:${c}"></span>${k < 6 ? shortNum(Math.round(edges[k])) : ""}`).join("");
  } else if (S.map === "large") {
    const edges = quantileBins(C.rows.map(r => r.large), 7);
    colorOf = (r) => r.large == null ? null : seq[binOf(r.large, edges)];
    legend = `大型車比率（7分位）` + seq.map((c, k) => `<span class="sw" style="background:${c}"></span>${k < 6 ? pct(edges[k], 0) : ""}`).join("");
  } else {
    const edges = [-0.2, -0.05, 0.05, 0.2];
    colorOf = (r) => r.chg == null ? null : div[binOf(r.chg, edges)];
    legend = C.cr ? `増減率（${S.cmp === "yoy" ? "前年同期" : "直前期間"}比） <span class="sw" style="background:${div[0]}"></span>−20%未満 <span class="sw" style="background:${div[1]}"></span>−5% <span class="sw" style="background:${div[2]}"></span>±5% <span class="sw" style="background:${div[3]}"></span>+5% <span class="sw" style="background:${div[4]}"></span>+20%以上`
      : `比較期間がデータ範囲外のため増減率は表示できません`;
  }
  const maxAvg = Math.max(1, ...C.rows.map(r => r.avg));
  for (const p of P) {
    const mk = markers[p.i], r = rowOf.get(p.i);
    if (!r) {
      mk.setStyle({ radius: 2, fillColor: muted, color: muted, fillOpacity: inFilter(p) ? .35 : 0, opacity: 0 });
      mk._tipHtml = inFilter(p) ? `<b>${p.code}</b><br>選択期間のデータなし` : null;
      continue;
    }
    const c = colorOf(r) ?? muted;
    const isSel = S.sel === p.i;
    mk.setStyle({
      radius: isSel ? 9 : 2.5 + 5.5 * Math.sqrt(r.avg / maxAvg),
      fillColor: isSel ? sel : c, fillOpacity: .9,
      color: isSel ? css("--text-primary") : surface, weight: isSel ? 2 : .8, opacity: 1,
    });
    mk._tipHtml = `<b>${p.code}</b>　${regionName(p.region)}・${roadName(p.road)}<br>
      <div class="row"><span>平均交通量</span><b>${fmt(r.avg)} 台/日</b></div>
      <div class="row"><span>増減率</span><b>${sgnPct(r.chg)}</b></div>
      <div class="row"><span>大型車比率</span><b>${pct(r.large)}</b></div>`;
  }
  if (S.sel != null) markers[S.sel].bringToFront();
  $("#map-legend").innerHTML = legend + `　<span class="sw" style="background:${sel}"></span>選択中`;
}

// ---------- calendar ----------
function renderCalendar(C) {
  const host = $("#c-cal"); host.innerHTML = "";
  const cell = 13, gap = 2, top = 18, left = 22;
  const firstMon = (dow[0] + 6) % 7; // 月曜始まりの行番号
  const weeks = Math.ceil((T + firstMon) / 7);
  const W = left + weeks * (cell + gap) + 4, H = top + 7 * (cell + gap) + 4;
  const svg = el("svg", { width: W, height: H }, host);
  const div = ["--div-neg-2", "--div-neg-1", "--div-0", "--div-pos-1", "--div-pos-2"].map(css);
  const edges = [85, 95, 105, 115];
  ["月", "", "水", "", "金", "", "日"].forEach((l, k) => el("text", { x: 0, y: top + k * (cell + gap) + 10 }, svg).textContent = l);
  for (let t = 0; t < T; t++) {
    const k = t + firstMon, wx = Math.floor(k / 7), wy = k % 7;
    const X = left + wx * (cell + gap), Y = top + wy * (cell + gap);
    if (D.days[t].slice(6) === "01") el("text", { x: X, y: 11 }, svg).textContent = +D.days[t].slice(4, 6) === 1 ? D.days[t].slice(0, 4) : `${+D.days[t].slice(4, 6)}月`;
    const v = C.idx[t];
    const inSel = t >= S.a && t <= S.b;
    const r = el("rect", {
      x: X, y: Y, width: cell, height: cell, rx: 2,
      fill: v == null ? "transparent" : div[binOf(v, edges)],
      stroke: v == null ? css("--border") : inSel ? css("--text-primary") : "none", "stroke-width": inSel ? 1.2 : 1,
      style: "cursor:pointer",
    }, svg);
    r.addEventListener("pointermove", ev => showTip(`<b>${dayLabel(t)}</b><div class="row"><span>交通量指数</span><b>${fmt(v, 1)}</b></div><div class="row"><span>集計地点</span><b>${fmt(C.cnt[t])}</b></div><div class="note" style="margin:4px 0 0">クリックでこの日を選択</div>`, ev.clientX, ev.clientY));
    r.addEventListener("pointerleave", hideTip);
    r.addEventListener("click", () => setPeriod(t, t));
  }
  const lg = document.createElement("div");
  lg.className = "legend";
  lg.innerHTML = `交通量指数 <span class="sw" style="background:${div[0]}"></span>85未満 <span class="sw" style="background:${div[1]}"></span>85–95 <span class="sw" style="background:${div[2]}"></span>95–105 <span class="sw" style="background:${div[3]}"></span>105–115 <span class="sw" style="background:${div[4]}"></span>115以上　枠線＝選択期間`;
  host.append(lg);
}

// ---------- KPI ----------
function renderKPIs(C) {
  const len = S.b - S.a + 1;
  const avgOfAvg = C.rows.length ? C.rows.reduce((s, r) => s + r.avg, 0) / C.rows.length : null;
  let sv = 0, sl = 0;
  for (const r of C.rows) { sv += r.totAvg; sl += r.totAvg * (r.large ?? 0); }
  const curIdx = avgRange(C.idx, S.a, S.b);
  const cmpIdx = C.cr ? avgRange(C.idx, C.cr[0], C.cr[1]) : null;
  const chg = curIdx && cmpIdx ? curIdx / cmpIdx - 1 : null;
  const chgs = C.rows.map(r => r.chg).filter(v => v != null).sort((a, b) => a - b);
  const up = chgs.filter(v => v > 0.05).length, down = chgs.filter(v => v < -0.05).length;
  const kpi = (k, v, d) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${d}</div></div>`;
  $("#kpis").innerHTML = [
    kpi("選択期間", `${len}<small>日</small>`, `${dayLabel(S.a)} 〜 ${dayLabel(S.b)}`),
    kpi("観測点", `${fmt(C.rows.length)}<small>地点</small>`, `フィルタ該当 ${fmt(C.pts.length)} 地点中、期間内にデータあり`),
    kpi(`1地点あたり平均日交通量（${metricLabel()}）`, `${fmt(avgOfAvg)}<small>台/日</small>`, `大型車比率 ${pct(sv ? sl / sv : null)}`),
    kpi(`交通量指数の変化（${S.cmp === "yoy" ? "前年同期比" : "直前期間比"}）`, C.cr ? `<span class="${chg >= 0 ? "chg-pos" : "chg-neg"}">${sgnPct(chg)}</span>` : "—",
      C.cr ? `比較: ${dayLabel(C.cr[0])} 〜 ${dayLabel(C.cr[1])}` : "比較期間がデータ範囲外です"),
    kpi("増加 / 減少した地点", C.cr ? `${fmt(up)}<small>/</small> ${fmt(down)}` : "—", C.cr ? `±5% 超の変化（比較可能 ${fmt(chgs.length)} 地点）` : "比較期間がデータ範囲外です"),
  ].join("");
}

// ---------- charts ----------
function renderTrend(C) {
  const isIdx = S.trend === "index";
  const v = isIdx ? C.idx : C.mean;
  const ma = movingAvg(v, 7);
  $("#trend-note").textContent = isIdx
    ? "各地点の全期間平均を 100 とした指数の全地点平均（地点の増減や欠測の影響を受けにくい）。帯＝選択期間。グラフ上をドラッグして期間を選択できます。"
    : "その日にデータのある観測点の平均日交通量（台/日）。観測点の入れ替わりの影響を受けます。帯＝選択期間。";
  const c1 = css("--series-1"), c2 = css("--series-2");
  // 1年前（364日前＝曜日一致）の7日移動平均を同じ日付位置に重ねる
  const LAG = 364;
  const ly = ma.map((_, t) => t >= LAG ? ma[t - LAG] : null);
  const f = x => fmt(x, isIdx ? 1 : 0);
  $("#trend-legend").innerHTML = `<span class="sw" style="background:${c1}"></span>今年（7日移動平均・細線は日別）
    <span class="sw" style="background:${c2};margin-left:12px"></span>1年前（364日前・曜日一致の7日移動平均）`;
  lineChart($("#c-trend"), {
    series: [
      { name: "日別", values: v, color: c1, width: 1, opacity: .35, fmt: f, noDot: true },
      { name: "1年前", values: ly, color: c2, width: 2, fmt: f },
      { name: "7日移動平均", values: ma, color: c1, width: 2, fmt: f },
    ],
    tipTitle: (t) => {
      const r = ly[t] && ma[t] ? ma[t] / ly[t] - 1 : null;
      return `${dayLabel(t)}${t >= LAG ? `<div class="note" style="margin:0">1年前: ${dayLabel(t - LAG)}${r == null ? "" : `・前年比 <b class="${r >= 0 ? "chg-pos" : "chg-neg"}">${sgnPct(r)}</b>`}</div>` : ""}`;
    },
    yfmt: isIdx ? (x) => fmt(x) : shortNum,
    refLine: isIdx ? 100 : null,
    band: [S.a, S.b],
    onBrush: setPeriod,
  });
}

function dowProfile(pointIdxs, a, b) {
  const sum = Array(7).fill(0), n = Array(7).fill(0);
  for (const i of pointIdxs) {
    const s = pointStats(i, a, b);
    if (!s.avg) continue;
    for (let t = a; t <= b; t++) {
      const v = X.vol[i][t];
      if (v == null) continue;
      sum[dow[t]] += Math.min(3, v / s.avg); n[dow[t]]++;
    }
  }
  return DOW_ORDER.map(d => n[d] ? sum[d] / n[d] * 100 : null);
}

function renderDow(C) {
  const vals = dowProfile(C.rows.map(r => r.p.i), S.a, S.b);
  columnChart($("#c-dow"), { labels: DOW_ORDER.map(d => DOW[d]), values: vals, base: 100, yfmt: v => fmt(v, 0) });
}

function renderRegion(C) {
  const g = new Map();
  for (const r of P.filter(p => (!S.road || p.road === S.road) && (S.cam === "" || String(p.cam) === S.cam))) {
    const s = pointStats(r.i, S.a, S.b);
    if (!s.n || !s.avg) continue;
    const e = g.get(r.region) ?? { s: 0, n: 0 };
    e.s += s.avg; e.n++; g.set(r.region, e);
  }
  const items = [...g].map(([k, e]) => ({
    key: k, label: regionName(k), v: e.s / e.n,
    tip: `<b>${regionName(k)}</b><div class="row"><span>地点平均</span><b>${fmt(e.s / e.n)} 台/日</b></div><div class="row"><span>地点数</span><b>${e.n}</b></div><div class="note" style="margin:4px 0 0">クリックで地域を絞り込み</div>`,
  })).sort((a, b) => b.v - a.v);
  barChart($("#c-region"), { items, selected: S.region, onClick: (k) => { S.region = S.region === k ? "" : k; render(); } });
}

function renderPoint(C) {
  const i = S.sel;
  if (i == null) {
    $("#d-title").textContent = "観測点の詳細";
    $("#d-sub").textContent = "地図または表の観測点をクリックしてください。";
    $("#c-point").innerHTML = `<div class="empty">観測点が未選択です</div>`;
    $("#c-point-dow").innerHTML = "";
    $("#point-legend").innerHTML = "";
    return;
  }
  const p = P[i];
  const s = pointStats(i, S.a, S.b);
  const row = C.rows.find(r => r.p.i === i);
  $("#d-title").textContent = `観測点 ${p.code}`;
  $("#d-sub").innerHTML = `${regionName(p.region)}・${roadName(p.road)}・${p.cam ? "CCTV画像" : "トラカン"}　|　期間平均（${metricLabel()}） <b>${fmt(s.avg)}</b> 台/日・大型 ${pct(s.large)}・上り ${pct(s.up)}・増減 ${sgnPct(row?.chg)}
    　<a href="https://maps.gsi.go.jp/#16/${p.lat}/${p.lng}/" target="_blank" rel="noopener">地理院地図</a>`;
  const vol = X.vol[i];
  const largeR = X.tot[i].map((v, t) => v ? X.lrg[i][t] / v : null);
  const upR = X.bothv[i].map((v, t) => v ? X.upv[i][t] / v : null);
  const LAG = 364;
  const ma = movingAvg(vol);
  const ly = ma.map((_, t) => t >= LAG ? ma[t - LAG] : null);
  const c1 = css("--series-1"), c2 = css("--series-2");
  $("#point-legend").innerHTML = `<span class="sw" style="background:${c1}"></span>今年（7日移動平均・細線は日別）
    <span class="sw" style="background:${c2};margin-left:12px"></span>1年前（364日前の7日移動平均）`;
  lineChart($("#c-point"), {
    series: [
      { name: "日交通量", values: vol, color: c1, width: 1, opacity: .35, noDot: true },
      { name: "1年前", values: ly, color: c2, width: 2 },
      { name: "7日移動平均", values: ma, color: c1, width: 2 },
    ],
    band: [S.a, S.b],
    onBrush: setPeriod,
    tipTitle: (t) => {
      const r = ly[t] && ma[t] ? ma[t] / ly[t] - 1 : null;
      return `${dayLabel(t)}<div class="note" style="margin:0">大型 ${pct(largeR[t])}・上り ${pct(upR[t])}</div>` +
        (t >= LAG ? `<div class="note" style="margin:0">1年前: ${dayLabel(t - LAG)}${r == null ? "" : `・前年比 <b class="${r >= 0 ? "chg-pos" : "chg-neg"}">${sgnPct(r)}</b>`}</div>` : "");
    },
  });
  const prof = dowProfile([i], S.a, S.b);
  columnChart($("#c-point-dow"), { labels: DOW_ORDER.map(d => DOW[d]), values: prof, base: 100, yfmt: v => fmt(v, 0) });
}

// ---------- table ----------
let lastC = null;
function renderTable(C = lastC) {
  const tb = $("#tbl tbody");
  let rows = C.rows.slice();
  if (S.q) rows = rows.filter(r => r.p.code.includes(S.q));
  const key = {
    code: r => r.p.code, region: r => r.p.region, road: r => r.p.road, cam: r => r.p.cam,
    avg: r => r.avg, chg: r => r.chg, large: r => r.large, up: r => r.up, cover: r => r.cover, rank: r => r.avg,
  }[S.sortK];
  rows.sort((a, b) => {
    const x = key(a), y = key(b);
    if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
    return (x < y ? -1 : x > y ? 1 : 0) * (S.sortAsc ? 1 : -1);
  });
  const LIMIT = 500;
  const len = S.b - S.a + 1;
  tb.innerHTML = rows.slice(0, LIMIT).map((r, k) => `<tr data-i="${r.p.i}" class="${r.p.i === S.sel ? "sel" : ""}">
    <td>${k + 1}</td><td>${r.p.code}</td><td>${regionName(r.p.region)}</td><td>${roadName(r.p.road)}</td><td>${r.p.cam ? "CCTV" : "トラカン"}</td>
    <td class="num">${fmt(r.avg)}</td>
    <td class="num ${r.chg == null ? "" : r.chg >= 0 ? "chg-pos" : "chg-neg"}">${sgnPct(r.chg)}</td>
    <td class="num">${pct(r.large)}</td><td class="num">${pct(r.up)}</td><td class="num">${r.cover}/${len}</td></tr>`).join("");
  $("#tbl-note").textContent = `${fmt(rows.length)} 地点${rows.length > LIMIT ? `（上位 ${LIMIT} 件を表示）` : ""}。見出しクリックで並べ替え、行クリックで地図・詳細に表示。増減率は両期間とも半分以上の日にデータがある地点のみ。`;
  document.querySelectorAll("#tbl th").forEach(th => {
    th.classList.toggle("sorted", th.dataset.k === S.sortK);
    th.classList.toggle("asc", th.dataset.k === S.sortK && S.sortAsc);
  });
}
document.querySelectorAll("#tbl th").forEach(th => th.onclick = () => {
  const k = th.dataset.k;
  if (S.sortK === k) S.sortAsc = !S.sortAsc; else { S.sortK = k; S.sortAsc = ["code", "region", "road", "cam"].includes(k); }
  renderTable();
});
$("#tbl tbody").onclick = (e) => {
  const tr = e.target.closest("tr"); if (!tr) return;
  selectPoint(+tr.dataset.i, true);
};

function selectPoint(i, pan) {
  S.sel = S.sel === i && !pan ? null : i;
  if (pan && S.sel != null) map.setView([P[i].lat, P[i].lng], Math.max(map.getZoom(), 10));
  renderMap(lastC); renderPoint(lastC); renderTable(lastC);
  if (pan) $(".detail-card").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ---------- main ----------
function render() {
  syncInputs();
  const C = compute();
  lastC = C;
  if (S.sel === null && C.rows.length && !render.done) S.sel = C.rows.reduce((a, b) => b.avg > a.avg ? b : a).p.i;
  render.done = true;
  renderKPIs(C); renderTrend(C); renderDow(C); renderRegion(C); renderCalendar(C);
  renderMap(C); renderPoint(C); renderTable(C);
}
// URLパラメータで初期状態を指定（例: ?veh=l&dir=u&region=83）
{
  const q = new URLSearchParams(location.search);
  if (VEH[q.get("veh")]) S.veh = q.get("veh");
  if (DIR[q.get("dir")]) S.dir = q.get("dir");
  if (REGION[q.get("region")]) S.region = q.get("region");
}
derive();
render();
let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(render, 150); });
