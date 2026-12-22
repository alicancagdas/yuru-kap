// Rules of the walking game, with no map, screen or GPS code in them.
// The world is a grid of web-mercator cells (about 7 m wide in Turkey). Walking
// paints a strip of cells; when the strip closes a loop, the inside is yours too.

export const S = 2 ** 22;
const EARTH = 40075016.686;
export const RULES = {
  maxAccuracy: 35,   // metres; a worse fix is ignored
  minStep: 4,        // metres; smaller moves are GPS noise
  maxSpeed: 7,       // m/s (25 km/h); faster counts as a vehicle
  gapTime: 60, gapDist: 200, // after such a gap the strip is not joined up
  closeDist: 22, closeAfter: 90, // join to an earlier point this near, after this much walking
  maxBox: 4e6,       // cells; a loop bigger than this is not filled
};

export const toCell = (lng, lat) => {
  const r = lat * Math.PI / 180;
  return [(lng + 180) / 360 * S, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * S];
};
export const toLngLat = (x, y) => [x / S * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y / S))) * 180 / Math.PI];
/** Real ground area of one cell in row y, in square metres. */
export const cellArea = y => (EARTH / S / Math.cosh(Math.PI * (1 - 2 * (y + .5) / S))) ** 2;
export function metres(a, b) {
  const k = Math.PI / 180, dy = (b[1] - a[1]) * k, dx = (b[0] - a[0]) * k * Math.cos((a[1] + b[1]) / 2 * k);
  return Math.hypot(dx, dy) * 6371008;
}

const key = (x, y) => x * S + y, kx = k => Math.floor(k / S), ky = k => k % S;
const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** The set of cells a player owns. */
export class Land {
  constructor() { this.cells = new Set(); this.area = 0; this.recent = []; }
  add(k) { if (this.cells.has(k)) return false; this.cells.add(k); this.area += cellArea(ky(k)); return true; }

  remove(k) { if (this.cells.delete(k)) this.area = Math.max(0, this.area - cellArea(ky(k))); }

  /** Paints a 3-cell wide strip and fills any loop it closes. Returns {gained, filled} in m². */
  walk(a, b) {
    const before = this.area;
    let [x, y] = a.map(Math.floor); const [x1, y1] = b.map(Math.floor);
    const dx = Math.abs(x1 - x), dy = -Math.abs(y1 - y), sx = x < x1 ? 1 : -1, sy = y < y1 ? 1 : -1;
    let e = dx + dy, touched = false;
    for (;;) {
      const fresh = [];
      for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) if (this.add(key(x + i, y + j))) fresh.push(key(x + i, y + j));
      this.recent.push(...fresh);
      if (this.recent.length > 90) this.recent.splice(0, this.recent.length - 90);
      if (!touched && fresh.length) {
        const own = new Set(this.recent);
        touched = fresh.some(k => N8.some(([i, j]) => { const q = key(kx(k) + i, ky(k) + j); return this.cells.has(q) && !own.has(q); }));
      }
      if (x === x1 && y === y1) break;
      const e2 = 2 * e;
      if (e2 >= dy) { e += dy; x += sx; }
      if (e2 <= dx) { e += dx; y += sy; }
    }
    const strip = this.area - before;
    const filled = touched ? this.fill(key(x1, y1)) : 0;
    return { gained: strip + filled, filled };
  }

  /** Claims everything enclosed by the piece of land that holds cell k. Returns m². */
  fill(k) {
    const part = new Set([k]), st = [k];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    while (st.length) {
      const q = st.pop(), x = kx(q), y = ky(q);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const [i, j] of N8) { const n = key(x + i, y + j); if (this.cells.has(n) && !part.has(n)) { part.add(n); st.push(n); } }
    }
    const w = x1 - x0 + 3, h = y1 - y0 + 3; // one empty cell all round
    if (w * h > RULES.maxBox) return 0;
    const g = new Uint8Array(w * h);
    for (const q of part) g[(ky(q) - y0 + 1) * w + kx(q) - x0 + 1] = 1;
    g[0] = 2; const f = [0];
    while (f.length) {
      const i = f.pop(), x = i % w;
      if (x > 0 && !g[i - 1]) { g[i - 1] = 2; f.push(i - 1); }
      if (x < w - 1 && !g[i + 1]) { g[i + 1] = 2; f.push(i + 1); }
      if (i >= w && !g[i - w]) { g[i - w] = 2; f.push(i - w); }
      if (i < w * (h - 1) && !g[i + w]) { g[i + w] = 2; f.push(i + w); }
    }
    const before = this.area;
    for (let i = 0; i < g.length; i++) if (!g[i]) this.add(key(i % w + x0 - 1, Math.floor(i / w) + y0 - 1));
    return this.area - before;
  }

  /** Outlines as smooth closed rings of [lng, lat]. Filled land has no holes. */
  rings() {
    const next = new Map(), has = (x, y) => this.cells.has(key(x, y));
    const edge = (ax, ay, dx, dy) => { const k = key(ax, ay), l = next.get(k); l ? l.push([dx, dy]) : next.set(k, [[dx, dy]]); };
    for (const k of this.cells) {
      const x = kx(k), y = ky(k);
      if (!has(x, y - 1)) edge(x, y, 1, 0);
      if (!has(x + 1, y)) edge(x + 1, y, 0, 1);
      if (!has(x, y + 1)) edge(x + 1, y + 1, -1, 0);
      if (!has(x - 1, y)) edge(x, y + 1, 0, -1);
    }
    const out = [];
    for (const [start, list] of next) while (list.length) {
      let x = kx(start), y = ky(start), d = list.pop(); const pts = [];
      for (;;) {
        pts.push([x + d[0] / 2, y + d[1] / 2]); x += d[0]; y += d[1];
        if (key(x, y) === start) break;
        const l = next.get(key(x, y));
        // where two cells meet at a corner, turn right so each keeps its own outline
        const i = Math.max(0, l.findIndex(n => n[0] === -d[1] && n[1] === d[0]));
        d = l.splice(i, 1)[0];
      }
      out.push(smooth(pts));
    }
    return out;
  }

  save() { return toRuns(this.cells); }
  static load(runs) {
    const l = new Land();
    for (const [y, x, n] of runs) for (let i = 0; i < n; i++) l.add(key(x + i, y));
    return l;
  }
}

/** Cells as rows of [y, x, length]. */
export function toRuns(cells) {
  const runs = [];
  for (const k of [...cells].sort((a, b) => ky(a) - ky(b) || a - b)) {
    const l = runs[runs.length - 1], x = kx(k), y = ky(k);
    if (l && l[0] === y && l[1] + l[2] === x) l[2]++; else runs.push([y, x, 1]);
  }
  return runs;
}

/** A hidden circle [lng, lat, metres]. The place is somewhere inside, never at the centre by rule, so the hole does not point at it. */
export function hideZone(p, rnd = Math.random) {
  const a = rnd() * 2 * Math.PI, d = 90 * Math.sqrt(rnd()) / 111195;
  return [p[0] + Math.cos(a) * d / Math.cos(p[1] * Math.PI / 180), p[1] + Math.sin(a) * d, 150];
}
export const inZone = (k, zone) => metres(toLngLat(kx(k) + .5, ky(k) + .5), zone) < zone[2];
/** Removes cells the server knew as ours (known) but no longer lists (mine). Returns the lost m². */
export function merge(land, known, mine) {
  const before = land.area;
  for (const k of known) if (!mine.has(k)) land.remove(k);
  return before - land.area;
}
/** Land the server does not have yet, without the hidden zones. */
export const toShare = (land, known, zones) => toRuns([...land.cells].filter(k => !known.has(k) && !zones.some(z => inZone(k, z))));

function smooth(p) {
  p = p.filter((b, i) => { const a = p.at(i - 1), c = p[(i + 1) % p.length]; return (b[0] - a[0]) * (c[1] - b[1]) !== (b[1] - a[1]) * (c[0] - b[0]); });
  const o = [];
  p.forEach((a, i) => { const b = p[(i + 1) % p.length]; o.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]); });
  o.push(o[0]);
  return o.map(q => toLngLat(...q));
}

/** Turns GPS fixes into walked land. A fix is {lng, lat, acc (m), t (s)}. */
export class Tracker {
  constructor(land = new Land()) { this.land = land; this.path = []; this.last = null; this.dist = 0; }
  /** Status: weak | start | still | fast | walk */
  fix(f) {
    const none = { gained: 0, filled: 0 }, p = [f.lng, f.lat], R = RULES;
    if (!(f.acc <= R.maxAccuracy)) return { status: 'weak', ...none };
    if (!this.last) { this.last = { p, t: f.t }; return { status: 'start', ...this.mark(p, p) }; }
    const d = metres(this.last.p, p), dt = Math.max(.5, f.t - this.last.t);
    if (d < Math.max(R.minStep, f.acc * .3)) return { status: 'still', ...none };
    const from = this.last.p; this.last = { p, t: f.t };
    if (d / dt > R.maxSpeed) return { status: 'fast', ...none };
    if (dt > R.gapTime && d > R.gapDist) return { status: 'start', ...this.mark(p, p) };
    this.dist += d;
    return { status: 'walk', ...this.mark(from, p) };
  }
  mark(a, b) {
    const r = this.land.walk(toCell(...a), toCell(...b));
    let near = null, best = RULES.closeDist;
    for (const q of this.path) { if (this.dist - q.d < RULES.closeAfter) break; const m = metres(q.p, b); if (m < best) { best = m; near = q; } }
    this.path.push({ p: b, d: this.dist });
    if (near) { const c = this.land.walk(toCell(...b), toCell(...near.p)); r.gained += c.gained; r.filled += c.filled; }
    return r;
  }
}

const sum = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
export const pack = d => { const s = JSON.stringify(d); return JSON.stringify({ v: 1, h: sum(s), s }); };
/** Returns the saved data, or null when it is missing, damaged or from an unknown version. */
export function unpack(text) {
  try { const o = JSON.parse(text); return o && o.v === 1 && sum(o.s) === o.h ? JSON.parse(o.s) : null; }
  catch { return null; }
}
/** Level from area: each one needs more land than the last. */
export const level = area => { const n = Math.floor(Math.sqrt(area / 1000)) + 1; return { n, part: (area - 1000 * (n - 1) ** 2) / (1000 * (2 * n - 1)), next: 1000 * n * n }; };
/** A random player number for this browser; it says nothing about the person or the device. */
export const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
