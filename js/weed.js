// 長い線から生まれる水草。下の端に根を張り、細い葉が揺れ、指が通ると分かれる
import { TAU, clamp, lerp, ease, smoothstep } from './util.js';
import { Creature, NODES } from './creature.js';
import { measure, along } from './classify.js';
import { KIND } from './mesh.js';

const LONGEST = 0.62;

export class Weed extends Creature {
  shake = 0;
  time = 0;
  #flowX = 0;
  #flowY = 0;

  constructor(drawn, radius, random = Math.random) {
    super(drawn, radius, { birth: 0.95, leaving: 1.2 }, random);
    if (this.origin[0][1] > this.origin.at(-1)[1]) this.origin.reverse(); // 下の端が根
    const sums = measure(this.origin);
    this.length = Math.min(LONGEST, sums.at(-1));
    this.time = random() * 20;
    const [rx, ry] = this.origin[0];
    const main = Array.from({ length: NODES }, (_, i) => {
      const p = along(this.origin, sums, (this.length * i) / (NODES - 1));
      return [p[0] - rx, p[1] - ry];
    });
    this.x = rx;
    this.y = ry;
    this.blades = [this.#blade(main, 0.0095, 0.72)];
    // 脇の葉は、主の葉を根元で傾けて短くしたもの。数、傾き、しなりは株ごとに違う
    const extra = 1 + Math.floor(random() * 3) + (this.length > 0.5 ? 1 : 0);
    const first = random() < 0.5 ? 1 : -1;
    const tip = main.at(-1), d = Math.hypot(...tip) || 1;
    for (let k = 0; k < extra; k++) {
      const side = k % 2 ? -first : first;
      const tilt = side * lerp(0.1, 0.5, random()), size = lerp(0.35, 0.88, random());
      const c = Math.cos(tilt), sn = Math.sin(tilt), droop = -side * lerp(0.02, 0.13, random());
      this.blades.push(this.#blade(main.map(([x, y], i) => {
        const bow = droop * (i / (NODES - 1)) ** 2.4; // 先ほど外へ垂れる
        return [(c * x - sn * y) * size + (tip[1] / d) * bow, (sn * x + c * y) * size - (tip[0] / d) * bow];
      }), lerp(0.0055, 0.0085, random()), lerp(0.4, 0.62, random())));
    }
  }

  #blade(base, width, alpha) {
    return { base, width: width * (0.85 + 0.3 * this.random()), alpha, phase: this.random() * TAU, off: base.map(() => [0, 0]) };
  }

  get center() {
    return [this.x, this.y];
  }

  /** 揺れと傾きを加えた葉の点 */
  points(blade) {
    const n = blade.base.length;
    return blade.base.map(([bx, by], i) => {
      const u = i / (n - 1), a = blade.base[Math.max(0, i - 1)], b = blade.base[Math.min(n - 1, i + 1)];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const amp = (0.012 + this.shake * 0.03) * u ** 1.5;
      const sway = Math.sin(this.time * (1.1 + this.shake * 9) + blade.phase - u * 3.5) * amp;
      return [this.x + bx - ((b[1] - a[1]) / d) * sway + blade.off[i][0] + this.#flowX * u * u,
        this.y + by + ((b[0] - a[0]) / d) * sway + blade.off[i][1] + this.#flowY * u * u];
    });
  }

  /** 生まれる途中の線: 描いた跡から主の葉へ */
  get body() {
    return this.morph(this.points(this.blades[0]));
  }

  /** 小魚が寄る所 */
  get shelter() {
    const [x, y] = this.points(this.blades[0])[Math.floor(NODES * 0.45)];
    return { x, y };
  }

  touches(x, y, reach = 0.03) {
    return !this.returning && this.grown
      && this.blades.some((b) => this.points(b).some((p) => Math.hypot(p[0] - x, p[1] - y) < reach));
  }

  /** 通る指を避けて、葉が分かれる。一番近い所を中心に、先まで一続きにしなる */
  brush(x, y, dt) {
    for (const blade of this.blades) {
      let near = 0, dx = 0, dy = 0, best = 0.085;
      this.points(blade).forEach(([px, py], i) => {
        const d = Math.hypot(px - x, py - y);
        if (d < best) [best, near, dx, dy] = [d, i, px - x, py - y];
      });
      if (best >= 0.085) continue;
      const k = ((0.085 - best) * ease(12, dt)) / (best || 1e-6);
      blade.off.forEach((o, i) => {
        const bump = i > near ? Math.max(0.75, Math.exp(-(((i - near) / 7) ** 2))) : Math.exp(-(((i - near) / 7) ** 2));
        const w = bump * smoothstep(0, 0.4, i / (NODES - 1));
        o[0] = clamp(o[0] + dx * k * w, -0.07, 0.07);
        o[1] = clamp(o[1] + dy * k * w, -0.07, 0.07);
      });
    }
  }

  push(vx, vy) {
    this.#flowX = clamp(this.#flowX + vx * 0.2, -0.07, 0.07);
    this.#flowY = clamp(this.#flowY + vy * 0.2, -0.07, 0.07);
  }

  scare(x, y, radius) {
    const s = this.shelter, dx = s.x - x, dy = s.y - y, d = Math.hypot(dx, dy) || 1;
    if (d >= radius) return;
    const k = 0.16 * (1 - d / radius);
    this.push((dx / d) * k, (dy / d) * k);
  }

  /** 叩くと身をふるわせる */
  tap(x, y) {
    this.shake = 1;
    this.scare(x, y, 0.4);
    for (const p of [this.shelter, this.points(this.blades[0]).at(-1)]) {
      this.events.push({ x: p.x ?? p[0], y: p.y ?? p[1], radius: 0.035, amp: 0.1 });
    }
  }

  update(dt, { vortex }) {
    this.time += dt;
    const events = this.events.splice(0);
    this.step(dt);
    this.events.push(...events);
    if (this.born) this.events.push({ x: this.x, y: this.y, radius: 0.03, amp: 0.01 });
    this.shake *= Math.exp(-1.6 * dt);
    if (vortex) {
      const s = this.shelter, dx = s.x - vortex.x, dy = s.y - vortex.y, d = Math.hypot(dx, dy) || 1e-6;
      const k = vortex.strength * (1 - smoothstep(vortex.radius, vortex.radius * 2.2, d)) * dt * vortex.dir;
      this.push((-dy / d) * k, (dx / d) * k);
    }
    const back = Math.exp(-1.1 * dt);
    this.#flowX *= back;
    this.#flowY *= back;
    const spring = Math.exp(-1.8 * dt);
    for (const blade of this.blades) {
      for (const o of blade.off) {
        o[0] *= spring;
        o[1] *= spring;
      }
    }
  }

  shift(dx, dy) {
    super.shift(dx, dy);
    this.x += dx;
    this.y += dy;
  }

  get dregs() {
    const p = this.points(this.blades[0]);
    return [0.1, 0.35, 0.6, 0.85].map((u) => p[Math.floor(u * (NODES - 1))]);
  }

  /** front が true なら手前の葉(小魚より上)、false なら奥の葉 */
  draw(mesh, front) {
    const g = this.g;
    this.blades.forEach((blade, k) => {
      if ((k === 1) !== front) return;
      // 主の葉は描いた跡から変わり、脇の葉は根から伸びる
      const grow = k ? smoothstep(0.35, 1, g) : 1;
      const alpha = (k ? grow : smoothstep(0.25, 0.85, g)) * this.fade * blade.alpha;
      if (alpha <= 0) return;
      let points = k ? this.points(blade) : this.body;
      if (k) {
        const sums = measure(points);
        points = points.map((_, i) => along(points, sums, (sums.at(-1) * grow * i) / (NODES - 1)));
      }
      const width = (u) => lerp(this.radius, blade.width * (0.45 + 0.75 * Math.sin(Math.PI * Math.min(1, u * 0.8 + 0.15))), g)
        * (1 - 0.9 * smoothstep(0.7, 1, u) * g);
      mesh.ribbon(points, width, KIND.BLADE, alpha, this.seed + k * 0.37);
    });
  }
}
