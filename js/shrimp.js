// ぎざぎざの線から生まれる海老。底をゆっくり歩き、驚くと尾を打って後ろへ跳ねる
import { clamp, lerp, wrapAngle, smoothstep } from './util.js';
import { Creature, NODES, turnToward } from './creature.js';
import { measure } from './classify.js';
import { KIND } from './mesh.js';

const FLIP = 0.3;    // 尾を一打ちする時間
const LEAP = 0.085;  // 一打ちで退く距離

export class Shrimp extends Creature {
  curl = 0;
  flips = 0;
  flipT = 0;
  time = 0;
  #pause = 0;
  #walk = 0;
  #wander = 0;

  constructor(drawn, radius, random = Math.random) {
    super(drawn, radius, { birth: 0.85, leaving: 0.45 }, random);
    // 折れ線の端(描き終わり)が頭
    this.origin.reverse();
    const sums = measure(this.origin);
    this.length = lerp(0.115, 0.145, clamp((sums.at(-1) - 0.15) / 0.5, 0, 1)) * (0.94 + 0.12 * random());
    this.x = this.origin.reduce((s, p) => s + p[0], 0) / NODES;
    this.y = this.origin.reduce((s, p) => s + p[1], 0) / NODES;
    const head = this.origin[0], tail = this.origin.at(-1);
    this.heading = Math.atan2(head[1] - tail[1], head[0] - tail[0]);
    this.side = Math.cos(this.heading) >= 0 ? 1 : -1; // 背を上にして曲がる
    this.time = random() * 20;
  }

  get center() {
    return [this.x, this.y];
  }

  /** 頭から尾への反った背骨 */
  spine(n = NODES) {
    const seg = this.length / (n - 1), bend = 1.5 + this.curl * 1.9;
    const points = [[0, 0]];
    let cx = 0, cy = 0;
    for (let i = 1; i < n; i++) {
      const u = (i - 0.5) / (n - 1);
      const a = this.heading + Math.PI + this.side * bend * (u ** 1.6 - 0.28);
      const [x, y] = points[i - 1];
      points.push([x + Math.cos(a) * seg, y + Math.sin(a) * seg]);
    }
    for (const [x, y] of points) {
      cx += x / n;
      cy += y / n;
    }
    return points.map(([x, y]) => [this.x + x - cx, this.y + y - cy]);
  }

  /** 生まれる途中も含めた、今の背骨 */
  get body() {
    return this.grown ? this.spine() : this.morph(this.spine());
  }

  touches(x, y, reach = 0.04) {
    return !this.returning && this.body.some((p) => Math.hypot(p[0] - x, p[1] - y) < reach);
  }

  scare(x, y, radius) {
    if (!this.grown || this.returning || this.flips > 0) return;
    const d = Math.hypot(this.x - x, this.y - y);
    if (d >= radius) return;
    this.flips = d < radius * 0.6 ? 2 : 1;
    this.flipT = 0;
    // 後ろ向きに逃げるので、頭は怖いものの方へ向ける
    this.face = d > 1e-4 ? Math.atan2(y - this.y, x - this.x) : this.heading;
  }

  push(vx, vy) {
    this.x += vx * 0.08;
    this.y += vy * 0.08;
  }

  update(dt, { w, h, vortex }) {
    this.time += dt;
    if (!this.step(dt) || !this.grown) return;
    if (this.born) this.events.push({ x: this.x, y: this.y, radius: 0.025, amp: 0.01 });
    const m = 0.11;
    const outside = (x, y) => x < m || x > w - m || y < m || y > h - m;
    if (this.flips > 0) {
      // 壁を背にしていたら、向き直ってから跳ねる
      const bx = this.x - Math.cos(this.face) * LEAP, by = this.y - Math.sin(this.face) * LEAP;
      if (outside(bx, by)) this.face = Math.atan2(this.y - h / 2, this.x - w / 2);
      this.heading = turnToward(this.heading, this.face, 9 * dt);
      const k = this.flipT / FLIP;
      const next = Math.min(1, (this.flipT + dt) / FLIP);
      const go = (smoothstep(0, 1, next) - smoothstep(0, 1, k)) * LEAP;
      this.x -= Math.cos(this.heading) * go;
      this.y -= Math.sin(this.heading) * go;
      if (this.flipT === 0) this.events.push({ x: this.x, y: this.y, radius: 0.026, amp: 0.022 });
      this.flipT += dt;
      this.curl = Math.sin(Math.PI * next);
      if (this.flipT >= FLIP) {
        this.flips--;
        this.flipT = 0;
        this.curl = 0;
        this.#pause = 1.2;
      }
    } else {
      this.#pause -= dt;
      this.#walk -= dt;
      if (this.#walk <= 0) {
        this.#walk = 3 + this.random() * 5;
        this.#wander = (this.random() - 0.5) * 0.5;
        if (this.random() < 0.5) this.#pause = 1 + this.random() * 2;
      }
      if (outside(this.x, this.y)) {
        this.heading = turnToward(this.heading, Math.atan2(h / 2 - this.y, w / 2 - this.x), 0.7 * dt);
      } else this.heading += this.#wander * dt;
      const pace = this.#pause > 0 ? 0 : 0.017 * (0.7 + 0.3 * Math.sin(this.time * 5));
      this.x += Math.cos(this.heading) * pace * dt;
      this.y += Math.sin(this.heading) * pace * dt;
    }
    if (vortex) {
      const vx = this.x - vortex.x, vy = this.y - vortex.y, d = Math.hypot(vx, vy) || 1e-6;
      const k = vortex.strength * (1 - smoothstep(vortex.radius, vortex.radius * 2, d)) * vortex.dir * dt * 0.8;
      this.x += (-vy / d) * k * 0.12;
      this.y += (vx / d) * k * 0.12;
      this.heading += k;
    }
    this.heading = wrapAngle(this.heading);
    this.x = clamp(this.x, 0.05, w - 0.05);
    this.y = clamp(this.y, 0.05, h - 0.05);
  }

  shift(dx, dy) {
    super.shift(dx, dy);
    this.x += dx;
    this.y += dy;
  }

  /** 墨に戻る時に滴を落とす所 */
  get dregs() {
    return [this.center];
  }

  draw(mesh) {
    const grow = smoothstep(0.25, 0.85, this.g), alpha = grow * this.fade;
    if (alpha <= 0) return;
    const body = this.body, L = this.length, seed = this.seed, t = this.time, side = this.side;
    const at = (u) => {
      const k = clamp(u, 0, 1) * (NODES - 1), i = Math.min(NODES - 2, Math.floor(k)), f = k - i;
      const [ax, ay] = body[i], [bx, by] = body[i + 1];
      return { x: lerp(ax, bx, f), y: lerp(ay, by, f), a: Math.atan2(ay - by, ax - bx) }; // a は頭の向き
    };
    // 頭の向き a から見た位置。f は前、d は腹の側
    const rel = (p, f, d) => [p.x + Math.cos(p.a) * f * L + Math.sin(p.a) * d * L * side,
      p.y + Math.sin(p.a) * f * L - Math.cos(p.a) * d * L * side];
    const stroke = (points, w, a) => mesh.ribbon(points, (u) => w * L * (1 - 0.6 * u), KIND.LINE, a * alpha, seed);
    const curve = (p0, p1, p2, n = 10) => Array.from({ length: n + 1 }, (_, i) => {
      const u = i / n, v = 1 - u;
      return [v * v * p0[0] + 2 * u * v * p1[0] + u * u * p2[0], v * v * p0[1] + 2 * u * v * p1[1] + u * u * p2[1]];
    });
    const head = at(0.08);
    // 長いひげ。前へ出て後ろへなびき、ゆっくり揺れる
    for (const [k, lift] of [[1, -1], [-1, 1]]) {
      const wave = Math.sin(t * 1.7 + k) * 0.2 + Math.sin(t * 2.9 + k * 2) * 0.08;
      const reach = grow * (1 - this.curl * 0.3);
      stroke(curve(rel(head, 0.12, -0.02), rel(head, 0.12 + 0.95 * reach, (lift * 0.55 + wave) * reach),
        rel(head, 0.12 + (lift > 0 ? 0.15 : 0.6) * reach, (lift * 0.9 + wave * 2) * reach), 16), 0.012, 0.8);
      stroke(curve(rel(head, 0.13, 0), rel(head, 0.3 * reach, lift * 0.1), rel(head, 0.42 * reach, lift * 0.26 + wave * 0.3)), 0.009, 0.65);
    }
    // はさみの腕と、細い脚
    for (const k of [0, 1]) {
      const p = at(0.17 + k * 0.04), sway = Math.sin(t * 1.3 + k * 2) * 0.06;
      const elbow = rel(p, 0.18 * grow, (0.2 + k * 0.09) * grow);
      const hand = rel(p, (0.46 - k * 0.08) * grow, (0.19 + k * 0.17 + sway) * grow);
      stroke([rel(p, 0, 0.03), elbow, hand], 0.02, 0.6 - k * 0.15);
      for (const open of [-0.035, 0.035]) {
        stroke(curve(hand, rel(p, (0.55 - k * 0.08) * grow, (0.19 + k * 0.17 + sway + open) * grow),
          rel(p, (0.62 - k * 0.08) * grow, (0.19 + k * 0.17 + sway + open * 0.2) * grow), 5), 0.013, 0.7);
      }
    }
    for (let k = 0; k < 5; k++) {
      const p = at(0.24 + k * 0.055), step = Math.sin(t * 6 - k * 1.4) * 0.035;
      stroke([rel(p, 0, 0.05), rel(p, 0.04 + step, 0.15 * grow), rel(p, step * 2 - 0.01, 0.23 * grow)], 0.009, 0.6);
    }
    for (let k = 0; k < 4; k++) {
      const p = at(0.55 + k * 0.085), step = Math.sin(t * 7 - k) * 0.025;
      stroke([rel(p, 0, 0.02), rel(p, -0.05 + step, 0.11 * grow)], 0.012, 0.45);
    }
    // 尾びれ
    const tail = at(0.95);
    for (const k of [-1, 0, 1]) {
      const a = tail.a + Math.PI + k * 0.5;
      mesh.blot(tail.x + Math.cos(a) * L * 0.09, tail.y + Math.sin(a) * L * 0.09, a, L * 0.11 * grow, L * 0.033 * grow,
        KIND.BLOT, (k ? 0.5 : 0.62) * alpha, seed + k);
    }
    // 節: 後ろから重ね、前ほど太く
    for (let i = 5; i >= 0; i--) {
      const p = at(0.36 + i * 0.108), size = 1 - i * 0.1;
      mesh.blot(p.x, p.y, p.a, L * 0.083, L * 0.112 * size * grow, KIND.BLOT, 0.6 * alpha, seed + i * 0.13);
    }
    // 頭胸: 長めの淡い一筆と、尖った額、背わた、目
    const chest = at(0.17);
    mesh.blot(chest.x, chest.y, chest.a, L * 0.2, L * 0.12 * grow, KIND.BLOT, 0.68 * alpha, seed + 0.7);
    stroke([rel(head, 0.05, -0.04), rel(head, 0.2 * grow, -0.075), rel(head, 0.31 * grow, -0.07)], 0.028, 0.75);
    mesh.blot(chest.x, chest.y, chest.a, L * 0.085, L * 0.033, KIND.BLOT, 0.85 * alpha, seed);
    mesh.ribbon(Array.from({ length: 10 }, (_, i) => {
      const p = at(0.25 + i * 0.065);
      return [p.x, p.y];
    }), () => L * 0.009, KIND.LINE, 0.55 * alpha, seed);
    for (const k of [-1, 1]) {
      const eye = rel(at(0.05), 0.04, k * 0.052 - 0.015);
      mesh.blot(eye[0], eye[1], 0, L * 0.033 * grow, L * 0.033 * grow, KIND.BLOT, alpha, seed, 1);
    }
  }
}

