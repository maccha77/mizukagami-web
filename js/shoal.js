// 描いた短い線から生まれる小魚。画面に依存しない。単位は画面の短辺、y は上向き
import { TAU, clamp, lerp, wrapAngle, ease, smoothstep } from './util.js';
import { measure, along, dedupe } from './classify.js';

export const WAIT = 0.4;          // 手を止めてから目覚めるまで(秒)
const STAGGER = 0.1;             // 続けて目覚める間隔
export const BIRTH = 0.75;         // 線が魚になるまで
export const RETURN = 0.45;       // 墨に戻るまで
export const CAP = 12;
export const POINTS = 16;         // 背骨の点の数
export const EXT = 0.042;         // 線の両端の丸みを含めるための延長
export const SMALL_MAX_TURN = 9;  // rad/s

// 短い線から生まれる魚。share は出る割合(%)。番号は shaders.js の形と対応する
// size 長さの倍率, max 長さの上限, sway 体の振れ, wave うねりの数, front 頭側の振れ, flex 曲がりやすさ
export const SPECIES = [
  { name: 'minnow', share: 55, size: 1, max: 0.2, sway: 0.13, wave: 4.5, front: 0, flex: 0.11, swim: 1, turn: 1, reach: 0.035, school: true },
  { name: 'goldfish', share: 20, size: 1.2, max: 0.16, sway: 0.09, wave: 4, front: 0, flex: 0.1, swim: 0.6, turn: 0.8, reach: 0.04, school: true },
  { name: 'eel', share: 13, size: 2.2, max: 0.25, sway: 0.07, wave: 9, front: 0.3, flex: 0.2, swim: 0.7, turn: 0.9, reach: 0.035 },
  { name: 'catfish', share: 9, size: 1.7, max: 0.2, sway: 0.1, wave: 3.6, front: 0, flex: 0.1, swim: 0.45, turn: 0.5, reach: 0.045 },
  { name: 'ray', share: 3, size: 1.9, max: 0.22, sway: 0.05, wave: 3, front: 0, flex: 0.05, swim: 0.5, turn: 0.4, reach: 0.07 },
];

/** 0〜1 の乱数から、割合に従って魚の番号を選ぶ */
export function pickSpecies(roll) {
  let left = roll * 100;
  const i = SPECIES.findIndex((s) => (left -= s.share) < 0);
  return i < 0 ? 0 : i;
}

/** 描いた点の列を、描き終わりを先頭にした等間隔の POINTS 点にする */
export function strokeCurve(drawn) {
  const points = dedupe(drawn).reverse();
  const sums = measure(points);
  const length = sums.at(-1);
  const curve = Array.from({ length: POINTS }, (_, i) => along(points, sums, lerp(-EXT, length + EXT, i / (POINTS - 1))));
  return { points: curve, length };
}

/** 手が離れて WAIT 秒たつと、待っている線を順に返す */
export class Hatchery {
  waiting = [];
  #quiet = 0;
  #gap = 0;

  add(stroke) {
    this.waiting.push(stroke);
  }

  tick(dt, touching) {
    this.#quiet = touching ? 0 : this.#quiet + dt;
    this.#gap = Math.max(0, this.#gap - dt);
    if (this.#quiet < WAIT - 1e-9 || this.#gap > 0 || !this.waiting.length) return [];
    this.#gap = STAGGER;
    return [this.waiting.shift()];
  }
}

export class SmallFish {
  heading = 0;
  turn = 0;
  speed = 0;
  thrust = 0;
  amp = 0;
  phase = 0;
  age = 0;       // 生まれ始めてからの秒
  gone = 0;      // 墨に戻り始めてからの秒
  returning = false;
  beat = false;  // この更新でひと掻きした
  born = false;  // この更新で泳ぎ出した
  #burst = 0;
  #glide = 0;
  #flee = 0;
  #from = [0, 0];
  #goal = null;
  #goalTime = 0;
  #impulse = [0, 0];
  #wary = 0;    // 驚いた後、しばらく隠れたがる

  /** curve は strokeCurve の結果(pace と bend は strokeTraits)。row は墨の写しの置き場所 */
  constructor(curve, row = 0, random = Math.random) {
    this.random = random;
    this.row = row;
    this.seed = random();
    this.hue = random() * 0.99;
    this.curve = curve.points.map((p) => [...p]);
    this.stroke = curve.length;
    this.radius = curve.radius ?? 0.022; // 描いた線の半分の太さ
    this.pace = curve.pace ?? 0.5;       // 描いた速さ 0〜1
    this.bend = curve.bend ?? 0;         // 曲げた向き -1〜1
    this.species = curve.species ?? 0;
    this.kind = SPECIES[this.species];
    this.length = Math.min(this.kind.max, this.kind.size * lerp(0.075, 0.13, clamp((curve.length - 0.08) / 0.27, 0, 1)) * (0.93 + 0.14 * random())
      * lerp(0.88, 1.14, this.pace));
    this.spine = Array.from({ length: POINTS }, () => ({ x: 0, y: 0 }));
    this.joints = null;
    this.phase = random() * TAU;
    this.#pose();
  }

  get swimming() {
    return this.joints !== null;
  }

  /** 線が体へ集まった割合 0〜1 */
  get gather() {
    return smoothstep(0.1, BIRTH, this.age);
  }

  get fade() {
    return 1 - smoothstep(0, RETURN, this.gone);
  }

  /** 生まれる途中の背骨: 描いた曲線の上を、描き終わりへ集まる */
  #pose() {
    const g = this.gather, sums = measure(this.curve);
    const span = this.stroke + 2 * EXT;
    // 曲線の点は弧の長さが多少ずれるので、割合で読む
    const at = (arc) => along(this.curve, sums, ((arc + EXT) / span) * sums.at(-1));
    const quiver = Math.sin(Math.PI * clamp(this.age / 0.4, 0, 1)) * 0.0045;
    for (let i = 0; i < POINTS; i++) {
      const u = i / (POINTS - 1);
      const arc = lerp(u * span - EXT, u * this.length, g);
      const p = at(arc), q = at(arc + 0.005);
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const off = quiver * Math.sin(this.age * 34 - u * 9) * (0.3 + u);
      this.spine[i].x = p[0] - ((q[1] - p[1]) / d) * off;
      this.spine[i].y = p[1] + ((q[0] - p[0]) / d) * off;
    }
    this.x = this.spine[0].x;
    this.y = this.spine[0].y;
  }

  #start() {
    this.joints = this.spine.map((p) => ({ ...p }));
    const [a, , , b] = this.joints;
    this.heading = Math.atan2(a.y - b.y, a.x - b.x);
    this.speed = 0.09;
    this.thrust = 1;
    this.#burst = 0.3; // 尾で一蹴り
    this.born = true;
    this.beat = true;
  }

  release() {
    this.returning = true;
  }

  touches(x, y, reach = this.kind.reach) {
    return this.swimming && !this.returning && this.spine.some((p) => Math.hypot(p.x - x, p.y - y) < reach);
  }

  /** 点から逃げる。radius より遠ければ気にしない */
  scare(x, y, radius) {
    if (!this.swimming) return;
    const d = Math.hypot(this.x - x, this.y - y);
    if (d >= radius) return;
    const near = 1 - d / radius;
    this.#from = [x, y];
    this.#flee = Math.max(this.#flee, 0.45 + 0.7 * near);
    this.#wary = 7;
    this.#burst = 0.25 + 0.2 * near;
    this.#goal = null;
    const k = (0.2 * near) / (d || 1);
    this.push((this.x - x) * k, (this.y - y) * k);
  }

  push(vx, vy) {
    if (!this.swimming) return;
    this.#impulse[0] = clamp(this.#impulse[0] + vx, -0.35, 0.35);
    this.#impulse[1] = clamp(this.#impulse[1] + vy, -0.35, 0.35);
  }

  #intent(dt, { w, h, drag, calm = 0, rest, shelter = [] }) {
    if (this.#flee > 0) return { x: this.x - this.#from[0], y: this.y - this.#from[1], vigor: 1 };
    // 静かな時と驚いた後は、多くが水草へ寄り、葉の間を縫う
    if (!drag && shelter.length && (calm > 0.3 || this.#wary > 0) && this.seed < 0.8) {
      const s = shelter[Math.floor(this.seed * 97) % shelter.length];
      this.#goalTime -= dt;
      if (!this.#goal || this.#goalTime <= 0 || Math.hypot(this.#goal[0] - this.x, this.#goal[1] - this.y) < 0.05) {
        const side = this.#goal && this.#goal[0] > s.x ? -1 : 1;
        this.#goal = [s.x + side * (0.04 + 0.07 * this.random()), s.y + (this.random() - 0.5) * 0.16];
        this.#goalTime = 1.5 + this.random() * 2;
      }
      const dx = this.#goal[0] - this.x, dy = this.#goal[1] - this.y;
      const d = Math.hypot(dx, dy) || 1e-6;
      return { x: dx / d, y: dy / d, vigor: 0.3 };
    }
    const goal = drag ?? (calm > 0.3 ? rest : null);
    if (goal) {
      const dx = goal.x - this.x, dy = goal.y - this.y;
      const d = Math.hypot(dx, dy) || 1e-6;
      const stop = drag ? 0.08 : 0.21;
      // 近づいたら回り込む向きへ
      const side = clamp(1 - (d - stop * 0.5) / stop, 0, 1) * (this.seed < 0.5 ? 1.4 : -1.4);
      return {
        x: (dx / d) * (1 - Math.abs(side) * 0.8) - (dy / d) * side,
        y: (dy / d) * (1 - Math.abs(side) * 0.8) + (dx / d) * side,
        vigor: drag ? 0.45 + 0.5 * smoothstep(stop, 0.4, d) : 0.12 + 0.3 * smoothstep(stop, 0.5, d),
      };
    }
    this.#goalTime -= dt;
    if (!this.#goal || this.#goalTime <= 0 || Math.hypot(this.#goal[0] - this.x, this.#goal[1] - this.y) < 0.08) {
      this.#goal = [lerp(0.1, w - 0.1, this.random()), lerp(0.1, h - 0.1, this.random())];
      this.#goalTime = 2 + this.random() * 4;
    }
    const dx = this.#goal[0] - this.x, dy = this.#goal[1] - this.y;
    const d = Math.hypot(dx, dy) || 1e-6;
    return { x: dx / d, y: dy / d, vigor: 0.4, free: true };
  }

  update(dt, world) {
    this.beat = false;
    this.born = false;
    // 墨に戻る間は、その場にとどまって滴になる
    if (this.returning) {
      this.gone += dt;
      return;
    }
    if (!this.swimming) {
      this.age = Math.min(BIRTH, this.age + dt);
      this.#pose();
      if (this.age >= BIRTH) this.#start();
      return;
    }
    const { w, h, others = [], koi = [], vortex } = world;
    this.#flee = Math.max(0, this.#flee - dt);
    this.#wary = Math.max(0, this.#wary - dt);
    const want = this.#intent(dt, world);
    const length = Math.hypot(want.x, want.y) || 1;
    let dx = want.x / length, dy = want.y / length, vigor = want.vigor;

    // ゆるい群れ: 近すぎれば離れ、向きをそろえ、仲間の中ほどへ寄る
    let n = 0, ax = 0, ay = 0, cx = 0, cy = 0;
    for (const o of others) {
      if (o === this || !o.swimming || o.returning) continue;
      const ox = this.x - o.x, oy = this.y - o.y;
      const d = Math.hypot(ox, oy);
      if (d > 0.3 || d < 1e-6) continue;
      const room = 0.11 + (this.length + o.length) * 0.12; // 大きい魚ほど間をあける
      const apart = Math.max(0, 1 - d / room) * 3.5;
      dx += (ox / d) * apart;
      dy += (oy / d) * apart;
      if (!this.kind.school || o.species !== this.species) continue; // 群れるのは同じ種類だけ
      ax += Math.cos(o.heading);
      ay += Math.sin(o.heading);
      cx += o.x;
      cy += o.y;
      n++;
    }
    if (n) {
      const loose = this.#flee > 0 ? 0.15 : 1;
      const tx = cx / n - this.x, ty = cy / n - this.y;
      dx += ((ax / n) * 0.6 + tx * 2.2) * loose;
      dy += ((ay / n) * 0.6 + ty * 2.2) * loose;
    }
    // 鯉には道をゆずる
    for (const f of koi) {
      for (let i = 0; i < f.spine.length; i += 3) {
        const ox = this.x - f.spine[i].x, oy = this.y - f.spine[i].y;
        const d = Math.hypot(ox, oy) || 1e-6;
        if (d > 0.12) continue;
        const k = (1 - d / 0.12) * 3;
        dx += (ox / d) * k;
        dy += (oy / d) * k;
        vigor = Math.max(vigor, 0.75 * (1 - d / 0.12));
      }
    }
    const m = Math.min(0.13, w * 0.15, h * 0.15);
    const wallX = Math.max(0, (m - this.x) / m) - Math.max(0, (this.x - (w - m)) / m);
    const wallY = Math.max(0, (m - this.y) / m) - Math.max(0, (this.y - (h - m)) / m);
    dx += wallX * 3.5;
    dy += wallY * 3.5;
    const wall = Math.min(1, Math.hypot(wallX, wallY));

    if (vortex) {
      const vx = this.x - vortex.x, vy = this.y - vortex.y;
      const d = Math.hypot(vx, vy) || 1e-6;
      const k = vortex.strength * (1 - smoothstep(vortex.radius, vortex.radius * 2.6, d));
      if (k > 0) {
        const pull = clamp((d - vortex.radius * 0.6) * 6, -1, 1);
        dx = lerp(dx, ((-vy / d) * vortex.dir - (vx / d) * pull) * 2, k);
        dy = lerp(dy, ((vx / d) * vortex.dir - (vy / d) * pull) * 2, k);
        vigor = lerp(vigor, 0.9, k);
        this.x -= (vx / d) * pull * k * 0.09 * dt;
        this.y -= (vy / d) * pull * k * 0.09 * dt;
      }
    }

    const scared = this.#flee > 0;
    const nimble = lerp(0.65, 1.35, this.pace);
    const limit = scared ? SMALL_MAX_TURN : (3.5 + vigor) * nimble * this.kind.turn + wall * 2.5;
    const diff = wrapAngle(Math.atan2(dy, dx) - this.heading);
    // 曲げた線の魚は、行き先より癖が勝って弧を描く
    const habit = scared || wall > 0.25 ? 0 : this.bend * (want.free ? 1 : 0.5);
    const wanted = clamp(diff * (scared ? 8 : 4 * (1 - 0.94 * Math.abs(habit))) + habit * 1.0, -limit, limit);
    this.turn += (wanted - this.turn) * ease(scared ? 16 : 8, dt);
    this.turn = clamp(this.turn, -SMALL_MAX_TURN, SMALL_MAX_TURN);
    this.heading = wrapAngle(this.heading + this.turn * dt);

    // すばやく掻いて、すっと滑る
    if (this.#burst > 0) {
      this.#burst -= dt;
      if (this.#burst <= 0) this.#glide = lerp(1.2, 0.08, vigor) * (0.5 + this.random()) * lerp(1.7, 0.5, this.pace);
    } else {
      this.#glide -= dt;
      if (this.#glide <= 0) {
        this.#burst = 0.14 + 0.2 * this.random();
        this.beat = true;
      }
    }
    const power = this.#burst > 0 ? (scared ? 1.7 : 0.45 + 0.7 * vigor) : 0.05;
    this.thrust += (power - this.thrust) * ease(14, dt);
    this.speed += (this.thrust * 0.6 * this.kind.swim * lerp(0.5, 1.6, this.pace) - this.speed * (2 + wall)) * dt;

    this.x += (Math.cos(this.heading) * this.speed + this.#impulse[0]) * dt;
    this.y += (Math.sin(this.heading) * this.speed + this.#impulse[1]) * dt;
    const fade = Math.exp(-2.6 * dt);
    this.#impulse[0] *= fade;
    this.#impulse[1] *= fade;
    this.x += (clamp(this.x, 0.035, w - 0.035) - this.x) * ease(10, dt);
    this.y += (clamp(this.y, 0.035, h - 0.035) - this.y) * ease(10, dt);
    this.x = clamp(this.x, 0, w);
    this.y = clamp(this.y, 0, h);
    this.#body(dt);
  }

  #body(dt) {
    const joints = this.joints, seg = this.length / (POINTS - 1);
    joints[0].x = this.x;
    joints[0].y = this.y;
    let prev = this.heading + Math.PI;
    for (let i = 1; i < POINTS; i++) {
      const a = joints[i - 1], b = joints[i];
      const bend = clamp(wrapAngle(Math.atan2(b.y - a.y, b.x - a.x) - prev), -this.kind.flex, this.kind.flex) * Math.exp(-4 * dt);
      prev += bend;
      b.x = a.x + Math.cos(prev) * seg;
      b.y = a.y + Math.sin(prev) * seg;
    }
    const effort = Math.min(1, this.thrust);
    this.amp += (0.2 + 0.8 * effort - this.amp) * ease(7, dt);
    this.phase = (this.phase + dt * TAU * (0.8 + effort * 3.6 + this.speed * 5) * lerp(0.6, 1.35, this.pace)) % TAU;
    for (let i = 0; i < POINTS; i++) {
      const s = i / (POINTS - 1);
      const a = joints[Math.max(0, i - 1)], b = joints[Math.min(POINTS - 1, i + 1)];
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const off = this.length * this.kind.sway * this.amp * (lerp(this.kind.front, 1, s * s) - 0.06) * Math.sin(this.phase - s * this.kind.wave);
      this.spine[i].x = joints[i].x - ((b.y - a.y) / d) * off;
      this.spine[i].y = joints[i].y + ((b.x - a.x) / d) * off;
    }
  }

  rescale(kx, ky) {
    const dx = this.x * (kx - 1), dy = this.y * (ky - 1);
    this.x += dx;
    this.y += dy;
    this.#goal = null;
    for (const p of [...(this.joints ?? []), ...this.spine]) {
      p.x += dx;
      p.y += dy;
    }
    for (const p of this.curve) {
      p[0] += dx;
      p[1] += dy;
    }
  }
}

export class Shoal {
  fish = []; // 生まれた順

  add(fish) {
    this.fish.push(fish);
    const live = this.fish.filter((f) => !f.returning);
    for (const old of live.slice(0, Math.max(0, live.length - CAP))) old.release();
    return fish;
  }

  touching(x, y) {
    return this.fish.findLast((f) => f.touches(x, y)) ?? null;
  }

  scare(x, y, radius) {
    for (const f of this.fish) f.scare(x, y, radius);
  }

  push(vx, vy) {
    for (const f of this.fish) f.push(vx, vy);
  }

  update(dt, world) {
    for (const f of this.fish) f.update(dt, { ...world, others: this.fish });
    this.fish = this.fish.filter((f) => f.gone < RETURN);
  }

  rescale(kx, ky) {
    for (const f of this.fish) f.rescale(kx, ky);
  }
}
