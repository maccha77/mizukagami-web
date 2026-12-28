// 指やマウスの動きを、叩く・長押し・なぞる・払う・円 に分ける。座標は px
import { wrapAngle, TAU } from './util.js';

const SLOP = 10;          // これ以内の揺れは動いていないとみなす
const HOLD_MS = 450;
const FLICK_MS = 320;
const FLICK_DIST = 60;
const FLICK_SPEED = 0.6;  // 離す直前の速さ(px/ms)
const RAPID_MS = 1200;
const RAPID_DIST = 90;
const CIRCLE_TURN = TAU * 1.5;
const TURN_STEP = 8;      // 向きの変化を測る間隔

export class Gestures {
  touches = new Map();
  #taps = [];

  constructor(handlers = {}) {
    this.handlers = handlers;
  }

  #emit(name, ...args) {
    this.handlers[name]?.(...args);
  }

  down(id, x, y, time) {
    this.touches.set(id, {
      x0: x, y0: y, x, y, t0: time, t: time, speed: 0,
      moved: false, held: false, circled: false,
      recent: [{ x, y, t: time }],
      turn: 0, dir: null, ax: x, ay: y, loop: [],
    });
    this.#emit('press', id, x, y);
  }

  move(id, x, y, time) {
    const t = this.touches.get(id);
    if (!t) return;
    if (t.held) {
      t.x = x;
      t.y = y;
      this.#emit('holdMove', id, x, y);
      return;
    }
    if (!t.moved && Math.hypot(x - t.x0, y - t.y0) <= SLOP) return;
    t.moved = true;
    const step = Math.hypot(x - t.x, y - t.y);
    if (!step) return;
    const speed = step / Math.max(4, time - t.t);
    t.speed += (speed - t.speed) * 0.45;
    this.#emit('drag', id, t.x, t.y, x, y, t.speed);
    t.x = x;
    t.y = y;
    t.t = time;
    t.recent.push({ x, y, t: time });
    while (t.recent.length > 2 && time - t.recent[0].t > 90) t.recent.shift();
    this.#turn(id, t, x, y);
  }

  #turn(id, t, x, y) {
    const dx = x - t.ax, dy = y - t.ay;
    if (Math.hypot(dx, dy) < TURN_STEP) return;
    const dir = Math.atan2(dy, dx);
    if (t.dir !== null) {
      const d = wrapAngle(dir - t.dir);
      if (Math.abs(d) < 2.4) t.turn += d; // 折り返しは数えない
    }
    t.dir = dir;
    t.ax = x;
    t.ay = y;
    t.loop.push({ x, y, turn: t.turn });
    // 直近の回転ぶんだけ残す
    while (t.loop.length > 2 && Math.abs(t.turn - t.loop[0].turn) > CIRCLE_TURN + 0.5) t.loop.shift();
    if (Math.abs(t.turn) < CIRCLE_TURN) return;
    const n = t.loop.length;
    const cx = t.loop.reduce((s, p) => s + p.x, 0) / n;
    const cy = t.loop.reduce((s, p) => s + p.y, 0) / n;
    const r = t.loop.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / n;
    if (r >= 12) {
      t.circled = true;
      this.#emit('circle', cx, cy, r, Math.sign(t.turn));
    }
    t.turn = 0;
    t.loop = [];
  }

  up(id, x, y, time) {
    const t = this.touches.get(id);
    if (!t) return;
    this.move(id, x, y, time);
    this.touches.delete(id);
    if (!t.moved) {
      if (!t.held && time - t.t0 >= HOLD_MS) this.#hold(id, t);
      if (t.held) this.#emit('holdEnd', id, t.x, t.y, time - t.t0);
      else this.#tap(id, x, y, time);
    } else if (t.held) {
      this.#emit('holdEnd', id, t.x, t.y, time - t.t0);
    } else {
      const from = t.recent[0];
      const span = Math.max(8, time - from.t);
      const vx = (x - from.x) / span, vy = (y - from.y) / span;
      const flick = !t.circled && time - t.t0 <= FLICK_MS
        && Math.hypot(x - t.x0, y - t.y0) >= FLICK_DIST && Math.hypot(vx, vy) >= FLICK_SPEED;
      if (flick) this.#emit('flick', id, x, y, vx, vy);
      else this.#emit('strokeEnd', id, x, y);
    }
    this.#emit('release', id);
  }

  #tap(id, x, y, time) {
    this.#taps = this.#taps.filter((p) => time - p.t <= RAPID_MS && Math.hypot(p.x - x, p.y - y) <= RAPID_DIST);
    this.#taps.push({ x, y, t: time });
    if (this.#taps.length >= 3) {
      this.#taps = [];
      this.#emit('rapid', id, x, y);
    } else {
      this.#emit('tap', id, x, y);
    }
  }

  #hold(id, t) {
    t.held = true;
    this.#emit('holdStart', id, t.x, t.y);
  }

  cancel(id) {
    const t = this.touches.get(id);
    if (!t) return;
    this.touches.delete(id);
    if (t.held) this.#emit('holdCancel', id);
    this.#emit('release', id);
  }

  /** 毎フレーム呼んで、長押しを見つける */
  tick(time) {
    for (const [id, t] of this.touches) {
      if (!t.moved && !t.held && time - t.t0 >= HOLD_MS) this.#hold(id, t);
    }
  }

  attach(el) {
    const send = (name, e, time = e.timeStamp) => {
      const box = el.getBoundingClientRect();
      this[name](e.pointerId, e.clientX - box.left, e.clientY - box.top, time);
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      try { el.setPointerCapture(e.pointerId); } catch { /* 合成イベントでは失敗する */ }
      send('down', e);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.touches.has(e.pointerId)) return;
      const list = e.getCoalescedEvents?.();
      for (const one of list?.length ? list : [e]) send('move', one, one.timeStamp || e.timeStamp);
    });
    el.addEventListener('pointerup', (e) => send('up', e));
    el.addEventListener('pointercancel', (e) => this.cancel(e.pointerId));
    el.addEventListener('lostpointercapture', (e) => this.cancel(e.pointerId));
    // 長押しメニュー、拡大、スクロールを止める
    for (const name of ['contextmenu', 'dblclick', 'touchstart', 'touchmove', 'gesturestart']) {
      el.addEventListener(name, (e) => e.preventDefault(), { passive: false });
    }
  }
}
