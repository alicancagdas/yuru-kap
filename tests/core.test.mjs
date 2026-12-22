import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Land, Tracker, toCell, toLngLat, metres, pack, unpack, level, cellArea, newId } from '../core.js';

const HOME = [29, 41];
const at = (e, n) => [HOME[0] + e / (111195 * Math.cos(41 * Math.PI / 180)), HOME[1] + n / 111195];
/** Walks through the corners (metres east, north) at 1.4 m/s with a fix every 5 s. */
function walk(tr, corners, { speed = 1.4, acc = 8, t = 0, noise = () => 0 } = {}) {
  const res = [];
  for (let i = 0; i < corners.length - 1; i++) {
    const [a, b] = [corners[i], corners[i + 1]], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / (speed * 5)));
    for (let k = i ? 1 : 0; k <= n; k++) {
      const [lng, lat] = at(a[0] + (b[0] - a[0]) * k / n + noise(), a[1] + (b[1] - a[1]) * k / n + noise());
      res.push(tr.fix({ lng, lat, acc, t: t += 5 }));
    }
  }
  return res;
}
const SQUARE = [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]];

test('cell conversion goes there and back', () => {
  const [lng, lat] = toLngLat(...toCell(...HOME));
  assert.ok(metres(HOME, [lng, lat]) < .01);
  assert.ok(Math.abs(Math.sqrt(cellArea(toCell(...HOME)[1])) - 7.21) < .05);
});
test('a straight walk earns only the strip', () => {
  const tr = new Tracker(), r = walk(tr, [[0, 0], [200, 0]]);
  assert.ok(r.every(x => x.filled === 0));
  assert.ok(tr.land.area > 3500 && tr.land.area < 5500, String(tr.land.area));
});
test('closing a square claims the inside', () => {
  const tr = new Tracker(), r = walk(tr, SQUARE);
  assert.ok(r.some(x => x.filled > 5000));
  assert.ok(tr.land.area > 12000 && tr.land.area < 16500, String(tr.land.area));
  assert.equal(tr.land.rings().length, 1);
});
test('a loop that ends 18 m short is still closed', () => {
  const tr = new Tracker(); walk(tr, [[0, 0], [100, 0], [100, 100], [0, 100], [0, 18]]);
  assert.ok(tr.land.area > 12000, String(tr.land.area));
});
test('an open U is not filled', () => {
  const tr = new Tracker(), r = walk(tr, [[0, 0], [100, 0], [100, 100], [0, 100]]);
  assert.ok(r.every(x => x.filled === 0));
});
test('a loop works with GPS noise', () => {
  let s = 7; const noise = () => ((s = s * 16807 % 2147483647) / 2147483647 - .5) * 10;
  const tr = new Tracker(); walk(tr, SQUARE, { noise });
  assert.ok(tr.land.area > 11000 && tr.land.area < 19000, String(tr.land.area));
});
test('new walk joins land from an earlier day', () => {
  const old = new Tracker(); walk(old, [[0, 0], [150, 0]]);
  const tr = new Tracker(Land.load(old.land.save()));
  const r = walk(tr, [[0, 0], [0, 100], [150, 100], [150, 0]]);
  assert.ok(r.some(x => x.filled > 5000));
});
test('driving, weak signal and standing still earn nothing', () => {
  const car = new Tracker(), r = walk(car, [[0, 0], [600, 0]], { speed: 14 });
  assert.ok(r.slice(1).every(x => x.status === 'fast' && x.gained === 0));
  assert.equal(new Tracker().fix({ lng: 29, lat: 41, acc: 80, t: 0 }).status, 'weak');
  assert.equal(new Tracker().fix({ lng: 29, lat: 41, acc: NaN, t: 0 }).status, 'weak');
  const still = new Tracker(); still.fix({ lng: 29, lat: 41, acc: 5, t: 0 });
  assert.equal(still.fix({ lng: 29.00001, lat: 41, acc: 5, t: 9 }).status, 'still');
});
test('a long gap does not draw a line across the map', () => {
  const tr = new Tracker(); walk(tr, [[0, 0], [50, 0]]); const before = tr.land.area;
  const [lng, lat] = at(900, 0);
  assert.equal(tr.fix({ lng, lat, acc: 8, t: 5000 }).status, 'start');
  assert.ok(tr.land.area - before < 600);
});
test('save survives a round trip and damage is noticed', () => {
  const tr = new Tracker(); walk(tr, SQUARE);
  const text = pack({ runs: tr.land.save() }), back = Land.load(unpack(text).runs);
  assert.equal(back.cells.size, tr.land.cells.size);
  assert.ok(Math.abs(back.area - tr.land.area) < 1);
  assert.equal(unpack(text.replace('1', '2')), null);
  assert.equal(unpack('bozuk'), null); assert.equal(unpack(null), null);
});
test('rings are closed, and corner-touching cells stay separate', () => {
  const l = new Land(), [x, y] = toCell(...HOME).map(Math.floor), S = 2 ** 22;
  l.add(x * S + y); l.add((x + 1) * S + y + 1);
  const r = l.rings(); assert.equal(r.length, 2);
  for (const q of r) assert.deepEqual(q[0], q.at(-1));
});
test('levels grow', () => {
  assert.equal(level(0).n, 1); assert.equal(level(1000).n, 2); assert.equal(level(4000).n, 3);
  assert.ok(level(2500).part > .49 && level(2500).part < .51);
});
test('budget: 60 000 owned cells outline and fill quickly', () => {
  const l = new Land(), [x, y] = toCell(...HOME).map(Math.floor), S = 2 ** 22;
  for (let j = 0; j < 245; j++) for (let i = 0; i < 245; i++) l.add((x + i) * S + y + j);
  const t = performance.now(); l.rings(); l.fill(x * S + y);
  assert.ok(performance.now() - t < 1000);
});
test('every device gets its own number', () => {
  const ids = new Set(Array.from({ length: 500 }, newId));
  assert.equal(ids.size, 500); for (const i of ids) assert.match(i, /^[0-9a-f]{16}$/);
});
