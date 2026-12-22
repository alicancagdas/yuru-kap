// Keeps this device's land and the shared map in step. No screen code; the network call is passed in.
import { Land, merge, toShare } from './core.js';

const CELLS = 30000, RUNS = 15000; // per request, below the server's limits
export function chunks(runs) {
  const out = []; let part = [], n = 0;
  for (const r of runs) {
    if (part.length && (n + r[2] > CELLS || part.length >= RUNS)) { out.push(part); part = []; n = 0; }
    part.push(r); n += r[2];
  }
  if (part.length) out.push(part);
  return out;
}
/** The area to ask about, rounded to about 4 km so the request does not give the exact place away. */
export function coarseBox([x, y]) {
  const lo = v => Math.floor((v - 512) / 512) * 512;
  return { x0: lo(x), y0: lo(y), x1: lo(x) + 1535, y1: lo(y) + 1535 };
}

export class Shared {
  /** call(action, body) sends one request; known is what the server already had from us. */
  constructor({ id, call, known = [], forgetting = false }) {
    this.id = id; this.call = call; this.p = null; this.forgetting = forgetting; this.known = Land.load(known).cells;
  }
  /** Everything we shared is deleted on the next sync, even after a restart. */
  forget() { this.forgetting = true; this.known = new Set(); }

  /** Drops land others took, then sends new land outside the hidden zones. Without any zone nothing is sent. */
  async sync(land, zones) {
    const { id, call } = this, out = { lost: 0, taken: 0 };
    if (this.forgetting) { await call('forget', { id }); this.forgetting = false; this.known = new Set(); }
    const mine = await call('mine', { id });
    if (this.forgetting) return out;
    const cells = Land.load(mine.runs).cells;
    out.lost = merge(land, this.known, cells); this.known = cells; this.p = mine.p;
    if (!zones.length) return out;
    for (const runs of chunks(toShare(land, this.known, zones))) {
      const r = await call('claim', { id, runs });
      if (this.forgetting) return out;
      out.taken += r.taken; this.p = r.p;
      for (const k of Land.load(runs).cells) this.known.add(k);
    }
    return out;
  }
  async others(centre) { return (await this.call('near', coarseBox(centre))).players.filter(o => o.p !== this.p); }
}
