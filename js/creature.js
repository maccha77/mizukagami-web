// 線から生まれて水に住むものの共通部分。画面に依存しない。単位は画面の短辺、y は上向き
import { clamp, lerp, smoothstep } from './util.js';
import { resample } from './classify.js';

export const NODES = 24; // 生まれる途中の線の点の数

export class Creature {
  age = 0;
  gone = 0;
  returning = false;
  born = false;      // この更新で生まれきった
  events = [];       // 水に起こす出来事 {x, y, radius, amp}

  /** drawn は描いた点の列、radius は線の半分の太さ */
  constructor(drawn, radius, { birth, leaving }, random) {
    this.random = random;
    this.seed = random();
    this.hue = random() * 0.99;
    this.radius = radius;
    this.birth = birth;
    this.leaving = leaving;
    this.origin = resample(drawn, NODES);
    this.box = null; // 墨の写しの範囲 [x, y, 幅, 高さ](描画側が使う)
  }

  /** 生まれる進み 0〜1 */
  get g() {
    return smoothstep(0.08, this.birth, this.age);
  }

  get grown() {
    return this.age >= this.birth;
  }

  get fade() {
    return 1 - smoothstep(0, this.leaving, this.gone);
  }

  get dead() {
    return this.gone >= this.leaving;
  }

  release() {
    this.returning = true;
  }

  /** 生まれる途中の線: 描いた跡から target へ移る */
  morph(target) {
    const g = this.g;
    return this.origin.map((p, i) => [lerp(p[0], target[i][0], g), lerp(p[1], target[i][1], g)]);
  }

  /** 時間を進める。墨に戻る途中なら false */
  step(dt) {
    this.born = false;
    this.events.length = 0;
    if (this.returning) this.gone += dt;
    if (!this.grown) {
      this.age = Math.min(this.birth, this.age + dt);
      this.born = this.grown;
    }
    return !this.returning;
  }

  /** 画面の大きさが変わった時に、まとめて平行移動する */
  shift(dx, dy) {
    for (const p of this.origin) {
      p[0] += dx;
      p[1] += dy;
    }
    if (this.box) {
      this.box[0] += dx;
      this.box[1] += dy;
    }
  }

  rescale(kx, ky) {
    const [x, y] = this.center;
    this.shift(x * (kx - 1), y * (ky - 1));
  }

  scare() {}
  push() {}
  brush() {}
}

/** 向き a, b の近い方へ rate ぶん寄せる */
export const turnToward = (a, b, rate) => a + clamp(Math.atan2(Math.sin(b - a), Math.cos(b - a)), -rate, rate);
