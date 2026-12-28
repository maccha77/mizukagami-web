// 鯉の動き。画面に依存しない。長さの単位は画面の短辺、y は上向き
import { TAU, clamp, lerp, wrapAngle, ease, smoothstep } from './util.js';

export const LENGTH = 0.23;
export const MAX_TURN = 5;       // どんな時も超えない旋回の速さ(rad/s)
export const JOINTS = 12;
export const LEAP_TIME = 0.8;
const SEG = (LENGTH * 0.78) / (JOINTS - 1);
const ACCEL = 0.5;
const DRAG = 1.15;

export class Fish {
  heading = 0;
  turn = 0;        // 旋回の速さ
  speed = 0.03;
  thrust = 0;
  amp = 0.1;       // 尾の振れ幅
  phase = 0;
  fin = 0.6;       // 胸びれの開き
  tail = Math.PI;
  leapTime = -1;
  splashed = false; // この更新で着水した
  beat = false;     // この更新でひと掻きした
  #burst = 0;
  #glide = 0;
  #goal = null;
  #goalTime = 0;
  #startle = 0;
  #from = { x: 0, y: 0 };
  #orbit = 0;
  #impulse = { x: 0, y: 0 };

  constructor(friendly, w, h, random = Math.random) {
    this.friendly = friendly;
    this.random = random;
    this.x = w * (friendly ? 0.68 : 0.3);
    this.y = h * (friendly ? 0.34 : 0.64);
    this.heading = friendly ? 2.6 : -0.5;
    this.phase = random() * TAU;
    this.#glide = random();
    this.joints = Array.from({ length: JOINTS }, (_, i) => ({
      x: this.x - Math.cos(this.heading) * SEG * i,
      y: this.y - Math.sin(this.heading) * SEG * i,
    }));
    this.spine = this.joints.map((p) => ({ ...p }));
    this.tail = this.heading + Math.PI;
  }

  get leap() {
    return this.leapTime < 0 ? 0 : Math.sin((Math.PI * this.leapTime) / LEAP_TIME);
  }

  jump() {
    if (this.leapTime >= 0) return;
    this.leapTime = 0;
    this.#burst = LEAP_TIME * 0.6;
  }

  startle(x, y) {
    this.#from = { x, y };
    this.#startle = 1.1;
    this.#burst = 0.55;
    this.#glide = 0;
    this.#goal = null;
  }

  circle(seconds) {
    this.#orbit = Math.max(this.#orbit, seconds);
  }

  /** 水に押される */
  push(vx, vy) {
    this.#impulse.x = clamp(this.#impulse.x + vx, -0.3, 0.3);
    this.#impulse.y = clamp(this.#impulse.y + vy, -0.3, 0.3);
  }

  /** 体が点に触れているか */
  touches(x, y, reach = 0.045) {
    return this.spine.some((p) => Math.hypot(p.x - x, p.y - y) < reach);
  }

  /** 行き先の向きと、泳ぐ気の強さ(0〜1)を決める */
  #intent(dt, world) {
    const { w, h, drag, calm = 0, rest, finger } = world;
    let goal, vigor = 0.25, stop = 0.08;

    if (this.#startle > 0) {
      const dx = this.x - this.#from.x, dy = this.y - this.#from.y;
      const d = Math.hypot(dx, dy) || 1;
      return { x: dx / d, y: dy / d, vigor: 1, near: 1 };
    }
    if (this.friendly && this.#orbit > 0 && (finger || rest)) {
      const c = finger || rest;
      const a = Math.atan2(this.y - c.y, this.x - c.x) + 0.8;
      goal = { x: c.x + Math.cos(a) * 0.15, y: c.y + Math.sin(a) * 0.15 };
      vigor = 0.75;
      stop = 0.01;
    } else if (drag) {
      goal = drag;
      stop = this.friendly ? 0.1 : 0.38;
      vigor = this.friendly ? 0.9 : 0.5;
    } else if (calm > 0.3 && rest) {
      goal = rest;
      stop = this.friendly ? 0.15 : 0.34;
      vigor = 0.2;
    } else {
      this.#goalTime -= dt;
      if (!this.#goal || this.#goalTime <= 0 || Math.hypot(this.#goal.x - this.x, this.#goal.y - this.y) < 0.12) {
        this.#goal = { x: lerp(0.18, w - 0.18, this.random()), y: lerp(0.18, h - 0.18, this.random()) };
        this.#goalTime = 4 + this.random() * 6;
      }
      goal = this.#goal;
      stop = 0;
    }
    const dx = goal.x - this.x, dy = goal.y - this.y;
    const d = Math.hypot(dx, dy) || 1e-6;
    const near = smoothstep(stop * 0.6, stop + 0.15, d);
    // 近すぎる時はゆっくり回り込む
    const side = d < stop ? 1 - d / stop : 0;
    return {
      x: (dx / d) * (1 - side * (this.friendly ? 1 : 3)) - (dy / d) * side * 2,
      y: (dy / d) * (1 - side * (this.friendly ? 1 : 3)) + (dx / d) * side * 2,
      vigor: vigor * (0.25 + 0.75 * near),
      near,
    };
  }

  update(dt, world) {
    const { w, h, others = [], vortex } = world;
    this.splashed = false;
    this.beat = false;
    this.#startle = Math.max(0, this.#startle - dt);
    this.#orbit = Math.max(0, this.#orbit - dt);
    const want = this.#intent(dt, world);
    let { x: dx, y: dy, vigor } = want;

    // 端と相手をやわらかく避ける
    const m = Math.min(0.22, w * 0.22, h * 0.22);
    const wallX = Math.max(0, (m - this.x) / m) - Math.max(0, (this.x - (w - m)) / m);
    const wallY = Math.max(0, (m - this.y) / m) - Math.max(0, (this.y - (h - m)) / m);
    const wall = Math.min(1, Math.hypot(wallX, wallY));
    dx += wallX * Math.abs(wallX) * 6 + wallX;
    dy += wallY * Math.abs(wallY) * 6 + wallY;
    for (const o of others) {
      const ox = this.x - o.x, oy = this.y - o.y;
      const d = Math.hypot(ox, oy);
      if (o === this || d > 0.3 || d < 1e-6) continue;
      const k = (1 - d / 0.3) * 4.5;
      dx += (ox / d) * k;
      dy += (oy / d) * k;
    }
    // 渦に巻かれる
    if (vortex) {
      const vx = this.x - vortex.x, vy = this.y - vortex.y;
      const d = Math.hypot(vx, vy) || 1e-6;
      const k = vortex.strength * (1 - smoothstep(vortex.radius, vortex.radius * 2.4, d));
      if (k > 0) {
        const tx = (-vy / d) * vortex.dir - (vx / d) * clamp((d - vortex.radius * 0.6) * 5, -1, 1);
        const ty = (vx / d) * vortex.dir - (vy / d) * clamp((d - vortex.radius * 0.6) * 5, -1, 1);
        dx = lerp(dx, tx * 2, k);
        dy = lerp(dy, ty * 2, k);
        vigor = lerp(vigor, 0.9, k);
      }
    }

    // 向き: 旋回の速さ自体もなめらかに変える
    const scared = this.#startle > 0;
    const limit = scared ? MAX_TURN : 2 + wall * 1.6 + vigor * 0.6;
    const diff = wrapAngle(Math.atan2(dy, dx) - this.heading);
    const wanted = clamp(diff * (scared ? 6 : 2.4), -limit, limit);
    this.turn += (wanted - this.turn) * ease(scared ? 14 : 5, dt);
    this.turn = clamp(this.turn, -MAX_TURN, MAX_TURN);
    this.heading = wrapAngle(this.heading + this.turn * dt);

    // ひと掻きして、滑る
    if (this.#burst > 0) {
      this.#burst -= dt;
      if (this.#burst <= 0) this.#glide = lerp(2.4, 0.25, vigor) * (0.6 + 0.8 * this.random());
    } else {
      this.#glide -= dt;
      if (this.#glide <= 0) {
        this.#burst = 0.4 + 0.45 * this.random();
        this.beat = true;
      }
    }
    const power = this.#burst > 0 ? (scared ? 1.7 : lerp(0.3, 1, vigor) * lerp(0.5, 1, want.near)) : 0;
    this.thrust += (power - this.thrust) * ease(scared ? 16 : 7, dt);
    const brake = DRAG + (1 - want.near) * 1.5 + wall * 0.8;
    this.speed += (this.thrust * ACCEL - this.speed * brake) * dt;

    const leaping = this.leapTime >= 0;
    if (leaping) {
      this.speed += (0.3 - this.speed) * ease(5, dt);
      this.leapTime += dt;
      if (this.leapTime >= LEAP_TIME) {
        this.leapTime = -1;
        this.splashed = true;
      }
    }

    this.x += (Math.cos(this.heading) * this.speed + this.#impulse.x) * dt;
    this.y += (Math.sin(this.heading) * this.speed + this.#impulse.y) * dt;
    const fade = Math.exp(-2.2 * dt);
    this.#impulse.x *= fade;
    this.#impulse.y *= fade;
    this.x += (clamp(this.x, 0.05, w - 0.05) - this.x) * ease(8, dt);
    this.y += (clamp(this.y, 0.05, h - 0.05) - this.y) * ease(8, dt);

    this.#body(dt);
  }

  #body(dt) {
    const joints = this.joints;
    joints[0].x = this.x;
    joints[0].y = this.y;
    // 背骨: 頭の通った跡を追い、曲がりすぎない
    let prev = this.heading + Math.PI;
    for (let i = 1; i < JOINTS; i++) {
      const a = joints[i - 1], b = joints[i];
      let bend = clamp(wrapAngle(Math.atan2(b.y - a.y, b.x - a.x) - prev), -0.24, 0.24);
      bend *= Math.exp(-1.6 * dt);
      prev += bend;
      b.x = a.x + Math.cos(prev) * SEG;
      b.y = a.y + Math.sin(prev) * SEG;
    }
    const effort = Math.min(1, this.thrust);
    this.amp += (0.07 + 0.93 * effort - this.amp) * ease(4, dt);
    this.phase = (this.phase + dt * TAU * (0.3 + effort * 2.3 + this.speed * 1.5)) % TAU;
    for (let i = 0; i < JOINTS; i++) {
      const s = i / (JOINTS - 1);
      const a = joints[Math.max(0, i - 1)], b = joints[Math.min(JOINTS - 1, i + 1)];
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const off = LENGTH * 0.085 * this.amp * (s * s - 0.08) * Math.sin(this.phase - s * 4);
      this.spine[i].x = joints[i].x - ((b.y - a.y) / d) * off;
      this.spine[i].y = joints[i].y + ((b.x - a.x) / d) * off;
    }
    const e = this.spine[JOINTS - 1], f = this.spine[JOINTS - 3];
    this.tail = wrapAngle(this.tail + wrapAngle(Math.atan2(e.y - f.y, e.x - f.x) - this.tail) * ease(9, dt));
    const open = 0.95 - 0.55 * effort + Math.min(0.3, Math.abs(this.turn) * 0.2);
    this.fin += (open - this.fin) * ease(3.5, dt);
  }

  /** 画面の大きさが変わった時に、位置を合わせる */
  rescale(kx, ky) {
    const dx = this.x * (kx - 1), dy = this.y * (ky - 1);
    this.x += dx;
    this.y += dy;
    this.#goal = null;
    for (const p of [...this.joints, ...this.spine]) {
      p.x += dx;
      p.y += dy;
    }
  }
}
