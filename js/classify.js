// 描いた線の見分け。画面に依存しない。単位は画面の短辺、y は上向き
import { clamp, lerp, wrapAngle, smoothstep } from './util.js';

const STEP = 0.006;          // 調べ直す点の間隔
const CORNER = 1.75;         // これより急な曲がりは折り返し(rad)
const SHARPNESS = 0.55;      // 折り返しのうち一点に集まっていてほしい割合
const RETRACE = 3.0;         // 来た線をなぞり返すほどの折り返し
const BEND = 1.0;            // うねり一つに数える曲がり(rad)

export function measure(points) {
  const sums = [0];
  for (let i = 1; i < points.length; i++) {
    sums.push(sums[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  return sums;
}

/** 弧の長さ at の位置。両端の外は接線の向きに延ばす */
export function along(points, sums, at) {
  let i = 1;
  while (i < points.length - 1 && sums[i] < at) i++;
  const a = points[i - 1], b = points[i];
  const k = (at - sums[i - 1]) / (sums[i] - sums[i - 1] || 1);
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k)];
}

export const dedupe = (points) =>
  points.filter((p, i) => !i || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 1e-6);

/** 等間隔の n 点にする(2点以上の線) */
export function resample(points, n) {
  const sums = measure(points);
  return Array.from({ length: n }, (_, i) => along(points, sums, (sums.at(-1) * i) / (n - 1)));
}

/** 手の揺れをならした、等間隔の点の列 */
function tidy(drawn) {
  const points = dedupe(drawn);
  if (points.length < 2) return null;
  const total = measure(points).at(-1);
  const even = resample(points, clamp(Math.round(total / STEP), 2, 600) + 1);
  return even.map((p, i) => {
    const r = Math.min(2, i, even.length - 1 - i);
    let x = 0, y = 0;
    for (let k = i - r; k <= i + r; k++) {
      x += even[k][0];
      y += even[k][1];
    }
    return [x / (2 * r + 1), y / (2 * r + 1)];
  });
}

/** i の前後 w 点の向きの変化 */
function turnAt(p, i, w) {
  const a = p[Math.max(0, i - w)], b = p[i], c = p[Math.min(p.length - 1, i + w)];
  return wrapAngle(Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]));
}

/** 折れ線で大づかみにした時の頂点 */
function simplify(p, tolerance) {
  const keep = [0, p.length - 1];
  const split = (i, j) => {
    const [ax, ay] = p[i], dx = p[j][0] - ax, dy = p[j][1] - ay, d2 = dx * dx + dy * dy || 1;
    let far = 0, at = -1;
    for (let k = i + 1; k < j; k++) {
      const h = clamp(((p[k][0] - ax) * dx + (p[k][1] - ay) * dy) / d2, 0, 1);
      const d = Math.hypot(p[k][0] - ax - dx * h, p[k][1] - ay - dy * h);
      if (d > far) [far, at] = [d, k];
    }
    if (far <= tolerance) return;
    keep.push(at);
    split(i, at);
    split(at, j);
  };
  split(0, p.length - 1);
  return keep.sort((a, b) => a - b).map((i) => p[i]);
}

/**
 * 鋭い折り返しの向きと角度。点がまばらで角が二つに割れても、近ければ一つに数える。
 * 描き始めと終わりの小さな跳ねは数えない
 */
function corners(p) {
  const v = simplify(p, 0.011);
  while (v.length > 2 && Math.hypot(v[1][0] - v[0][0], v[1][1] - v[0][1]) < 0.035) v.splice(1, 1);
  while (v.length > 2 && Math.hypot(v.at(-2)[0] - v.at(-1)[0], v.at(-2)[1] - v.at(-1)[1]) < 0.035) v.splice(-2, 1);
  const found = [];
  let last = null;
  for (let i = 1; i < v.length - 1; i++) {
    const turn = wrapAngle(Math.atan2(v[i + 1][1] - v[i][1], v[i + 1][0] - v[i][0])
      - Math.atan2(v[i][1] - v[i - 1][1], v[i][0] - v[i - 1][0]));
    const near = last && Math.sign(turn) === Math.sign(last.turn)
      && Math.hypot(v[i][0] - last.at[0], v[i][1] - last.at[1]) < 0.045;
    if (near) last.turn += turn;
    else found.push(last = { turn, from: v[i] });
    last.at = v[i];
  }
  // 波の峰はゆるやかに回る。曲がりが一点に集まるものだけを折り返しにする
  const nearest = (q) => p.reduce((best, r, i) => (Math.hypot(r[0] - q[0], r[1] - q[1])
    < Math.hypot(p[best][0] - q[0], p[best][1] - q[1]) ? i : best), 0);
  return found.filter((c) => {
    if (Math.abs(c.turn) < CORNER) return false;
    let peak = 0;
    for (let i = nearest(c.from) - 2; i <= nearest(c.at) + 2; i++) {
      if (i > 0 && i < p.length - 1) peak = Math.max(peak, Math.abs(turnAt(p, i, 3)));
    }
    return peak >= Math.abs(c.turn) * SHARPNESS;
  });
}

/** 向きの変化の合計と、左右に切り替わるうねりの数 */
function turning(p) {
  const dirs = [];
  for (let i = 0; i + 5 < p.length; i += 2) dirs.push(Math.atan2(p[i + 5][1] - p[i][1], p[i + 5][0] - p[i][0]));
  let total = 0, run = 0, peak = 0, side = 0, bends = 0;
  for (let i = 1; i < dirs.length; i++) {
    const d = wrapAngle(dirs[i] - dirs[i - 1]);
    total += d;
    run += d;
    if (!side && Math.abs(run) > 0.3) side = Math.sign(run);
    if (!side) continue;
    if (run * side > peak) peak = run * side;
    else if (peak - run * side > 0.4) {
      if (peak >= BEND) bends++;
      run -= side * peak;
      side = -side;
      peak = Math.max(0, run * side);
    }
  }
  if (peak >= BEND) bends++;
  return { total, bends };
}

/** 閉じた輪か。端は少し離れていても、行き過ぎて重なってもよい */
function isLoop(p, turn) {
  if (Math.abs(turn) < 4.4 || Math.abs(turn) > 8.4) return false;
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (size < 0.07 || size > 0.65) return false;
  const n = p.length, part = Math.ceil(n * 0.3);
  let gap = Infinity, from = 0, to = n - 1;
  for (let i = 0; i < part; i++) {
    for (let j = n - part; j < n; j++) {
      const d = Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]);
      if (d < gap) [gap, from, to] = [d, i, j];
    }
  }
  if (gap > Math.max(0.03, size * 0.28)) return false;
  // つぶれた輪は除く(円=1)
  let area = 0, rim = 0;
  for (let i = from; i <= to; i++) {
    const a = p[i], b = p[i === to ? from : i + 1];
    area += a[0] * b[1] - b[0] * a[1];
    rim += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return (2 * Math.PI * Math.abs(area)) / (rim * rim) > 0.5;
}

/**
 * 線の種類。'fish' | 'shrimp' | 'lotus' | 'weed' | 'reserved'(龍の分) | null(ただの墨)。
 * flick は払いで終わった線
 */
export function classifyStroke(drawn, { flick = false } = {}) {
  const p = tidy(drawn);
  if (!p) return null;
  const length = measure(p).at(-1);
  if (length < 0.08) return null;
  const straight = Math.hypot(p.at(-1)[0] - p[0][0], p.at(-1)[1] - p[0][1]) / length;
  const sharp = corners(p);
  const zigzag = sharp.length >= 2 && sharp.every((c, i) => Math.abs(c.turn) < RETRACE
    && (!i || Math.sign(c.turn) !== Math.sign(sharp[i - 1].turn)));
  if (zigzag) return length >= 0.14 && length <= 1.8 ? 'shrimp' : null;
  const { total, bends } = turning(p);
  if (isLoop(p, total)) return 'lotus';
  if (sharp.length) return null;
  if (length <= 0.35) return straight > 0.5 && bends < 3 ? 'fish' : null;
  if (length < 0.4 || flick) return null;
  if (bends >= 3) return length >= 0.7 ? 'reserved' : null;
  return straight > 0.55 && Math.abs(total) < 3.4 ? 'weed' : null;
}

/** 描き方から決まる小魚の性格。pace: 0 ゆっくり〜1 さっと、bend: 曲げた向きと強さ */
export function strokeTraits(drawn, speed) {
  const p = tidy(drawn);
  const total = p ? turning(p).total : 0;
  return {
    pace: smoothstep(0.2, 1.3, speed),
    bend: Math.sign(total) * clamp((Math.abs(total) - 0.25) / 1.3, 0, 1),
  };
}
