// 触り方を、水・墨・鯉の出来事に変える
import { Fish, LENGTH } from './fish.js';
import { STEP } from './water.js';
import { Shoal, SmallFish, pickSpecies, Hatchery, strokeCurve, RETURN } from './shoal.js';
import { classifyStroke, strokeTraits } from './classify.js';
import { Pond } from './pond.js';
import { Shrimp } from './shrimp.js';
import { Lotus } from './lotus.js';
import { Weed } from './weed.js';
import { skyAt, wrapTime, PACE } from './timeline.js';
import { TAU, clamp, lerp, rand, ease, smoothstep } from './util.js';

const CALM_AFTER = 3; // 秒
const BORN = { shrimp: Shrimp, lotus: Lotus, weed: Weed };
const RAIN_RATE = 19; // 本降りの雨粒(短辺四方あたり毎秒)

export class Scene {
  time = 0;
  running = false; // 最初の一触れから刻が進む
  sky = skyAt(0);
  #clock = 0;
  #rainDue = 0;
  idle = 0;
  calm = 0;
  stir = 0.3;
  mistAlpha = 1;
  #clearing = 0; // 払った後、霞が薄れていく残り時間
  sound = null; // 無くても動く
  vortex = null;
  bursts = [];
  rest = null;
  fingers = new Map(); // id -> {x, y, onFish, drag, hold, r}
  shoal = new Shoal();
  pond = new Pond();
  hatchery = new Hatchery();
  #later = [];
  #inviteAt = 5; // 触られないまま、この秒数がたつと誘いの一筆が出る
  #acc = 0;

  constructor(water, w, h) {
    this.water = water;
    this.w = w;
    this.h = h;
    this.fish = [new Fish(false, w, h), new Fish(true, w, h)];
  }

  /** 一巡の中の時刻(0〜CYCLE の目盛り) */
  get clock() {
    return this.#clock;
  }

  set clock(value) {
    this.#clock = wrapTime(value);
    this.sky = skyAt(this.#clock);
  }

  resize(w, h) {
    for (const f of this.fish) f.rescale(w / this.w, h / this.h);
    this.shoal.rescale(w / this.w, h / this.h);
    this.pond.rescale(w / this.w, h / this.h);
    for (const stroke of this.hatchery.waiting) {
      for (const s of stroke.segments) {
        s.a = [s.a[0] * (w / this.w), s.a[1] * (h / this.h)];
        s.b = [s.b[0] * (w / this.w), s.b[1] * (h / this.h)];
      }
    }
    this.w = w;
    this.h = h;
    this.vortex = null;
    this.bursts = [];
  }

  /** 水面の座標を、音が使う 0〜1 にする */
  #at(x, y) {
    return [x / this.w, y / this.h];
  }

  #after(seconds, run) {
    this.#later.push({ at: this.time + seconds, run });
  }

  /** 波とともに鯉を少し押す */
  #shove(x, y, power) {
    for (const f of this.fish) {
      const dx = f.x - x, dy = f.y - y, d = Math.hypot(dx, dy) || 1;
      const k = power * (1 - smoothstep(0.05, 0.55, d));
      f.push((dx / d) * k, (dy / d) * k);
    }
  }

  #puff(x, y) {
    for (let i = 0; i < 11; i++) {
      const a = rand(0, TAU), d = rand(0, 0.045);
      this.water.inkDot(x + Math.cos(a) * d, y + Math.sin(a) * d, rand(0.012, 0.028), { amount: rand(0.45, 0.85), rag: 1 });
    }
    this.bursts.push({ x, y, t: 0, reach: 0.01, power: 0.12, strength: 0.12 });
  }

  press(id, x, y) {
    this.running = true;
    this.idle = 0;
    this.#inviteAt = 20;
    this.rest = { x, y };
    const [timid, friendly] = this.fish;
    let onFish = null;
    if (friendly.touches(x, y)) {
      onFish = friendly;
      friendly.circle(3.5);
      this.water.drop(x, y, 0.03, 0.05);
    } else if (timid.touches(x, y)) {
      onFish = timid;
      this.#puff(timid.x, timid.y);
      this.water.drop(x, y, 0.035, 0.09);
      timid.startle(x, y);
    }
    // 上に浮かぶ蓮、小魚、底のものの順
    let thing = onFish ? null : this.pond.touching(x, y);
    const small = onFish || thing instanceof Lotus ? null : this.shoal.touching(x, y);
    if (small) thing = null;
    this.fingers.set(id, { x, y, onFish, small, thing, drag: false, hold: null, r: null, travel: 0, next: 0.1, segments: [] });
  }

  /** 形の分かる線は、手を止めると生き物になる。flick は払いで終わった線 */
  strokeEnd(id, flick = false) {
    const finger = this.fingers.get(id);
    if (!finger || finger.onFish || finger.circled || !finger.segments.length) return;
    const { segments } = finger;
    const kind = classifyStroke([segments[0].a, ...segments.map((s) => s.b)], { flick });
    if (kind && kind !== 'reserved') this.hatchery.add({ kind, segments });
  }

  /** 誘い: 墨が一滴落ち、ひとりでに短い線になって小魚に変わる。遊び方を文字なしで伝える */
  #invite() {
    // 鯉と、触れる前は中央の題名を避ける
    const room = ([x, y]) => Math.min(
      ...this.fish.flatMap((f) => f.spine.map((p) => Math.hypot(p.x - x, p.y - y))),
      this.running ? Infinity : Math.hypot(x - this.w / 2, y - this.h / 2),
    );
    const [x, y] = Array.from({ length: 12 }, () => [rand(0.2, this.w - 0.2), rand(0.2, this.h - 0.2)])
      .reduce((best, p) => (room(p) > room(best) ? p : best));
    const n = 14, length = 0.2, way = x < this.w / 2 ? 1 : -1, tilt = rand(-0.4, 0.4), bow = rand(-0.03, 0.03);
    const at = (k) => {
      const f = (k - 0.5) * length * way, side = bow * Math.sin(Math.PI * k);
      return [x + f * Math.cos(tilt) - side * Math.sin(tilt), y + f * Math.sin(tilt) + side * Math.cos(tilt)];
    };
    const width = (k) => 0.012 + 0.012 * Math.sin(Math.PI * Math.min(1, k * 0.8 + 0.1));
    const segments = Array.from({ length: n }, (_, i) => ({
      a: at(i / n), b: at((i + 1) / n), ra: width(i / n), rb: width((i + 1) / n), v: 0.4,
    }));
    const [sx, sy] = segments[0].a;
    this.water.drop(sx, sy, 0.03, 0.16);
    this.sound?.tap(...this.#at(sx, sy));
    segments.forEach((s, i) => this.#after(0.35 + i * 0.04, () => {
      this.water.inkStroke(s.a, s.b, s.ra, s.rb, { amount: 0.9, rough: 0.2, rag: 0.7 });
      if (i === n - 1) this.hatchery.add({ kind: 'fish', segments, species: 0 });
    }));
    this.water.inkDot(sx, sy, 0.014, { rag: 0.8 });
  }

  /** 待っていた線を、墨ごと生き物に移す */
  #hatch({ kind, segments, species = pickSpecies(Math.random()) }) {
    const leaving = () => [...this.shoal.fish, ...this.pond.all].filter((t) => t.returning).length;
    const before = leaving();
    let born;
    this.water.tag(segments);
    const drawn = [segments[0].a, ...segments.map((s) => s.b)];
    const radius = segments.reduce((sum, s) => sum + s.ra + s.rb, 0) / (segments.length * 2);
    if (kind === 'fish') {
      const curve = strokeCurve(drawn);
      const { points, row } = this.water.capture(curve.points);
      // 速さは線の長さで重みをつけた平均
      let sum = 0, weight = 0;
      for (const s of segments) {
        const length = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
        sum += s.v * length;
        weight += length;
      }
      const traits = strokeTraits(drawn, sum / (weight || 1));
      born = new SmallFish({ points, length: curve.length, radius, species, ...traits }, row);
      this.shoal.add(born);
    } else {
      born = new BORN[kind](drawn, radius);
      this.water.painter.lift(born, segments);
      this.pond.add(kind, born);
    }
    const [u, v] = this.#at(...drawn[drawn.length >> 1]);
    this.sound?.birth(born.kind?.name ?? kind, born.hue, u, v);
    if (leaving() > before) this.sound?.back(u, v); // 上限を超えた古いもの
  }

  release(id) {
    this.sound?.lift(id);
    this.fingers.delete(id);
    this.idle = 0;
  }

  #drop(x, y) {
    const { water } = this;
    water.inkDot(x, y, rand(0.018, 0.023), { rag: 0.8, mode: 'add' });
    for (let i = 0; i < 3; i++) {
      water.inkDot(x + rand(-0.017, 0.017), y + rand(-0.017, 0.017), rand(0.008, 0.015), { rag: 0.9 });
    }
    for (let i = 0; i < 5; i++) {
      const a = rand(0, TAU), d = rand(0.03, 0.055);
      water.inkDot(x + Math.cos(a) * d, y + Math.sin(a) * d, rand(0.002, 0.005), { rag: 0.8 });
    }
    water.inkDot(x, y, 0.05, { amount: 0.1, rag: 1 }); // にじみの輪
    water.drop(x, y, 0.035, 0.24);
    this.#scare(x, y, 0.26);
    this.#after(0.2, () => water.drop(x, y, 0.028, 0.14));
    this.#after(0.42, () => water.drop(x, y, 0.024, 0.08));
    this.bursts.push({ x, y, t: 0, reach: 0.01, power: 0.07, strength: 0.07 });
    this.#shove(x, y, 0.07);
  }

  /** 小魚も海老も水草も驚く */
  #scare(x, y, radius) {
    this.shoal.scare(x, y, radius);
    this.pond.scare(x, y, radius);
  }

  tap(id, x, y) {
    const finger = this.fingers.get(id);
    const thing = finger?.thing;
    if (!finger?.small && !(thing instanceof Shrimp)) this.sound?.tap(...this.#at(x, y));
    if (finger?.small) this.#dissolve(finger.small);
    else if (thing instanceof Shrimp) this.#dissolve(thing);
    else if (thing) {
      thing.tap(x, y);
      this.shoal.scare(x, y, 0.2);
    } else if (!finger?.onFish) this.#drop(x, y);
  }

  /** 小魚や海老を墨の一滴に戻す */
  #dissolve(f) {
    f.release();
    this.sound?.back(...this.#at(f.x, f.y));
    this.#scare(f.x, f.y, 0.2);
    this.water.drop(f.x, f.y, 0.025, 0.05);
    this.bursts.push({ x: f.x, y: f.y, t: 0, reach: 0.01, power: 0.06, strength: 0.06 });
  }

  /** 続けて叩く: 波が重なり、近い鯉が跳ねる */
  rapid(id, x, y) {
    this.tap(id, x, y);
    this.sound?.cluster(...this.#at(x, y));
    this.#scare(x, y, 0.45);
    const start = rand(0, TAU);
    for (let i = 0; i < 3; i++) {
      const a = start + (i * TAU) / 3;
      const px = x + Math.cos(a) * 0.12, py = y + Math.sin(a) * 0.12;
      this.#after(0.06 + i * 0.07, () => this.water.drop(px, py, 0.04, 0.24));
    }
    const [a, b] = this.fish;
    const near = Math.hypot(a.x - x, a.y - y) < Math.hypot(b.x - x, b.y - y) ? a : b;
    near.jump();
    this.water.drop(near.x, near.y, 0.05, 0.2);
  }

  drag(id, x0, y0, x, y, speed) {
    const finger = this.fingers.get(id);
    if (!finger) return;
    this.idle = 0;
    const length = Math.hypot(x - x0, y - y0);
    this.sound?.brush(x / this.w, speed);
    const fast = smoothstep(0.25, 1.8, speed);
    const target = lerp(0.028, 0.015, fast);
    const r0 = finger.r ?? target * 0.6;
    const r1 = r0 + (target - r0) * ease(30, length);
    const brush = { amount: lerp(0.95, 0.75, fast), rough: fast * 0.95, rag: 0.6 + fast * 0.3 };
    this.water.inkStroke([x0, y0], [x, y], r0, r1, brush);
    finger.segments.push({ a: [x0, y0], b: [x, y], ra: r0, rb: r1, v: speed });
    // 水は筆より広く、ゆるく引きずる(細かく押すと線が千切れる)
    finger.from ??= [x0, y0];
    const [fx, fy] = finger.from;
    const span = Math.hypot(x - fx, y - fy);
    if (span > 0.06) {
      const k = Math.min(speed, 1.5) * 0.035 / span;
      this.water.force(x, y, 0.085, (x - fx) * k, (y - fy) * k);
      finger.from = [x, y];
    }
    finger.travel += length;
    if (finger.travel > finger.next) {
      finger.travel = 0;
      finger.next = rand(0.09, 0.2);
      this.water.drop(x, y, 0.022, 0.018);
    }
    finger.r = r1;
    finger.x = x;
    finger.y = y;
    finger.drag = true;
    this.rest = { x, y };
  }

  holdStart(id, x, y) {
    const finger = this.fingers.get(id);
    if (!finger || finger.onFish) return;
    finger.hold = { t: 0, ripple: 0 };
    this.sound?.swell(id, x / this.w);
  }

  holdMove(id, x, y) {
    const finger = this.fingers.get(id);
    if (finger) Object.assign(finger, { x, y });
  }

  holdEnd(id, x, y) {
    const finger = this.fingers.get(id);
    if (!finger?.hold) return;
    const power = clamp(finger.hold.t / 2.5, 0.15, 1);
    this.sound?.lift(id, x / this.w, power);
    // 中の墨を吹き飛ばして、輪の形に残す
    this.water.inkDot(x, y, 0.03 + 0.04 * power, { amount: 0.5, rag: 1, mode: 'lift' });
    this.water.drop(x, y, 0.06 + 0.05 * power, 0.16 + 0.26 * power);
    this.#after(0.22, () => this.water.drop(x, y, 0.045, 0.09 + 0.16 * power));
    this.bursts.push({ x, y, t: 0, reach: 0.02, power: 0.25 + 0.35 * power, strength: 0 });
    // 縁を不揃いに崩し、しぶきは三方向ほどに偏って飛ぶ。中心とは線でつながない
    const edge = 0.04 + 0.05 * power;
    for (let i = 0; i < 6; i++) {
      const a = rand(0, TAU), d = edge * rand(0.75, 1.15);
      this.water.inkDot(x + Math.cos(a) * d, y + Math.sin(a) * d, rand(0.008, 0.024), { amount: rand(0.6, 0.95), rag: 1 });
    }
    const lobes = [rand(0, TAU), rand(0, TAU), rand(0, TAU)];
    const n = Math.round(14 + 22 * power);
    for (let i = 0; i < n; i++) {
      const a = Math.random() < 0.75 ? lobes[i % 3] + (rand(-0.5, 0.5) + rand(-0.5, 0.5)) * 0.8 : rand(0, TAU);
      const far = Math.random() ** 1.7, d = edge * 1.35 + far * (0.07 + 0.2 * power);
      const r = lerp(0.012, 0.0022, far) * rand(0.5, 1.5), tail = r * rand(0, 2.5);
      const to = [x + Math.cos(a) * d, y + Math.sin(a) * d];
      const from = [to[0] - Math.cos(a) * tail, to[1] - Math.sin(a) * tail];
      this.#after(0.02 + far * 0.16, () => this.water.inkStroke(from, to, r * 0.5, r, { rag: 0.8 }));
    }
    this.#shove(x, y, 0.3 * power);
    this.#scare(x, y, 0.3 + 0.4 * power);
    finger.hold = null;
    this.idle = 0;
  }

  holdCancel(id) {
    this.sound?.lift(id);
    const finger = this.fingers.get(id);
    if (finger) finger.hold = null;
  }

  /** 払う: しぶきが飛び、霞がその場で薄れる */
  flick(id, x, y, vx, vy) {
    const d = Math.hypot(vx, vy) || 1;
    const ux = vx / d, uy = vy / d, power = clamp(d / 2.5, 0.4, 1);
    this.sound?.flick(x / this.w, power);
    for (let i = 0; i < 24; i++) {
      const far = Math.pow(i / 24, 0.9);
      const a = rand(-0.38, 0.38) * (0.4 + far);
      const c = Math.cos(a), s = Math.sin(a);
      const dx = ux * c - uy * s, dy = ux * s + uy * c;
      const dist = 0.03 + far * 0.45 * power + rand(-0.02, 0.03);
      const r = lerp(0.017, 0.0025, far) * rand(0.6, 1.4);
      this.#after(far * 0.22, () => {
        const px = x + dx * dist, py = y + dy * dist;
        this.water.inkStroke([px - dx * r * 2.8, py - dy * r * 2.8], [px, py], r * 0.2, r, { rag: 0.8, mode: 'max' });
        if (i % 4 === 0) this.water.drop(px, py, 0.02, 0.05);
      });
    }
    for (let i = 0; i < 4; i++) {
      this.water.force(x + ux * i * 0.11, y + uy * i * 0.11, 0.07, ux * 0.5 * power, uy * 0.5 * power);
    }
    this.#clearing = 0.9;
    for (const f of this.fish) f.push(ux * 0.1, uy * 0.1);
    this.shoal.push(ux * 0.3 * power, uy * 0.3 * power);
    this.pond.push(ux * 0.3 * power, uy * 0.3 * power);
  }

  circle(x, y, radius, turn) {
    const dir = -turn; // 画面は y が下向きなので逆になる
    this.sound?.whirl(x / this.w);
    for (const finger of this.fingers.values()) if (finger.drag) finger.circled = true;
    const r = clamp(radius * 1.5, 0.13, 0.32);
    this.vortex = { x, y, radius: r, dir, t: 0, strength: 0, angle: 0, wait: 0 };
    // 渦の腕
    for (let arm = 0; arm < 3; arm++) {
      let prev = null;
      for (let i = 0; i <= 14; i++) {
        const k = i / 14;
        const a = (arm * TAU) / 3 - dir * k * 3.2;
        const p = [x + Math.cos(a) * r * (0.15 + k), y + Math.sin(a) * r * (0.15 + k)];
        if (prev) this.water.inkStroke(prev, p, 0.026 * (1 - k) + 0.006, 0.026 * (1 - k - 1 / 14) + 0.006, { amount: 0.9, rough: 0.45 });
        prev = p;
      }
    }
    this.water.drop(x, y, 0.06, -0.2);
  }

  /** 実時間ぶん進める。水は固定の刻み、鯉は毎コマ */
  update(dt) {
    this.time += dt;
    if (this.running) this.clock = this.#clock + dt * PACE;
    this.#rain(dt);
    this.sound?.update(this.sky, this.calm);
    if (this.fingers.size === 0) this.idle += dt;
    if (this.idle >= this.#inviteAt) {
      this.#inviteAt = this.idle + 30;
      if (this.shoal.fish.length < 4) this.#invite(); // もう魚がいる水面には足さない
    }
    const calmTarget = this.idle >= CALM_AFTER ? 1 : 0;
    this.calm += (calmTarget - this.calm) * ease(calmTarget ? 0.8 : 6, dt);
    const stirTarget = calmTarget ? 0 : this.fingers.size || this.idle < 2 ? 0.75 : 0.35;
    this.stir += (stirTarget - this.stir) * ease(calmTarget ? 0.9 : 3, dt);

    this.#clearing = Math.max(0, this.#clearing - dt);
    this.mistAlpha += this.#clearing > 0 ? (0.3 - this.mistAlpha) * ease(3, dt) : (1 - this.mistAlpha) * ease(0.15, dt);

    if (this.vortex) {
      const v = this.vortex;
      v.t += dt;
      v.strength = smoothstep(0, 0.7, v.t) * (1 - smoothstep(2.6, 4.8, v.t));
      // 回りながら小さな波を立て、渦の筋を水面に出す
      v.angle += v.dir * dt * 6;
      v.wait -= dt;
      if (v.wait <= 0 && v.strength > 0.3) {
        v.wait = 0.07;
        for (let i = 0; i < 2; i++) {
          const a = v.angle + i * Math.PI, d = v.radius * (0.75 + 0.3 * Math.sin(v.t * 3));
          this.water.drop(v.x + Math.cos(a) * d, v.y + Math.sin(a) * d, 0.024, 0.045 * v.strength);
        }
      }
      if (v.t > 4.8) this.vortex = null;
    }
    for (const b of this.bursts) {
      b.t += dt;
      b.reach += dt * 0.3;
      b.strength = b.power * Math.exp(-b.t * 2.6);
    }
    this.bursts = this.bursts.filter((b) => b.t < 1.6);

    const due = this.#later.filter((e) => e.at <= this.time);
    this.#later = this.#later.filter((e) => e.at > this.time);
    for (const e of due) e.run();

    for (const finger of this.fingers.values()) this.#whileHeld(finger, dt);
    this.#swim(dt);
    for (const stroke of this.hatchery.tick(dt, this.fingers.size > 0)) this.#hatch(stroke);
    this.#shoalStep(dt);
    this.#pondStep(dt);

    this.#acc = Math.min(this.#acc + dt, STEP * 4);
    while (this.#acc >= STEP - 1e-6) {
      this.water.step(this);
      this.#acc -= STEP;
    }
  }

  /** 雨粒は波だけを起こし、墨は落とさない */
  #rain(dt) {
    const { rain } = this.sky;
    if (rain <= 0) return;
    this.#rainDue += dt * RAIN_RATE * this.w * this.h * rain ** 1.5;
    for (; this.#rainDue >= 1; this.#rainDue--) {
      const big = Math.random() ** 3; // 大粒はまれ
      this.water.drop(rand(0, this.w), rand(0, this.h), 0.012 + 0.016 * big + rand(0, 0.005), 0.03 + 0.08 * big);
    }
  }

  #whileHeld(finger, dt) {
    const hold = finger.hold;
    if (!hold) return;
    this.idle = 0;
    hold.t += dt;
    const r = 0.02 + 0.06 * (1 - Math.exp(-hold.t * 0.7));
    const wobble = 1 + 0.07 * Math.sin(hold.t * 7);
    const { x, y } = finger;
    this.water.inkDot(x, y, r * wobble, { amount: smoothstep(0, 0.6, hold.t) * 0.95, rag: 0.55 });
    this.water.inkDot(x + Math.cos(hold.t * 2.3) * r * 0.5, y + Math.sin(hold.t * 3.1) * r * 0.5, r * 0.65, { amount: 0.8, rag: 1 });
    const a = hold.t * 1.7;
    this.water.inkDot(x + Math.cos(a) * r * 0.8, y + Math.sin(a) * r * 0.8, r * 0.35, { amount: 0.6, rag: 1 });
    hold.ripple += dt;
    if (hold.ripple > 0.5) {
      hold.ripple = 0;
      this.water.drop(x, y, r * 1.3, 0.05);
    }
  }

  #swim(dt) {
    const fingers = [...this.fingers.values()];
    const dragging = fingers.findLast((f) => f.drag) ?? null;
    const holding = fingers.at(-1) ?? null;
    for (const f of this.fish) {
      f.update(dt, {
        w: this.w, h: this.h, others: this.fish, vortex: this.vortex,
        drag: dragging, finger: holding, calm: this.calm, rest: this.rest,
      });
      // 指がそばにある間は回り続ける
      if (f.friendly && holding?.onFish === f) f.circle(2);

      const tail = f.spine.at(-1), c = Math.cos(f.heading), s = Math.sin(f.heading);
      if (f.thrust > 0.15) {
        const k = f.thrust * dt * 0.35;
        this.water.force(tail.x, tail.y, 0.025, -c * k, -s * k);
      }
      if (f.beat) this.water.drop(tail.x, tail.y, 0.028, 0.012 + 0.012 * Math.min(1, f.speed * 4));
      if (f.splashed) {
        this.sound?.plop(f.x / this.w);
        this.water.drop(f.x, f.y, LENGTH * 0.3, 0.35);
        this.bursts.push({ x: f.x, y: f.y, t: 0, reach: 0.03, power: 0.25, strength: 0 });
        for (let i = 0; i < 12; i++) {
          const a = rand(0, TAU), d = rand(0.05, 0.14);
          this.water.inkDot(f.x + Math.cos(a) * d, f.y + Math.sin(a) * d, rand(0.002, 0.007), { amount: 0.6, rag: 0.8 });
        }
        this.#shove(f.x, f.y, 0.1);
        this.#scare(f.x, f.y, 0.35);
      }
    }
  }

  #shoalStep(dt) {
    this.shoal.update(dt, {
      w: this.w, h: this.h, koi: this.fish, vortex: this.vortex,
      drag: [...this.fingers.values()].findLast((f) => f.drag) ?? null, calm: this.calm, rest: this.rest,
      shelter: this.pond.shelter,
    });
    for (const f of this.shoal.fish) {
      const tail = f.spine.at(-1);
      if (f.born) this.water.drop(tail.x, tail.y, 0.022, 0.03);
      else if (f.beat) this.water.drop(tail.x, tail.y, 0.012, 0.004);
      if (f.returning) {
        const k = f.gone / RETURN;
        const mid = f.spine[5];
        this.water.inkDot(mid.x, mid.y, lerp(0.005, 0.019, k), { amount: 0.3 + 0.5 * k, rag: 1 });
      }
    }
  }

  #pondStep(dt) {
    for (const finger of this.fingers.values()) if (finger.drag) this.pond.brush(finger.x, finger.y, dt);
    const gone = this.pond.update(dt, {
      w: this.w, h: this.h, vortex: this.vortex, clock: this.#clock, rain: this.sky.rain,
    });
    for (const thing of gone) this.water.painter.drop(thing);
    for (const thing of this.pond.all) {
      for (const e of thing.events) this.water.drop(e.x, e.y, e.radius, e.amp);
      // 墨に戻る間は、跡に滴を落とす
      if (!thing.returning) continue;
      const k = thing.gone / thing.leaving;
      if (k > 0.75) continue;
      for (const [x, y] of thing.dregs) {
        this.water.inkDot(x, y, lerp(0.005, 0.017, k), { amount: 0.15 + 0.35 * k, rag: 1 });
      }
    }
  }
}
