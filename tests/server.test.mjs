import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, LIMITS, serve } from '../server.js';
import { newId, cellArea, toCell, Land, S, merge, toShare, inZone, hideZone, metres } from '../core.js';
import { Shared, chunks, coarseBox } from '../shared.js';

const [X, Y] = toCell(29, 41).map(Math.floor), BOX = { x0: X - 50, y0: Y - 50, x1: X + 50, y1: Y + 50 };
const square = (x, y, n) => Array.from({ length: n }, (_, j) => [y + j, x, n]);
const cells = r => r.reduce((s, q) => s + q[2], 0);

test('two devices share one map and take land from each other', () => {
  const w = new World(), a = newId(), b = newId();
  w.claim({ id: a, runs: square(X, Y, 10) });
  const r = w.claim({ id: b, runs: square(X + 5, Y, 10) });
  assert.ok(Math.abs(r.taken - 50 * cellArea(Y)) < 5);
  assert.equal(cells(w.mine({ id: a }).runs), 50);
  assert.equal(cells(w.mine({ id: b }).runs), 100);
  const near = w.near(BOX).players; assert.equal(near.length, 2);
  assert.notEqual(near[0].color, near[1].color);
  const top = w.top().players; assert.equal(top[0].p, w.mine({ id: b }).p);
  assert.ok(Math.abs(top[1].area - 50 * cellArea(Y)) < 5);
});
test('claiming again changes nothing', () => {
  const w = new World(), a = newId();
  w.claim({ id: a, runs: square(X, Y, 10) }); w.claim({ id: a, runs: square(X, Y, 10) });
  assert.equal(w.size, 100); assert.ok(Math.abs(w.top().players[0].area - 100 * cellArea(Y)) < 20);
});
test('the secret number never leaves the server', () => {
  const w = new World(), a = newId(); w.claim({ id: a, runs: square(X, Y, 3) });
  assert.ok(!JSON.stringify([w.near(BOX), w.top(), w.mine({ id: a })]).includes(a));
  assert.ok(!JSON.stringify(w.db.prepare('SELECT * FROM players').all()).includes(a));
});
test('forget removes the player and the land', () => {
  const w = new World(), a = newId(); w.claim({ id: a, runs: square(X, Y, 5) }); w.forget({ id: a });
  assert.equal(w.size, 0); assert.deepEqual(w.near(BOX).players, []); assert.deepEqual(w.top().players, []);
});
test('bad and oversized requests are refused and change nothing', () => {
  const w = new World(), id = newId();
  for (const x of [{ id: 'x', runs: [] }, { id: "' OR 1=1", runs: [] }, { id, runs: 5 }, { id, runs: [[Y, X]] }, { id, runs: [[Y, X, -1]] }, { id, runs: [[Y, X, 1.5]] }, { id, runs: [[Y, S - 1, 5]] }, { id, runs: [[Y, X, LIMITS.claim + 1]] }])
    assert.throws(() => w.claim(x), e => e.status === 400);
  assert.throws(() => w.near({ x0: 0, y0: 0, x1: S, y1: S }), e => e.status === 400);
  assert.equal(w.size, 0);
});
test('a daily limit stops a script from painting the city', () => {
  let day = 1; const w = new World(':memory:', () => day * 864e5), id = newId(), row = k => ({ id, runs: [[Y + k, X, LIMITS.claim]] });
  const n = LIMITS.day / LIMITS.claim;
  for (let k = 0; k < n; k++) w.claim(row(k));
  assert.throws(() => w.claim(row(n)), e => e.status === 429);
  day = 2; w.claim(row(n));
});
test('land taken by others disappears here, unsent land stays', () => {
  const land = Land.load(square(X, Y, 4)), known = Land.load(square(X, Y, 3)).cells;
  const mine = Land.load([[Y, X, 3], [Y + 1, X, 3]]).cells; // the third row was taken
  const lost = merge(land, known, mine);
  assert.ok(Math.abs(lost - 3 * cellArea(Y)) < 1); assert.equal(land.cells.size, 13);
  assert.equal(cells(toShare(land, mine, [])), 7);
});
test('land around home is never sent', () => {
  const zone = [29, 41, 60], land = Land.load(square(X - 20, Y - 20, 40)), sent = toShare(land, new Set(), [zone]);
  assert.ok(cells(sent) > 0 && cells(sent) < 1600);
  for (const [y, x, n] of sent) for (let i = 0; i < n; i++) assert.ok(!inZone((x + i) * S + y, zone));
});
test('the web server answers only the game site and only known actions', async () => {
  const s = serve(new World()); await new Promise(r => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`, post = (p, body, origin) => fetch(url + p, { method: 'POST', body, headers: { 'content-type': 'application/json', ...(origin && { origin }) } });
  try {
    const ok = await post('/top', '{}', 'https://alicancagdas.github.io');
    assert.equal(ok.status, 200); assert.equal(ok.headers.get('access-control-allow-origin'), 'https://alicancagdas.github.io');
    assert.equal((await post('/top', '{}', 'https://evil.example')).headers.get('access-control-allow-origin'), null);
    assert.equal((await post('/constructor', '{}')).status, 404); assert.equal((await post('/../server.js', '')).status, 404);
    assert.equal((await post('/claim', 'bozuk')).status, 400); assert.equal((await post('/claim', 'null')).status, 400);
    assert.equal((await fetch(url + '/top')).status, 404);
  } finally { s.close(); s.closeAllConnections(); }
});

test('the place a player hides is inside the zone but not at a fixed spot', () => {
  for (let i = 0; i < 200; i++) { const z = hideZone([29, 41]); assert.ok(metres([29, 41], z) <= 91); assert.equal(z[2], 150); }
  assert.notDeepEqual(hideZone([29, 41]), hideZone([29, 41]));
});
const FAR = [[30, 40, 150]], device = (w, o = {}) => { const id = newId(); return { id, land: new Land(), net: new Shared({ id, call: async (a, b) => structuredClone(w[a](b)), ...o }) }; };
const own = (d, runs) => { for (const k of Land.load(runs).cells) d.land.add(k); };
test('whole flow: B walks over A, A loses that land, both see each other', async () => {
  const w = new World(), a = device(w), b = device(w);
  own(a, square(X, Y, 10)); await a.net.sync(a.land, FAR);
  own(b, square(X + 5, Y, 10)); const r = await b.net.sync(b.land, FAR); assert.ok(r.taken > 0);
  const l = await a.net.sync(a.land, FAR); assert.ok(l.lost > 0); assert.equal(a.land.cells.size, 50);
  assert.equal((await a.net.sync(a.land, FAR)).lost, 0);
  const seen = await a.net.others([X, Y]); assert.equal(seen.length, 1); assert.equal(cells(seen[0].runs), 100);
});
test('nothing is sent before there is a hidden zone', async () => {
  const w = new World(), a = device(w); own(a, square(X, Y, 5)); await a.net.sync(a.land, []); assert.equal(w.size, 0);
});
test('hiding a second place keeps the first one hidden', async () => {
  const w = new World(), a = device(w), home = [29, 41, 60], work = [29.003, 41, 60]; own(a, [[Y, X - 30, 100]]);
  await a.net.sync(a.land, [home]); a.net.forget(); await a.net.sync(a.land, [home, work]);
  for (const k of a.net.known) assert.ok(!inZone(k, home) && !inZone(k, work)); assert.ok(w.size > 0 && w.size < 100);
});
test('land that could not be sent is kept and sent later', async () => {
  const w = new World(), id = newId(); let down = true; const land = Land.load(square(X, Y, 5));
  const net = new Shared({ id, call: async (a, b) => { if (down) throw new Error('offline'); return w[a](b); } });
  await assert.rejects(net.sync(land, FAR)); assert.equal(land.cells.size, 25);
  down = false; await net.sync(land, FAR); assert.equal(w.size, 25);
});
test('delete reaches the server, also when it was pressed while offline or during a sync', async () => {
  const w = new World(), a = device(w); own(a, square(X, Y, 5)); await a.net.sync(a.land, FAR);
  a.net.forget(); a.land = new Land(); own(a, square(X + 20, Y, 2)); await a.net.sync(a.land, FAR);
  assert.equal(w.size, 4); assert.equal(a.land.cells.size, 4);
  own(a, square(X + 40, Y, 3)); const p = a.net.sync(a.land, FAR); a.net.forget(); await p; a.land = new Land();
  await a.net.sync(a.land, FAR); assert.equal(w.size, 0);
});
test('big land is sent in pieces the server accepts', () => {
  const runs = square(X, Y, 300), parts = chunks(runs);
  assert.ok(parts.length > 1); assert.equal(cells(parts.flat()), 90000); assert.ok(parts.every(q => cells(q) <= LIMITS.claim));
});
test('the question about nearby land hides the exact place but covers it', () => {
  const b = coarseBox([X, Y]); assert.equal(b.x0 % 512, 0); assert.ok(b.x0 <= X - 400 && b.x1 >= X + 400 && b.y0 <= Y - 400 && b.y1 >= Y + 400);
  assert.ok(b.x1 - b.x0 <= LIMITS.box);
});
