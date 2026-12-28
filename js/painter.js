// 海老・蓮・水草を描く。生まれる途中は描いた墨の写しを、生まれた後は筆の形を重ねる
import * as S from './shaders.js';
import { program, target, draw } from './gl.js';
import { Mesh, FLOATS } from './mesh.js';
import { NODES } from './creature.js';
import { smoothstep } from './util.js';

const PATCH_RES = 760; // 写しの細かさ(短辺あたり)
const PATCH_MAX = 1024;

export class Painter {
  mesh = new Mesh();
  #patches = new Map(); // 生き物 -> 墨の写し

  constructor(gl, water) {
    this.gl = gl;
    this.water = water;
    this.patch = program(gl, S.PATCH);
    this.liftAll = program(gl, S.LIFT_ALL);
    this.morph = program(gl, S.MORPH, S.MORPH_VERTEX);
    this.brush = program(gl, S.BRUSH, S.BRUSH_VERTEX);
    this.vao = gl.createVertexArray();
    this.buffer = gl.createBuffer();
    this.empty = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, FLOATS * 4, i * 16);
    }
    gl.bindVertexArray(null);
  }

  /** 印をつけた線の墨を写し取り、水面から外す */
  lift(thing, segments) {
    const { gl, water } = this;
    const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    let pad = 0;
    for (const { a, b, ra, rb } of segments) {
      for (const k of [0, 1]) {
        lo[k] = Math.min(lo[k], a[k], b[k]);
        hi[k] = Math.max(hi[k], a[k], b[k]);
      }
      pad = Math.max(pad, ra * 1.5, rb * 1.5);
    }
    pad += 0.016;
    const box = [lo[0] - pad, lo[1] - pad, hi[0] - lo[0] + pad * 2, hi[1] - lo[1] + pad * 2];
    const size = [box[2], box[3]].map((v) => Math.min(PATCH_MAX, Math.ceil(v * PATCH_RES)));
    const patch = target(gl, ...size, gl.RGBA8, gl.UNSIGNED_BYTE);
    this.patch({ uInk: water.ink.read, uNoise: water.noise, uSize: water.size, uBox: box, uFog: water.fog });
    draw(gl, patch);
    this.liftAll({ uInk: water.ink.read });
    draw(gl, water.ink.write);
    water.ink.swap();
    thing.box = box;
    this.#patches.set(thing, { patch, reach: pad });
  }

  drop(thing) {
    this.#patches.get(thing)?.patch.dispose();
    this.#patches.delete(thing);
  }

  #ink(thing, { patch, reach }, scenery) {
    const { gl } = this;
    const g = thing.g;
    // 筆の形が現れるのに合わせて、写した墨は引く。蓮は輪を残して内へ満ちる
    const alpha = (1 - smoothstep(0.35, 0.86, g)) * thing.fade;
    if (alpha <= 0) return;
    const body = thing.body;
    const data = new Float32Array(NODES * 4);
    const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    body.forEach((p, i) => {
      data.set([p[0], p[1], thing.origin[i][0], thing.origin[i][1]], i * 4);
      for (const k of [0, 1]) {
        lo[k] = Math.min(lo[k], p[k]);
        hi[k] = Math.max(hi[k], p[k]);
      }
    });
    this.morph({
      ...scenery, uPatch: patch, uPts: data, uBox: thing.box, uReach: reach,
      uSqueeze: 1 + smoothstep(0, 0.85, g), uAlpha: alpha,
      uBounds: [lo[0] - reach, lo[1] - reach, hi[0] + reach, hi[1] + reach],
    });
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** front が false なら小魚より下(水草の奥の葉と海老)、true なら上(手前の葉と蓮) */
  render(pond, front, scenery) {
    const { gl, mesh } = this;
    const { weed, shrimp, lotus } = pond.things;
    const things = front ? lotus : [...weed, ...shrimp];
    mesh.clear();
    for (const w of weed) {
      mesh.hue = w.hue;
      w.draw(mesh, front);
    }
    for (const t of front ? lotus : shrimp) {
      mesh.hue = t.hue;
      t.draw(mesh);
    }
    if (!mesh.count && !things.length) return;

    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    for (const t of things) {
      const held = this.#patches.get(t);
      if (!held) continue;
      if (t.grown) this.drop(t);
      else this.#ink(t, held, scenery);
    }
    if (mesh.count) {
      this.brush(scenery);
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.data.subarray(0, mesh.count * FLOATS), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }
}
