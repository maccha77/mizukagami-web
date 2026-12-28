// 閉じた輪から生まれる蓮の葉。浮かんで漂い、雨粒を玉にし、夜を越えた朝に花を開く
import { TAU, clamp, lerp, ease, smoothstep } from './util.js';
import { Creature, NODES } from './creature.js';
import { KIND } from './mesh.js';

const BEADS = 5;
const ANGLES = 40;
const RINGS = [0, 0.4, 0.75, 1, 1.12];
const NIGHT = 135; // この刻を過ぎたら夜を越したとみなす

/** 花の開き 0〜1。夜を越えた朝に開き、夕に向けて閉じる */
export const bloomAt = (clock, nightSeen) =>
  (nightSeen ? smoothstep(3, 24, clock) * (1 - smoothstep(68, 98, clock)) : 0);

export class Lotus extends Creature {
  beads = [];
  nightSeen = false;
  bloom = 0;
  bounce = 0;
  time = 0;
  #vx = 0;
  #vy = 0;
  #spin = 0;
  #bead = 0;

  constructor(drawn, radius, random = Math.random) {
    super(drawn, radius, { birth: 1.05, leaving: 1.2 }, random);
    this.x = this.origin.reduce((s, p) => s + p[0], 0) / NODES;
    this.y = this.origin.reduce((s, p) => s + p[1], 0) / NODES;
    const round = this.origin.reduce((s, p) => s + Math.hypot(p[0] - this.x, p[1] - this.y), 0) / NODES;
    this.size = clamp(round, 0.056, 0.098);
    this.angle = random() * TAU; // 切れ込みの向き
    this.time = random() * 20;
  }

  get center() {
    return [this.x, this.y];
  }

  /** 生まれる途中の輪: 描いた点を、同じ向きのまま葉の縁へ寄せる */
  get body() {
    const ring = this.origin.map((p) => {
      const a = Math.atan2(p[1] - this.y, p[0] - this.x);
      return [this.x + Math.cos(a) * this.size * 0.93, this.y + Math.sin(a) * this.size * 0.93];
    });
    return this.morph(ring);
  }

  touches(x, y) {
    return !this.returning && this.grown && Math.hypot(x - this.x, y - this.y) < this.size * 1.05;
  }

  push(vx, vy) {
    this.#vx = clamp(this.#vx + vx * 0.25, -0.12, 0.12);
    this.#vy = clamp(this.#vy + vy * 0.25, -0.12, 0.12);
    this.#spin = clamp(this.#spin + (vx - vy) * 0.6, -3, 3);
  }

  /** 近くの波に揺られて離れる */
  scare(x, y, radius) {
    const dx = this.x - x, dy = this.y - y, d = Math.hypot(dx, dy) || 1;
    if (d >= radius) return;
    const k = 0.12 * (1 - d / radius);
    this.push((dx / d) * k, (dy / d) * k);
  }

  /** なぞる指が葉を引いていく */
  brush(x, y, dt) {
    const dx = this.x - x, dy = this.y - y, d = Math.hypot(dx, dy) || 1;
    if (d < this.size + 0.02) this.push((dx / d) * dt * 0.6, (dy / d) * dt * 0.6);
  }

  /** 叩くと沈んで回り、雨の玉がこぼれる */
  tap(x, y) {
    this.bounce = 1;
    this.#spin += this.random() < 0.5 ? -4 : 4;
    const dx = this.x - x, dy = this.y - y, d = Math.hypot(dx, dy) || 1;
    this.push((dx / d) * 0.14, (dy / d) * 0.14);
    for (const b of this.beads) b.fall = 0.001;
    this.events.push({ x: this.x, y: this.y, radius: this.size * 1.5, amp: 0.16 });
  }

  update(dt, { w, h, vortex, clock = 0, rain = 0, others = [] }) {
    this.time += dt;
    const events = this.events.splice(0); // tap で起きた波は持ち越す
    const live = this.step(dt);
    this.events.push(...events);
    if (clock >= NIGHT) this.nightSeen = true;
    this.bloom += (bloomAt(clock, this.nightSeen) - this.bloom) * ease(1.5, dt);
    this.bounce *= Math.exp(-2.2 * dt);
    this.#rain(dt, rain);
    if (!live || !this.grown) return;
    if (this.born) this.events.push({ x: this.x, y: this.y, radius: this.size, amp: 0.012 });
    // ゆるい流れ
    this.#vx += Math.sin(this.time * 0.23 + this.seed * TAU) * 0.0016 * dt;
    this.#vy += Math.cos(this.time * 0.17 + this.seed * 9) * 0.0016 * dt;
    this.#spin += Math.sin(this.time * 0.31 + this.seed * 4) * 0.02 * dt;
    for (const o of others) {
      if (o === this || o.returning) continue;
      const dx = this.x - o.x, dy = this.y - o.y, d = Math.hypot(dx, dy) || 1e-6;
      const k = Math.max(0, (this.size + o.size) * 0.9 - d) * dt * 0.8;
      this.#vx += (dx / d) * k;
      this.#vy += (dy / d) * k;
    }
    if (vortex) {
      const dx = this.x - vortex.x, dy = this.y - vortex.y, d = Math.hypot(dx, dy) || 1e-6;
      const k = vortex.strength * (1 - smoothstep(vortex.radius, vortex.radius * 2.2, d)) * dt;
      this.#vx += ((-dy / d) * vortex.dir * 0.2 - (dx / d) * 0.05) * k;
      this.#vy += ((dx / d) * vortex.dir * 0.2 - (dy / d) * 0.05) * k;
      this.#spin += vortex.dir * k * 2;
    }
    const m = this.size * 0.8;
    this.#vx += (Math.max(0, m - this.x) - Math.max(0, this.x - (w - m))) * dt * 2;
    this.#vy += (Math.max(0, m - this.y) - Math.max(0, this.y - (h - m))) * dt * 2;
    const drag = Math.exp(-0.8 * dt);
    this.#vx *= drag;
    this.#vy *= drag;
    this.#spin *= Math.exp(-1.4 * dt);
    this.x = clamp(this.x + this.#vx * dt, 0, w);
    this.y = clamp(this.y + this.#vy * dt, 0, h);
    this.angle = (this.angle + this.#spin * dt) % TAU;
  }

  /** 雨の玉: 降る間に生まれて太り、傾いた方へ転がり、縁からこぼれる */
  #rain(dt, rain) {
    if (rain > 0.1 && this.grown && !this.returning) {
      this.#bead += dt * rain * 1.3;
      if (this.#bead >= 1) {
        this.#bead = 0;
        if (this.beads.length < BEADS) {
          const a = this.random() * TAU, d = Math.sqrt(this.random()) * 0.6;
          this.beads.push({ x: Math.cos(a) * d, y: Math.sin(a) * d, vx: 0, vy: 0, r: 0.07, fall: 0 });
        }
      }
    }
    // 葉の傾きはゆっくり回る。x, y は葉の半径に対する位置
    const tx = Math.cos(this.time * 0.4 + this.seed * 7), ty = Math.sin(this.time * 0.53 + this.seed * 3);
    for (const b of this.beads) {
      const d = Math.hypot(b.x, b.y);
      if (b.fall) {
        b.fall += dt;
        b.x += (b.x / (d || 1)) * dt * 3.5;
        b.y += (b.y / (d || 1)) * dt * 3.5;
      } else {
        b.r = Math.min(0.17, b.r + dt * rain * 0.022);
        if (rain < 0.05) b.r -= dt * 0.004;
        const heavy = smoothstep(0.1, 0.17, b.r);
        b.vx += (tx * heavy * 0.35 - b.vx * 2) * dt;
        b.vy += (ty * heavy * 0.35 - b.vy * 2) * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if (d > 0.82) b.fall = 0.001;
      }
    }
    // 触れ合った玉は一つになる
    for (const [i, a] of this.beads.entries()) {
      for (const b of this.beads.slice(i + 1)) {
        if (a.fall || b.fall || !a.r || !b.r || Math.hypot(a.x - b.x, a.y - b.y) >= (a.r + b.r) * 0.85) continue;
        a.r = Math.min(0.2, Math.hypot(a.r, b.r));
        b.r = 0;
      }
    }
    for (const b of this.beads.filter((q) => q.fall > 0.12)) {
      this.events.push({ x: this.x + b.x * this.size, y: this.y + b.y * this.size, radius: 0.012, amp: 0.022 });
    }
    this.beads = this.beads.filter((b) => b.fall <= 0.12 && b.r > 0.03);
  }

  shift(dx, dy) {
    super.shift(dx, dy);
    this.x += dx;
    this.y += dy;
  }

  get dregs() {
    return Array.from({ length: 5 }, (_, i) => {
      const a = this.angle + (i * TAU) / 5;
      return [this.x + Math.cos(a) * this.size * 0.55, this.y + Math.sin(a) * this.size * 0.55];
    });
  }

  draw(mesh) {
    const g = this.g, alpha = smoothstep(0.12, 0.45, g) * this.fade;
    if (alpha <= 0) return;
    const fill = smoothstep(0.2, 1, g);
    const R = this.size * (1 - 0.12 * this.bounce * Math.abs(Math.cos(this.time * 11)));
    const at = (ring, j) => {
      const th = -Math.PI + (j / ANGLES) * TAU;
      const wavy = 1 + 0.045 * Math.sin(th * 3 + this.seed * 9) + 0.025 * Math.sin(th * 7 + this.seed * 31);
      const a = this.angle + th;
      return [this.x + Math.cos(a) * R * ring * wavy, this.y + Math.sin(a) * R * ring * wavy, ring, th];
    };
    const rings = RINGS.map((ring) => Array.from({ length: ANGLES + 1 }, (_, j) => at(ring, j)));
    for (let i = 1; i < RINGS.length; i++) {
      for (let j = 0; j < ANGLES; j++) {
        mesh.quad(rings[i - 1][j], rings[i - 1][j + 1], rings[i][j], rings[i][j + 1], KIND.LEAF, alpha, this.seed, fill);
      }
    }
    for (const b of this.beads) {
      const r = b.r * R * (b.fall ? 1 - b.fall * 5 : 1);
      if (r > 0) mesh.blot(this.x + b.x * R, this.y + b.y * R, 0, r, r, KIND.BEAD, alpha * 0.9, this.seed);
    }
    this.#flower(mesh, R, alpha);
  }

  /** 朝の花。外の花びらは開くほど寝て広がる */
  #flower(mesh, R, alpha) {
    const bloom = this.bloom;
    if (bloom < 0.01) return;
    const cx = this.x + Math.cos(this.angle + 2.4) * R * 0.28, cy = this.y + Math.sin(this.angle + 2.4) * R * 0.28;
    const show = smoothstep(0, 0.15, bloom) * alpha;
    const petal = (a, len, wide) => {
      const c = Math.cos(a), s = Math.sin(a);
      let prev = null;
      for (let i = 0; i <= 8; i++) {
        const u = i / 8, w = wide * Math.sin(Math.PI * Math.min(1, u * 0.9 + 0.08)) ** 0.9;
        const px = cx + c * len * u, py = cy + s * len * u;
        const edge = [[px - s * w, py + c * w, u, 1], [px + s * w, py - c * w, u, -1]];
        if (prev) mesh.quad(prev[0], prev[1], edge[0], edge[1], KIND.PETAL, show, this.seed);
        prev = edge;
      }
    };
    const open = lerp(0.45, 1, bloom);
    for (let k = 0; k < 8; k++) petal(this.angle + (k / 8) * TAU + 0.07 * Math.sin(k * 5 + this.seed * 20), R * 0.66 * open, R * 0.155 * lerp(0.55, 1, bloom));
    for (let k = 0; k < 6; k++) petal(this.angle + ((k + 0.5) / 6) * TAU, R * 0.44 * open, R * 0.12 * lerp(0.7, 1, bloom));
    mesh.blot(cx, cy, 0, R * 0.12 * bloom, R * 0.12 * bloom, KIND.BLOT, 0.75 * show, this.seed);
  }
}
