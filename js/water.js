// 水の流れ、波、墨を GPU で計算して描く
import * as S from './shaders.js';
import { program, target, pair, draw, noiseTexture } from './gl.js';
import { LENGTH, JOINTS } from './fish.js';
import { POINTS, EXT, CAP } from './shoal.js';
import { Painter } from './painter.js';
import { clamp, lerp, smoothstep } from './util.js';

const VEL_RES = 128, WAVE_RES = 256, INK_RES = 640, PRESSURE_ITER = 12;
export const STEP = 1 / 60;
const WAVE_GAIN = 3;
const STRIP_W = 384, STRIP_H = 64, ROWS = 16; // 線の墨の写し(1行が1本)
const STRIDE = POINTS * 2 + 8;                // 小魚1匹ぶんの値の数

export class Water {
  size = [1, 1];
  fog = 0;
  coverage = 0;
  #since = 0;
  #odd = false;
  #spine = new Float32Array(2 * JOINTS * 2);
  #fish = new Float32Array(8);

  constructor(gl) {
    this.gl = gl;
    this.noise = noiseTexture(gl);
    const names = ['COPY', 'ADVECT', 'CURL', 'VORTICITY', 'DIVERGENCE', 'PRESSURE', 'GRADIENT', 'SPLAT_VEL',
      'WAVE', 'DROP', 'SPLAT_INK', 'INK', 'COVERAGE', 'COMPOSITE', 'CAPTURE', 'LIFT'];
    this.p = Object.fromEntries(names.map((n) => [n, program(gl, S[n])]));
    this.cover = target(gl, 40, 40, gl.RGBA8, gl.UNSIGNED_BYTE);
    this.coverData = new Uint8Array(40 * 40 * 4);
    this.strips = target(gl, STRIP_W, STRIP_H * ROWS, gl.RGBA8, gl.UNSIGNED_BYTE);
    this.stripData = new Uint8Array(STRIP_W * STRIP_H * 4);
    this.row = 0;
    this.#initSmall();
    this.painter = new Painter(gl, this);
  }

  /** 小魚は1匹を1枚の四角として、まとめて描く */
  #initSmall() {
    const { gl } = this;
    this.p.SMALL = program(gl, S.SMALL, S.SMALL_VERTEX);
    this.smallData = new Float32Array(STRIDE * CAP * 2);
    this.smallVao = gl.createVertexArray();
    this.smallBuffer = gl.createBuffer();
    gl.bindVertexArray(this.smallVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.smallBuffer);
    for (let i = 0; i < STRIDE / 4; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, STRIDE * 4, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
  }

  /** 画面の比に合わせて作り直し、中身は写し取る */
  resize(w, h) {
    const { gl } = this;
    this.size = [w, h];
    const dim = (res) => [Math.round(w * res), Math.round(h * res)];
    const remake = (old, res) => {
      const next = pair(gl, ...dim(res));
      if (old) {
        this.p.COPY({ uTex: old.read });
        draw(gl, next.read);
        old.dispose();
      }
      return next;
    };
    this.vel = remake(this.vel, VEL_RES);
    this.wave = remake(this.wave, WAVE_RES);
    this.ink = remake(this.ink, INK_RES);
    for (const one of [this.pressure, this.div, this.curl]) one?.dispose();
    this.pressure = pair(gl, ...dim(VEL_RES));
    this.div = target(gl, ...dim(VEL_RES));
    this.curl = target(gl, ...dim(VEL_RES));
  }

  /** 範囲を絞って、今の内容に重ね描きする */
  #stamp(out, prog, values, minX, minY, maxX, maxY, mode) {
    const { gl } = this;
    const kx = out.width / this.size[0], ky = out.height / this.size[1];
    const x = Math.floor(minX * kx) - 1, y = Math.floor(minY * ky) - 1;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x, y, Math.max(0, Math.ceil(maxX * kx) + 1 - x), Math.max(0, Math.ceil(maxY * ky) + 1 - y));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.blendEquation({ max: gl.MAX, add: gl.FUNC_ADD, lift: gl.FUNC_REVERSE_SUBTRACT }[mode]);
    prog(values);
    draw(gl, out);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
  }

  /** 墨を置く。a から b へ、太さ ra から rb の一筆 */
  inkStroke(a, b, ra, rb, { amount = 1, rough = 0, rag = 0.45, mode = 'max', channels = [1, 0, 0, 0] } = {}) {
    const r = Math.max(ra, rb) * 1.6;
    this.#stamp(this.ink.read, this.p.SPLAT_INK,
      { uNoise: this.noise, uSize: this.size, uA: a, uB: b, uRa: ra, uRb: rb, uAmount: amount, uRough: rough, uRag: rag, uChannels: channels },
      Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, mode);
  }

  /** 小魚になる線の墨に印をつける。印は墨と一緒に流れる */
  tag(segments) {
    for (const { a, b, ra, rb } of segments) {
      this.inkStroke(a, b, ra * 1.5 + 0.006, rb * 1.5 + 0.006, { amount: 2, rag: 0.2, channels: [0, 0, 1, 1] });
    }
  }

  /**
   * 印のついた墨を写し取って水面から外す。流れてずれていれば、曲線を墨の方へ寄せる。
   * 返り値は寄せた曲線と、写しの行
   */
  capture(curve) {
    const { gl, p } = this;
    const row = this.row = (this.row + 1) % ROWS;
    const half = EXT;
    const shoot = (points, reach) => {
      p.CAPTURE({ uInk: this.ink.read, uNoise: this.noise, uSize: this.size, uCurve: points.flat(), uHalf: reach, uFog: this.fog });
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.strips.fbo);
      gl.viewport(0, row * STRIP_H, STRIP_W, STRIP_H);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    shoot(curve, half * 1.4);
    gl.readPixels(0, row * STRIP_H, STRIP_W, STRIP_H, gl.RGBA, gl.UNSIGNED_BYTE, this.stripData);
    const shift = curve.map((_, i) => {
      const mid = Math.round((i / (POINTS - 1)) * (STRIP_W - 1));
      let sum = 0, weight = 0;
      for (let x = Math.max(0, mid - 12); x <= Math.min(STRIP_W - 1, mid + 12); x++) {
        for (let y = 0; y < STRIP_H; y++) {
          const v = this.stripData[(y * STRIP_W + x) * 4];
          sum += v * (((y + 0.5) / STRIP_H) * 2 - 1);
          weight += v;
        }
      }
      return weight > 2000 ? (sum / weight) * half * 1.4 : null;
    });
    const points = curve.map((q, i) => {
      const near = [shift[i - 1], shift[i], shift[i], shift[i + 1]].filter((v) => v != null);
      const off = near.reduce((s, v) => s + v, 0) / (near.length || 1);
      const a = curve[Math.max(0, i - 1)], b = curve[Math.min(POINTS - 1, i + 1)];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [q[0] - ((b[1] - a[1]) / d) * off, q[1] + ((b[0] - a[0]) / d) * off];
    });
    shoot(points, half);

    p.LIFT({ uInk: this.ink.read, uSize: this.size, uCurve: points.flat(), uHalf: half });
    draw(gl, this.ink.write);
    this.ink.swap();
    return { points, row };
  }

  inkDot(x, y, radius, opts) {
    this.inkStroke([x, y], [x, y], radius, radius, opts);
  }

  force(x, y, radius, fx, fy) {
    const r = radius * 3;
    this.#stamp(this.vel.read, this.p.SPLAT_VEL,
      { uSize: this.size, uPos: [x, y], uForce: [fx, fy], uRadius: radius }, x - r, y - r, x + r, y + r, 'add');
  }

  drop(x, y, radius, amp) {
    this.#stamp(this.wave.read, this.p.DROP,
      { uSize: this.size, uPos: [x, y], uRadius: radius, uAmp: amp * WAVE_GAIN },
      x - radius, y - radius, x + radius, y + radius, 'add');
  }

  /** STEP 秒ぶん進める */
  step({ calm, vortex, bursts, sky }) {
    const { gl, p, size } = this;
    const run = (prog, values, pingpong) => {
      prog(values);
      draw(gl, pingpong.write);
      pingpong.swap();
    };
    const once = (prog, values, out) => {
      prog(values);
      draw(gl, out);
    };
    const v = new Float32Array(vortex ? [vortex.x, vortex.y, vortex.radius, vortex.strength * vortex.dir * 0.5] : [0, 0, 1, 0]);

    // 流れはゆるやかなので、2回に1回、2回ぶんをまとめて解く
    this.#odd = !this.#odd;
    if (this.#odd) {
      const dt = STEP * 2;
      run(p.ADVECT, { uVel: this.vel.read, uSize: size, uDt: dt, uDamp: 0.5 + calm * 1.8, uVortex: v }, this.vel);
      once(p.CURL, { uVel: this.vel.read }, this.curl);
      run(p.VORTICITY, { uVel: this.vel.read, uCurl: this.curl, uDt: dt }, this.vel);
      once(p.DIVERGENCE, { uVel: this.vel.read }, this.div);
      for (let i = 0; i < PRESSURE_ITER; i++) run(p.PRESSURE, { uPressure: this.pressure.read, uDiv: this.div }, this.pressure);
      run(p.GRADIENT, { uVel: this.vel.read, uPressure: this.pressure.read }, this.vel);
    }

    for (let i = 0; i < 2; i++) run(p.WAVE, { uWave: this.wave.read, uDamp: 0.9952 - calm * 0.012 - sky.rain * 0.0025 }, this.wave);

    // 跡の薄れは1秒ごとにまとめて行う(半精度では毎回の微小な引き算が消えるため)
    this.#since += STEP;
    let fade = 1, subtract = 0;
    if (this.#since >= 1) {
      this.#since = 0;
      this.#measure();
      const crowd = 1 + 14 * smoothstep(0.22, 0.42, this.coverage);
      fade = Math.exp(-0.004 * crowd);
      subtract = 0.0006 * crowd;
    }
    const burstData = new Float32Array(12);
    bursts.slice(-3).forEach((b, i) => burstData.set([b.x, b.y, b.reach, b.strength], i * 4));
    const settle = 1 - Math.exp(-(0.1 + smoothstep(0.3, 0.5, this.coverage) * 0.3) * STEP);
    run(p.INK, { uInk: this.ink.read, uVel: this.vel.read, uNoise: this.noise, uSize: size, uDt: STEP,
      uSettle: settle, uFade: fade, uSubtract: subtract, uVortex: v, uBurst: burstData }, this.ink);
  }

  #measure() {
    const { gl } = this;
    this.p.COVERAGE({ uInk: this.ink.read });
    draw(gl, this.cover);
    gl.readPixels(0, 0, 40, 40, gl.RGBA, gl.UNSIGNED_BYTE, this.coverData);
    let n = 0;
    for (let i = 0; i < this.coverData.length; i += 4) if (this.coverData[i] > 127) n++;
    this.coverage = n / 1600;
  }

  render({ time, stir, mistAlpha, fish, sky, shoal, pond }) {
    const [w, h] = this.size;
    fish.forEach((f, k) => {
      f.spine.forEach((q, i) => this.#spine.set([q.x, q.y], (k * JOINTS + i) * 2));
      this.#fish.set([LENGTH, f.leap, f.fin, f.tail], k * 4);
    });
    // 日は朝の右上から、大きくなりながら下へ沈む。月は左上
    const top = h - clamp(h * 0.16, 0.2, 0.34), low = 1 - sky.sunHeight;
    const sun = [lerp(w - 0.22, w * 0.6, smoothstep(0, 0.6, low)), lerp(top, -0.32, low)];
    this.p.COMPOSITE({
      uInk: this.ink.read, uWave: this.wave.read, uNoise: this.noise, uSize: this.size,
      uSun: sun, uSunLook: [sky.sunSize, sky.sunVis], uMoon: [clamp(w * 0.24, 0.24, 0.5), top],
      uSky: [sky.fog, sky.overcast, sky.dusk, sky.split], uNight: [sky.stain, sky.drain, sky.moon, sky.stars],
      uRain: sky.rain, uMistAlpha: mistAlpha,
      // 雨の間は指を離していても映り込みが揺れる
      uTime: time, uStir: Math.max(stir, sky.rain * 0.8), uSpine: this.#spine, uFish: this.#fish,
    });
    draw(this.gl, null);
    this.fog = sky.fog;
    const scenery = {
      uWave: this.wave.read, uNoise: this.noise, uSize: this.size, uMistAlpha: mistAlpha, uTime: time,
      uSky: [sky.fog, sky.overcast, sky.dusk, sky.split], uNight: [sky.stain, sky.drain, sky.moon, sky.stars],
    };
    // 水草の奥の葉と海老、小魚、手前の葉と蓮の順に重ねる
    this.painter.render(pond, false, scenery);
    this.#renderSmall(shoal.fish, scenery);
    this.painter.render(pond, true, scenery);
  }

  #renderSmall(fish, scenery) {
    if (!fish.length) return;
    const { gl } = this;
    const n = Math.min(fish.length, this.smallData.length / STRIDE);
    for (let k = 0; k < n; k++) {
      const f = fish[k], at = k * STRIDE;
      f.spine.forEach((q, i) => this.smallData.set([q.x, q.y], at + i * 2));
      this.smallData.set([f.length, f.swimming ? 1 : f.gather, f.fade, f.row + f.seed * 0.9,
        f.radius, EXT / (f.stroke + 2 * EXT), f.pace, f.species + f.hue], at + POINTS * 2);
    }
    gl.bindVertexArray(this.smallVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.smallBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.smallData.subarray(0, n * STRIDE), gl.DYNAMIC_DRAW);
    this.p.SMALL({ uStrips: this.strips, uHalf: EXT, ...scenery });
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }
}
