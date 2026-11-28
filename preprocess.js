// data_processed/*.csv (日次・観測点別集計) を traffic-viewer 用のコンパクトなJSONに変換する
// usage: node preprocess.js [src_dir] [out_file]
//
// 日交通量の推定: 方向ごとに 交通量 × 288 / 有効数（交通量が空欄でなかった5分枠数）
//   - 有効数が MIN_COVER 未満の日は、その方向を欠測（null）にする
//   - 期間を通じてほとんど有効枠のない方向（片方向のみ観測の地点）は 0 として扱う
//   - 有効数の列がない古い形式の CSV では count で代用する
import fs from "node:fs";
import path from "node:path";

const srcDir = process.argv[2] ?? "src_repo/data_processed";
const outFile = process.argv[3] ?? "data/traffic.json";
const SLOTS = 288; // 5分 × 288 = 1日
const MIN_COVER = 0.75; // 有効枠がこれ未満の日は欠測扱い
const ACTIVE_DAYS = 0.1; // 有効な日がこの割合未満の方向は「観測していない方向」とみなす
const DIRS = [
  ["u", "上り"],
  ["d", "下り"],
];
const CLASSES = [
  ["s", "小型交通量"],
  ["l", "大型交通量"],
  ["u", "車種判別不能交通量"],
];
// 出力する系列: 方向(u=上り, d=下り) × 車種(s=小型, l=大型, u=車種判別不能)
const SERIES = DIRS.flatMap(([d, dj]) => CLASSES.map(([c, cj]) => [d + c, `${dj}・${cj}`]));

const parseCSV = (text) => {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter(l => l.length);
  if (!lines.length) return [];
  const head = lines[0].split(",");
  return lines.slice(1).map(l => {
    const v = l.split(",");
    const o = {};
    head.forEach((h, i) => o[h] = v[i] ?? "");
    return o;
  });
};
const num = (s) => s === "" || s == null ? 0 : Number(s);

const files = fs.readdirSync(srcDir).filter(f => /^\d{8}\.csv$/.test(f)).sort();
const days = files.map(f => f.slice(0, 8));
const T = days.length;
const points = new Map();

files.forEach((f, di) => {
  const rows = parseCSV(fs.readFileSync(path.join(srcDir, f), "utf-8"));
  for (const r of rows) {
    const code = r["常時観測点コード"];
    let p = points.get(code);
    if (!p) {
      p = {
        code,
        region: r["地方整備局等番号"],
        pref: r["開発建設部／都道府県コード"],
        road: r["道路種別"],
        cam: r["カメラプリセット位置"] !== "" ? 1 : 0,
        lat: Number(r.lat), lng: Number(r.lng),
        series: Object.fromEntries(SERIES.map(([k]) => [k, new Array(T).fill(null)])),
        seen: new Array(T).fill(false),
        valid: { u: 0, d: 0 }, // 有効だった日数（方向別）
      };
      points.set(code, p);
    }
    p.seen[di] = true;
    for (const [d, dj] of DIRS) {
      const vcol = `${dj}・有効数`;
      const nvalid = vcol in r ? num(r[vcol]) : num(r.count);
      if (nvalid / SLOTS < MIN_COVER) continue;
      p.valid[d]++;
      const k = SLOTS / nvalid;
      for (const [c, cj] of CLASSES) p.series[d + c][di] = Math.round(num(r[`${dj}・${cj}`]) * k);
    }
    if (!p.lat && r.lat) { p.lat = Number(r.lat); p.lng = Number(r.lng); }
  }
});

// 片方向のみ観測の地点: 観測していない方向は、もう一方が有効な日に 0 を入れる
for (const p of points.values()) {
  const seenDays = p.seen.filter(Boolean).length || 1;
  for (const [d] of DIRS) {
    if (p.valid[d] / seenDays >= ACTIVE_DAYS) continue;
    const other = d === "u" ? "d" : "u";
    for (let t = 0; t < T; t++) {
      const on = p.series[other + "s"][t] != null;
      for (const [c] of CLASSES) p.series[d + c][t] = on ? 0 : null;
    }
  }
}

const hasData = (p) => p.series.us.some((v, t) => v != null && p.series.ds[t] != null);
const list = [...points.values()]
  .filter(p => hasData(p) && isFinite(p.lat) && isFinite(p.lng))
  .sort((a, b) => a.code.localeCompare(b.code));

const out = {
  source: "https://github.com/code4fukui/opentraffic/tree/main/data_processed",
  days,
  points: list.map(p => [p.code, p.region, p.pref, p.road, p.cam, +p.lat.toFixed(5), +p.lng.toFixed(5)]),
  ...Object.fromEntries(SERIES.map(([k]) => [k, list.map(p => p.series[k])])),
};
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(out));
console.log(`${T} days, ${list.length} points -> ${outFile} (${(fs.statSync(outFile).size / 1e6).toFixed(1)} MB)`);
