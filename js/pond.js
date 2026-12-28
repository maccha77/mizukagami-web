// 海老・蓮・水草の集まり。種類ごとの上限と、まとめての更新
export const CAPS = { shrimp: 3, lotus: 3, weed: 3 };

export class Pond {
  things = { shrimp: [], lotus: [], weed: [] }; // 生まれた順

  add(kind, thing) {
    this.things[kind].push(thing);
    const live = this.things[kind].filter((t) => !t.returning);
    for (const old of live.slice(0, Math.max(0, live.length - CAPS[kind]))) old.release();
    return thing;
  }

  get all() {
    return [...this.things.weed, ...this.things.shrimp, ...this.things.lotus];
  }

  /** 上にあるものから調べる */
  touching(x, y) {
    for (const kind of ['lotus', 'shrimp', 'weed']) {
      const hit = this.things[kind].findLast((t) => t.touches(x, y));
      if (hit) return hit;
    }
    return null;
  }

  scare(x, y, radius) {
    for (const t of this.all) t.scare(x, y, radius);
  }

  push(vx, vy) {
    for (const t of this.all) t.push(vx, vy);
  }

  brush(x, y, dt) {
    for (const t of this.all) t.brush(x, y, dt);
  }

  get shelter() {
    return this.things.weed.filter((t) => t.grown && !t.returning).map((t) => t.shelter);
  }

  /** 返り値は墨に戻りきって消えたもの */
  update(dt, world) {
    for (const [kind, list] of Object.entries(this.things)) {
      for (const t of list) t.update(dt, kind === 'lotus' ? { ...world, others: list } : world);
    }
    const gone = this.all.filter((t) => t.dead);
    if (gone.length) {
      for (const kind of Object.keys(this.things)) this.things[kind] = this.things[kind].filter((t) => !t.dead);
    }
    return gone;
  }

  rescale(kx, ky) {
    for (const t of this.all) t.rescale(kx, ky);
  }
}
