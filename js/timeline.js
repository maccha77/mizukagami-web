// 四つの刻(朝・雨・夕・夜)の移ろい。画面に依存しない
import { smoothstep, lerp } from './util.js';

export const CYCLE = 180;  // 一巡の目盛り。朝 0、雨 45、夕 90、夜 135
export const PACE = 2;     // 1秒に進む目盛り。一巡は CYCLE / PACE = 90秒

// [時刻, 値] の節目。間はなめらかにつなぎ、最後の節目は次の巡の最初へ戻る
const KEYS = {
  fog:       [[0, 1], [10, 0.85], [44, 0], [168, 0]],
  rain:      [[42, 0], [52, 0.2], [66, 1], [74, 1], [86, 0.2], [95, 0]],
  overcast:  [[40, 0], [56, 1], [80, 1], [97, 0]],
  // 日の高さ 1:朝の位置 0:画面の下へ沈みきる(見えない夜の間に戻る)
  sunHeight: [[0, 0.93], [45, 1], [80, 1], [96, 0.74], [133, 0], [150, 0], [172, 0.93]],
  sunSize:   [[80, 1], [102, 1.9], [145, 1.9], [170, 1]],
  sunVis:    [[0, 0.6], [36, 0.82], [88, 0.82], [102, 1], [126, 1], [135, 0], [170, 0]],
  split:     [[96, 0], [118, 1], [145, 1], [165, 0]],  // 夕の映り込みの伸びと裂け
  dusk:      [[93, 0], [124, 1], [141, 1], [155, 0]],
  stain:     [[129, 0], [141, 1], [168, 1], [179.5, 0]], // 紺が紙を占める割合
  drain:     [[20, 1], [40, 0], [148, 0], [160, 1]],     // 前線の向き 0:染みる 1:抜ける
  moon:      [[127, 0], [134, 1], [175, 1], [179.5, 0]],
  stars:     [[136, 0], [152, 1], [165, 1], [177, 0]],
};

/** どんな入力も 0 以上 CYCLE 未満の時刻にする */
export function wrapTime(value) {
  const t = Number(value);
  if (!Number.isFinite(t)) return 0;
  const m = ((t % CYCLE) + CYCLE) % CYCLE;
  return m < CYCLE ? m : 0;
}

function along(keys, t) {
  let i = keys.findLastIndex(([at]) => at <= t);
  if (i < 0) i = keys.length - 1;
  const [from, a] = keys[i];
  const [to, b] = keys[(i + 1) % keys.length];
  const span = (to - from + CYCLE) % CYCLE;
  return lerp(a, b, smoothstep(0, span, (t - from + CYCLE) % CYCLE));
}

/** 時刻 time の景色 */
export function skyAt(time) {
  const t = wrapTime(time);
  const sky = Object.fromEntries(Object.entries(KEYS).map(([name, keys]) => [name, along(keys, t)]));
  sky.sunVis *= 1 - 0.85 * sky.overcast;
  return sky;
}
