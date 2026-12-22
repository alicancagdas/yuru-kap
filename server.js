// Shared map server. One SQLite file, no accounts: a device proves who it is with the
// secret number it made for itself. Only claimed cells are stored, never positions or times of a walk.
// Run: node server.js [port] [database file]
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { S, cellArea } from './core.js';

export const LIMITS = { claim: 40000, day: 200000, total: 3e6, box: 2500, near: 20000, body: 6e5, perMinute: 120 };
export const COLORS = ['#1769ff', '#00a37a', '#8a3ffc', '#ff8a00', '#0098b3', '#c2189b', '#5c7a00', '#7a4a2b'];
const bad = m => Object.assign(new Error(m), { status: 400 });

export class World {
  constructor(file = ':memory:', now = () => Date.now()) {
    this.now = now;
    const db = this.db = new DatabaseSync(file);
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA journal_size_limit=8000000;
      CREATE TABLE IF NOT EXISTS players(p INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, area REAL NOT NULL DEFAULT 0, day INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS cells(y INTEGER, x INTEGER, p INTEGER NOT NULL, PRIMARY KEY(y,x)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS mine ON cells(p);`);
    const q = s => db.prepare(s);
    this.q = {
      find: q('SELECT * FROM players WHERE id=?'), make: q('INSERT INTO players(id) VALUES(?)'),
      get: q('SELECT p FROM cells WHERE y=? AND x=?'), put: q('INSERT INTO cells(y,x,p) VALUES(?,?,?) ON CONFLICT(y,x) DO UPDATE SET p=excluded.p'),
      area: q('UPDATE players SET area=max(0,area+?) WHERE p=?'), use: q('UPDATE players SET day=?,used=? WHERE p=?'),
      count: q('SELECT count(*) n FROM cells'), mine: q('SELECT y,x FROM cells WHERE p=? ORDER BY y,x'),
      near: q('SELECT y,x,p FROM cells WHERE y BETWEEN ? AND ? AND x BETWEEN ? AND ? ORDER BY y,x LIMIT 300000'),
      who: q('SELECT id FROM players WHERE p=?'), top: q('SELECT p,id,area FROM players WHERE area>0 ORDER BY area DESC LIMIT 10'),
      dropCells: q('DELETE FROM cells WHERE p=?'), dropPlayer: q('DELETE FROM players WHERE p=?'),
    };
    this.size = this.q.count.get().n;
  }
  static hash(id) {
    if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id)) throw bad('id');
    return createHash('sha256').update(id).digest('hex');
  }
  face(p, hash) { return { p, tag: hash.slice(0, 4).toUpperCase(), color: COLORS[p % COLORS.length] }; }

  /** Gives the cells in runs [[y, x, length]] to this device, taking them from others. */
  claim({ id, runs }) {
    const h = World.hash(id); let n = 0;
    if (!Array.isArray(runs)) throw bad('runs');
    for (const r of runs) {
      if (!Array.isArray(r) || r.length !== 3 || !r.every(Number.isInteger) || r[0] < 0 || r[0] >= S || r[1] < 0 || r[2] < 1 || r[1] + r[2] > S) throw bad('runs');
      if ((n += r[2]) > LIMITS.claim) throw bad('too big');
    }
    if (!n) return { taken: 0 };
    if (this.size + n > LIMITS.total) throw Object.assign(new Error('full'), { status: 507 });
    const { db, q } = this, today = Math.floor(this.now() / 864e5);
    db.exec('BEGIN');
    try {
      if (!q.find.get(h)) q.make.run(h);
      const me = q.find.get(h), used = (me.day === today ? me.used : 0) + n;
      if (used > LIMITS.day) throw Object.assign(new Error('day'), { status: 429 });
      const lost = new Map(); let gain = 0, taken = 0, fresh = 0;
      for (const [y, x, len] of runs) {
        const a = cellArea(y);
        for (let i = x; i < x + len; i++) {
          const o = q.get.get(y, i);
          if (o?.p === me.p) continue;
          if (o) { lost.set(o.p, (lost.get(o.p) || 0) + a); taken += a; } else fresh++;
          gain += a; q.put.run(y, i, me.p);
        }
      }
      for (const [p, a] of lost) q.area.run(-a, p);
      q.area.run(gain, me.p); q.use.run(today, used, me.p);
      db.exec('COMMIT'); this.size += fresh;
      return { taken: Math.round(taken), p: me.p };
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  mine({ id }) {
    const me = this.q.find.get(World.hash(id));
    return me ? { ...this.face(me.p, me.id), runs: runsOf(this.q.mine.all(me.p)) } : { p: null, runs: [] };
  }
  /** Everyone's land inside a box of cells, grouped by player. */
  near({ x0, y0, x1, y1 }) {
    if (![x0, y0, x1, y1].every(Number.isInteger) || x1 < x0 || y1 < y0 || x1 - x0 > LIMITS.box || y1 - y0 > LIMITS.box) throw bad('box');
    const by = new Map();
    for (const c of this.q.near.all(y0, y1, x0, x1)) { const l = by.get(c.p); l ? l.push(c) : by.set(c.p, [c]); }
    let n = 0; const players = [];
    for (const [p, l] of by) { const runs = runsOf(l); if ((n += runs.length) > LIMITS.near) break; players.push({ ...this.face(p, this.q.who.get(p).id), runs }); }
    return { players };
  }
  top() { return { players: this.q.top.all().map(r => ({ ...this.face(r.p, r.id), area: Math.round(r.area) })) }; }
  /** Deletes everything this device ever shared. */
  forget({ id }) {
    const me = this.q.find.get(World.hash(id));
    if (me) { this.size -= Number(this.q.dropCells.run(me.p).changes); this.q.dropPlayer.run(me.p); }
    return { ok: true };
  }
}
function runsOf(cells) {
  const out = [];
  for (const { y, x } of cells) { const l = out[out.length - 1]; if (l && l[0] === y && l[1] + l[2] === x) l[2]++; else out.push([y, x, 1]); }
  return out;
}

const ORIGINS = /^(https:\/\/alicancagdas\.github\.io|http:\/\/(localhost|127\.0\.0\.1):8791)$/;
export function serve(world) {
  const hits = new Map(); setInterval(() => hits.clear(), 60000).unref();
  return createServer((req, res) => {
    const origin = req.headers.origin || '', head = { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', vary: 'origin' };
    if (ORIGINS.test(origin)) Object.assign(head, { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' });
    const send = (code, body) => { if (!res.headersSent) { res.writeHead(code, head); res.end(JSON.stringify(body)); } };
    if (req.method === 'OPTIONS') return send(200, {});
    const act = /^\/(claim|mine|near|top|forget)$/.exec(req.url || '')?.[1];
    if (!act || req.method !== 'POST') return send(404, { error: 'not found' });
    const ip = req.headers['cf-connecting-ip'] || req.socket.remoteAddress, n = (hits.get(ip) || 0) + 1; hits.set(ip, n);
    if (n > LIMITS.perMinute) return send(429, { error: 'slow down' });
    const parts = []; let size = 0;
    req.on('data', d => { if ((size += d.length) > LIMITS.body) { send(413, { error: 'too big' }); req.destroy(); } else parts.push(d); });
    req.on('end', () => {
      if (res.headersSent) return;
      try {
        let body; try { body = JSON.parse(Buffer.concat(parts).toString() || '{}'); } catch { throw bad('json'); }
        if (!body || typeof body !== 'object') throw bad('json');
        send(200, world[act](body));
      } catch (e) { if (!e.status) console.error(act, e); send(e.status || 500, { error: e.status ? e.message : 'server' }); }
    });
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = +process.argv[2] || 8792, file = process.argv[3] || 'ortak-harita.db';
  serve(new World(file)).listen(port, '127.0.0.1', () => console.log(`shared map on 127.0.0.1:${port}, data in ${file}`));
}
