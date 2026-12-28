// 手の動きに応える音。音源ファイルは使わず、すべてその場で合成する
import { clamp, lerp, rand } from './util.js';

const SCALE = [0, 1, 5, 7, 8]; // 都節
const ROOT = 293.66; // D4
// 低い音は、スマホの小さなスピーカーでも鳴る 140Hz 前後より上に置く
const CAP = 16;      // 同時に鳴る声
const SWELL = 0.09;  // 長押しのうなりの大きさ
const GAP = { tap: 0.045, cluster: 0, birth: 0.25, back: 0.3, plop: 0.2, flick: 0.15, whirl: 1.5, drip: 0.14, insect: 1 };
const FIGURES = { // 生まれた時の短い節 [音の段, 遅れ秒, 長さ, 大きさ]
  minnow: [[2, 0, 0.5, 0.12], [4, 0.14, 0.7, 0.1]],
  goldfish: [[2, 0, 0.6, 0.11], [5, 0.18, 0.9, 0.09]],
  eel: [[3, 0, 0.3, 0.1], [2, 0.1, 0.3, 0.09], [1, 0.2, 0.7, 0.1]],
  catfish: [[0, 0, 1.2, 0.15], [-1, 0.32, 1.3, 0.12]],
  ray: [[0, 0, 1.6, 0.12], [2, 0.24, 1.5, 0.1], [4, 0.48, 1.4, 0.09], [7, 0.76, 2, 0.07]], // まれなので長く響く
  shrimp: [[4, 0, 0.18, 0.1], [3, 0.08, 0.18, 0.09], [5, 0.16, 0.3, 0.09]],
  lotus: [[0, 0, 1.8, 0.14]],
  weed: [[1, 0, 0.9, 0.11], [-1, 0.28, 1.2, 0.1]],
};

/** 都節の段(0 が D4、負は下)の周波数 */
export function degreeFreq(degree) {
  const n = SCALE.length, i = ((degree % n) + n) % n;
  return ROOT * 2 ** (Math.floor(degree / n) + SCALE[i] / 12);
}

/** 高さ(0 下〜1 上)、景色、生き物の色(0〜1)から音の段を選ぶ。刻で音域が少しずれる */
export function noteDegree(v, sky, hue = 0) {
  const shift = Math.round(2 * sky.stars - 3 * sky.dusk - sky.overcast);
  const degree = Math.min(Math.floor(clamp(v, 0, 1) * 9), 8) - 5 + Math.floor(clamp(hue, 0, 0.999) * 5) + shift;
  return Math.max(degree, -5); // これより下は小さなスピーカーで鳴らない
}

export const panFor = (u) => (clamp(u, 0, 1) - 0.5) * 1.4;

/** 刻ごとの背景の大きさ。静まるほど薄くなる */
export function ambienceFor(sky, calm) {
  const thin = 1 - 0.75 * clamp(calm, 0, 1);
  return {
    drone: 0.012 * sky.fog * (1 - sky.rain) * thin,
    rain: 0.032 * sky.rain * thin,
    drips: 2.5 * sky.rain * thin,       // 毎秒の滴
    insects: sky.stars * thin,          // 虫の声の出やすさ
  };
}

/** 声の数と間隔の制限 */
export class Limiter {
  ends = [];
  #last = {};

  take(kind, now, length, count = 1) {
    this.ends = this.ends.filter((end) => end > now);
    if (this.ends.length + count > CAP) return false;
    if (now - (this.#last[kind] ?? -Infinity) < GAP[kind]) return false;
    this.#last[kind] = now;
    for (let i = 0; i < count; i++) this.ends.push(now + length);
    return true;
  }
}

export class Sound {
  muted = false;
  limiter = new Limiter();
  ctx = null;
  #dead = false;
  #sky = null;
  #nextUpdate = 0;
  #nextInsect = 0;
  #swells = new Map(); // 指の id -> 長押しのうなり

  /** 確認用に OfflineAudioContext を渡せる。普段は最初の一触れで作る */
  constructor(context = null) {
    if (context) this.#safe(() => this.#build(context));
  }

  /** 利用者の操作の中で呼ぶ。中断(iOS)からの復帰も兼ねる */
  unlock() {
    this.#safe(() => {
      if (!this.ctx) {
        const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
        if (!Context) return;
        this.#build(new Context());
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    });
  }

  pause(hidden) {
    this.#safe(() => {
      if (!this.ctx) return;
      (hidden ? this.ctx.suspend() : this.ctx.resume()).catch(() => {});
    });
  }

  toggleMute() {
    this.muted = !this.muted;
    this.#safe(() => this.master?.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.03));
  }

  // 音で失敗しても絵は止めない
  #safe(run) {
    if (this.#dead) return;
    try {
      run();
    } catch (error) {
      console.warn(error);
      this.#dead = true;
      this.ctx?.close?.()?.catch(() => {});
    }
  }

  #play(run) {
    if (this.ctx && !this.muted) this.#safe(() => run(this.ctx.currentTime));
  }

  #node(type, props = {}) {
    const node = this.ctx[`create${type}`]();
    for (const [key, value] of Object.entries(props)) {
      if (node[key]?.setValueAtTime) node[key].value = value;
      else node[key] = value;
    }
    return node;
  }

  #chain(...nodes) {
    nodes.reduce((a, b) => (a.connect(b), b));
    return nodes;
  }

  #build(ctx) {
    this.ctx = ctx;
    const rate = ctx.sampleRate;
    const limit = this.#node('DynamicsCompressor', { threshold: -10, knee: 6, ratio: 20, attack: 0.002, release: 0.2 });
    this.master = this.#node('Gain', { gain: this.muted ? 0 : 1 });
    this.bus = this.#node('Gain');
    this.#chain(this.bus, this.master, limit, ctx.destination);
    // 響きは雑音を減衰させて作る
    const impulse = ctx.createBuffer(2, Math.round(rate * 1.6), rate);
    for (let c = 0; c < 2; c++) {
      const data = impulse.getChannelData(c);
      for (let i = 0; i < data.length; i++) data[i] = rand(-1, 1) * (1 - i / data.length) ** 3.5;
    }
    this.send = this.#node('Gain', { gain: 0.35 });
    this.#chain(this.send, this.#node('Convolver', { buffer: impulse }),
      this.#node('BiquadFilter', { type: 'lowpass', frequency: 1800 }), this.bus);
    this.noise = ctx.createBuffer(1, rate * 2, rate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = rand(-1, 1);

    // 鳴り続ける層は音量 0 で用意しておく
    this.brushLevel = this.#node('Gain', { gain: 0 });
    this.brushTone = this.#node('BiquadFilter', { type: 'bandpass', frequency: 2000, Q: 0.6 });
    this.brushPan = this.#node('StereoPanner');
    this.#chain(this.#hiss(), this.brushTone, this.brushLevel, this.brushPan, this.bus);
    this.rainLevel = this.#node('Gain', { gain: 0 });
    this.#chain(this.#hiss(), this.#node('BiquadFilter', { type: 'lowpass', frequency: 1400 }),
      this.#node('BiquadFilter', { type: 'highpass', frequency: 250 }), this.rainLevel, this.bus);
    this.droneLevel = this.#node('Gain', { gain: 0 });
    for (const freq of [degreeFreq(-5), degreeFreq(-5) * 1.004]) {
      const osc = this.#node('Oscillator', { frequency: freq });
      this.#chain(osc, this.droneLevel);
      osc.start();
    }
    this.#chain(this.droneLevel, this.bus);
  }

  #hiss() {
    const source = this.#node('BufferSource', { buffer: this.noise, loop: true });
    source.start(this.ctx.currentTime, rand(0, 1.9));
    return source;
  }

  /** source → 包絡 → 左右 → 出力と響き。鳴り終えたら外す */
  #voice(source, u, filter = null) {
    const gain = this.#node('Gain', { gain: 0 });
    const pan = this.#node('StereoPanner', { pan: panFor(u) });
    const nodes = this.#chain(source, ...(filter ? [filter] : []), gain, pan, this.bus);
    pan.connect(this.send);
    source.onended = () => nodes.slice(0, -1).forEach((n) => n.disconnect());
    return { gain: gain.gain, pan: pan.pan };
  }

  /** 水滴。音程が素早く下がってから少し戻る。fall なら下がりきる */
  #drop(freq, u, at, level, length, fall = false) {
    const osc = this.#node('Oscillator', { detune: rand(-9, 9) });
    const { gain } = this.#voice(osc, u);
    osc.frequency.setValueAtTime(freq * 1.25, at);
    osc.frequency.exponentialRampToValueAtTime(freq * (fall ? 1 : 0.86), at + 0.03);
    osc.frequency.exponentialRampToValueAtTime(freq * (fall ? 0.55 : 1.04), at + (fall ? length * 0.8 : 0.11));
    gain.setValueAtTime(0, at);
    gain.linearRampToValueAtTime(level, at + 0.012);
    gain.exponentialRampToValueAtTime(level * 0.004, at + length);
    gain.linearRampToValueAtTime(0, at + length + 0.03);
    osc.start(at);
    osc.stop(at + length + 0.05);
  }

  #note(u, v, hue) {
    return degreeFreq(noteDegree(v, this.#sky ?? { stars: 0, dusk: 0, overcast: 0 }, hue));
  }

  tap(u, v) {
    this.#play((now) => {
      if (this.limiter.take('tap', now, 0.8)) this.#drop(this.#note(u, v), u, now, 0.2, 0.75);
    });
  }

  cluster(u, v) {
    this.#play((now) => {
      if (!this.limiter.take('cluster', now, 0.9, 3)) return;
      for (let i = 0; i < 3; i++) {
        this.#drop(this.#note(u, v + rand(-0.2, 0.25)), u + rand(-0.12, 0.12), now + 0.06 + i * 0.07, 0.1, 0.6);
      }
    });
  }

  birth(kind, hue, u, v) {
    this.#play((now) => {
      const figure = FIGURES[kind];
      if (!figure || !this.limiter.take('birth', now, 1.6, figure.length)) return;
      const base = noteDegree(v * 0.4, this.#sky ?? { stars: 0, dusk: 0, overcast: 0 }, hue);
      for (const [step, delay, length, level] of figure) this.#drop(degreeFreq(base + step), u, now + delay, level, length);
    });
  }

  /** 墨に戻る */
  back(u, v) {
    this.#play((now) => {
      if (this.limiter.take('back', now, 0.9)) this.#drop(this.#note(u, v), u, now, 0.15, 0.8, true);
    });
  }

  /** 鯉の着水 */
  plop(u) {
    this.#play((now) => {
      if (this.limiter.take('plop', now, 0.6)) this.#drop(degreeFreq(-4), u, now, 0.22, 0.45);
    });
  }

  /** 紙をこする筆。動いた時だけ鳴り、次の動きがなければすぐ消える */
  brush(u, speed) {
    this.#play((now) => {
      const fast = clamp(speed / 1.8, 0, 1);
      const level = this.brushLevel.gain;
      level.cancelScheduledValues(now);
      level.setTargetAtTime(speed > 0.02 ? lerp(0.013, 0.08, fast) : 0, now, 0.02);
      level.setTargetAtTime(0, now + 0.07, 0.03);
      this.brushTone.frequency.setTargetAtTime(lerp(600, 2000, fast), now, 0.04);
      this.brushPan.pan.setTargetAtTime(panFor(u), now, 0.04);
    });
  }

  /** 長押し: 低いうなりが満ちていく */
  swell(id, u) {
    this.#play((now) => {
      if (this.#swells.has(id) || this.#swells.size >= 3) return;
      const osc = this.#node('Oscillator', { frequency: degreeFreq(-5) });
      const release = this.#node('Gain'); // 離した時は包絡をいじらず、こちらを絞る
      const { gain } = this.#voice(osc, u, release);
      gain.setValueAtTime(0, now);
      gain.linearRampToValueAtTime(SWELL, now + 2.5);
      osc.frequency.setValueAtTime(degreeFreq(-5), now);
      osc.frequency.linearRampToValueAtTime(degreeFreq(-2), now + 2.5);
      osc.start(now);
      this.#swells.set(id, { osc, release });
    });
  }

  /** うなりを止める。power があれば深い一滴を落とす */
  lift(id, u = 0.5, power = 0) {
    this.#safe(() => {
      const swell = this.#swells.get(id);
      if (!swell) return;
      this.#swells.delete(id);
      const now = this.ctx.currentTime;
      swell.release.gain.setTargetAtTime(0, now, 0.05);
      swell.osc.stop(now + 0.45);
      if (power && !this.muted) this.#drop(degreeFreq(-5), u, now, 0.09 + 0.1 * power, 1 + power);
    });
  }

  flick(u, power) {
    this.#play((now) => {
      if (!this.limiter.take('flick', now, 0.5)) return;
      const source = this.#node('BufferSource', { buffer: this.noise });
      const tone = this.#node('BiquadFilter', { type: 'bandpass', Q: 1.2 });
      const { gain } = this.#voice(source, u, tone);
      tone.frequency.setValueAtTime(450, now);
      tone.frequency.exponentialRampToValueAtTime(2200, now + 0.3);
      gain.setValueAtTime(0, now);
      gain.linearRampToValueAtTime(0.16 * power, now + 0.06);
      gain.linearRampToValueAtTime(0, now + 0.38);
      source.start(now, rand(0, 1));
      source.stop(now + 0.4);
    });
  }

  /** 渦: 低いざわめきが左右に回る */
  whirl(u) {
    this.#play((now) => {
      if (!this.limiter.take('whirl', now, 4.8, 2)) return;
      const source = this.#node('BufferSource', { buffer: this.noise, loop: true });
      const { gain, pan } = this.#voice(source, u, this.#node('BiquadFilter', { type: 'lowpass', frequency: 320, Q: 5 }));
      const turn = this.#node('Oscillator', { frequency: 0.95 });
      const depth = this.#node('Gain', { gain: 0.3 });
      this.#chain(turn, depth);
      depth.connect(pan);
      turn.onended = () => [turn, depth].forEach((n) => n.disconnect());
      gain.setValueAtTime(0, now);
      gain.linearRampToValueAtTime(0.2, now + 0.8);
      gain.setValueAtTime(0.2, now + 2.6);
      gain.linearRampToValueAtTime(0, now + 4.7);
      for (const node of [source, turn]) {
        node.start(now);
        node.stop(now + 4.8);
      }
    });
  }

  /** 毎コマ呼んでよい。実際の更新は 0.1 秒ごと */
  update(sky, calm) {
    this.#sky = sky;
    this.#play((now) => {
      if (now < this.#nextUpdate) return;
      this.#nextUpdate = now + 0.1;
      const a = ambienceFor(sky, calm);
      this.droneLevel.gain.setTargetAtTime(a.drone, now, 0.5);
      this.rainLevel.gain.setTargetAtTime(a.rain, now, 0.5);
      if (Math.random() < a.drips * 0.1 && this.limiter.take('drip', now, 0.3)) {
        this.#drop(degreeFreq(Math.floor(rand(0, 7))), rand(0, 1), now, rand(0.015, 0.045), 0.25);
      }
      if (now >= this.#nextInsect && a.insects > 0.05) {
        this.#nextInsect = now + rand(2.5, 6);
        if (Math.random() < a.insects) this.#insect(now, a.insects);
      }
    });
  }

  /** 虫を思わせる、高くかすかな震え */
  #insect(now, strength) {
    if (!this.limiter.take('insect', now, 1.2)) return;
    const osc = this.#node('Oscillator', { frequency: degreeFreq(12) * rand(0.99, 1.01) });
    const { gain } = this.#voice(osc, rand(0, 1));
    gain.setValueAtTime(0, now);
    for (let t = now; t < now + 0.9; t += 0.06) {
      gain.linearRampToValueAtTime(0.012 * strength, t + 0.025);
      gain.linearRampToValueAtTime(0, t + 0.055);
    }
    osc.start(now);
    osc.stop(now + 1.2);
  }
}
