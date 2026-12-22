import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEXT } from '../text.js';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const holes = s => (s.match(/%s/g) || []).length;

test('every language has every text, with the same placeholders', () => {
  for (const [l, o] of Object.entries(TEXT)) {
    assert.deepEqual(Object.keys(o).sort(), Object.keys(TEXT.tr).sort(), l);
    for (const k in o) { assert.ok(o[k].trim(), l + '.' + k); assert.equal(holes(o[k]), holes(TEXT.tr[k]), l + '.' + k); }
  }
});
test('every text used on screen exists', () => {
  const used = [...read('index.html').matchAll(/data-t="(\w+)"/g), ...read('app.js').matchAll(/\b(?:t|say|tell)\('(\w+)'/g), ...read('app.js').matchAll(/'(how[A-Z]\w+)'/g)].map(m => m[1]);
  assert.ok(used.length > 20);
  for (const k of used) assert.ok(TEXT.tr[k], k);
});
