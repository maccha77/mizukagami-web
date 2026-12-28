// WebGL2 の最小限の道具

export function createContext(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return null;
  return gl;
}

const VERTEX = `#version 300 es
out vec2 vUv;
void main(){
  vUv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
}`;

export function program(gl, fragment, vertex = VERTEX) {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));

  const uniforms = {};
  const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const { name, type, size } = gl.getActiveUniform(prog, i);
    uniforms[name.replace('[0]', '')] = { loc: gl.getUniformLocation(prog, name), type, size };
  }

  /** 値の型に合わせて uniform を設定する。テクスチャは target の形で渡す */
  return function use(values) {
    gl.useProgram(prog);
    let unit = 0;
    for (const [name, value] of Object.entries(values)) {
      const u = uniforms[name];
      if (!u) continue;
      if (u.type === gl.SAMPLER_2D) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, value.tex);
        gl.uniform1i(u.loc, unit++);
      } else if (u.type === gl.FLOAT) gl.uniform1f(u.loc, value);
      else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.loc, value);
      else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(u.loc, value);
    }
  };
}

export function target(gl, width, height, format = gl.RGBA16F, type = gl.HALF_FLOAT) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, gl.RGBA, type, null);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
    gl.texParameteri(gl.TEXTURE_2D, k, v);
  }
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  return { tex, fbo, width, height, dispose() { gl.deleteTexture(tex); gl.deleteFramebuffer(fbo); } };
}

/** 読みと書きを入れ替えて使う一組 */
export function pair(gl, width, height) {
  return {
    read: target(gl, width, height),
    write: target(gl, width, height),
    swap() { [this.read, this.write] = [this.write, this.read]; },
    dispose() { this.read.dispose(); this.write.dispose(); },
  };
}

export function draw(gl, out) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fbo : null);
  gl.viewport(0, 0, out ? out.width : gl.drawingBufferWidth, out ? out.height : gl.drawingBufferHeight);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/** 紙の繊維やむらに使う、繰り返せるノイズ画像。r:大きなむら g:細かい粒 b,a:繊維 */
export function noiseTexture(gl, size = 512) {
  const lattice = (nx, ny, seed) => {
    let s = seed;
    const v = Float32Array.from({ length: nx * ny }, () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    });
    return (u, w) => {
      const x = u * nx, y = w * ny, i = Math.floor(x), j = Math.floor(y);
      let a = x - i, b = y - j;
      a = a * a * (3 - 2 * a);
      b = b * b * (3 - 2 * b);
      const at = (p, q) => v[(q % ny) * nx + (p % nx)];
      return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
    };
  };
  const octaves = [8, 16, 32, 64].map((n, i) => lattice(n, n, 11 + i));
  const grain = lattice(256, 256, 3);
  const fibreX = lattice(32, 192, 5);
  const fibreY = lattice(192, 32, 7);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, i = (y * size + x) * 4;
      const f = octaves.reduce((s, n, k) => s + n(u, v) * 0.5 ** (k + 1), 0) / 0.9375;
      data.set([f * 255, grain(u, v) * 255, fibreX(u, v) * 255, fibreY(u, v) * 255], i);
    }
  }
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  return { tex };
}
