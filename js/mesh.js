// 生き物の形を三角形に組み立てる。画面に依存しない
// 1頂点は x, y, s, v, 種類+色, 濃さ, 個体差, 補助
export const FLOATS = 8;
export const KIND = { BLADE: 0, BLOT: 1, LINE: 2, LEAF: 3, BEAD: 4, PETAL: 5 };

export class Mesh {
  data = new Float32Array(FLOATS * 30000);
  count = 0;
  hue = 0; // これから描く生き物の色 0〜1未満

  clear() {
    this.count = 0;
  }

  // 毎コマ数万回呼ぶので、配列を作らずに詰める
  #vertex(p, kind, alpha, seed, extra) {
    const d = this.data, i = this.count * FLOATS;
    if (i + FLOATS > d.length) return;
    d[i] = p[0];
    d[i + 1] = p[1];
    d[i + 2] = p[2];
    d[i + 3] = p[3];
    d[i + 4] = kind + this.hue;
    d[i + 5] = alpha;
    d[i + 6] = seed;
    d[i + 7] = extra;
    this.count++;
  }

  /** 4隅 [x, y, s, v] を2枚の三角にする */
  quad(a, b, c, d, kind, alpha, seed = 0, extra = 0) {
    this.#vertex(a, kind, alpha, seed, extra);
    this.#vertex(b, kind, alpha, seed, extra);
    this.#vertex(c, kind, alpha, seed, extra);
    this.#vertex(c, kind, alpha, seed, extra);
    this.#vertex(b, kind, alpha, seed, extra);
    this.#vertex(d, kind, alpha, seed, extra);
  }

  /** 点の列に沿う帯。width(u) は半分の太さ */
  ribbon(points, width, kind, alpha, seed = 0) {
    const n = points.length;
    let prev = null;
    for (let i = 0; i < n; i++) {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const u = i / (n - 1), w = width(u);
      const nx = (-(b[1] - a[1]) / d) * w, ny = ((b[0] - a[0]) / d) * w;
      const edge = [[points[i][0] + nx, points[i][1] + ny, u, 1], [points[i][0] - nx, points[i][1] - ny, u, -1]];
      if (prev) this.quad(prev[0], prev[1], edge[0], edge[1], kind, alpha, seed);
      prev = edge;
    }
  }

  /** 向き angle の楕円の墨点。s, v は中心からの割合 */
  blot(x, y, angle, rx, ry, kind, alpha, seed = 0, solid = 0) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const at = (u, v) => [x + c * rx * u - s * ry * v, y + s * rx * u + c * ry * v, u, v];
    this.quad(at(-1, -1), at(1, -1), at(-1, 1), at(1, 1), kind, alpha, seed, solid);
  }
}
