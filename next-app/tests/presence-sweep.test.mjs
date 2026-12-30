// node --test tests/presence-sweep.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { decideSweep, vanishedTogether } from '../src/lib/presence-sweep.ts';

const MIN = 60_000;
const now = 1_000 * MIN;
const ago = m => now - m * MIN;
const run = o => decideSweep({ now, ...o });
const r = (home, source, m) => ({ home, source, at: ago(m) });

test('2026-12-26 17:20: geofence arrival before Wi-Fi is recorded, not undone', () => {
  assert.deepEqual(run({ present: false, lastSeen: ago(147), actual: true, last: r(false, 'wifi', 111) }), { external: true });
});
test('the arrival is held on the following sweeps', () => {
  assert.deepEqual(run({ present: false, lastSeen: ago(150), actual: true, last: r(true, 'geofence', 9) }), {});
});
test('a phone that only passed by goes back to away after the hold', () => {
  assert.deepEqual(run({ present: false, lastSeen: ago(150), actual: true, last: r(true, 'geofence', 10) }), { set: false });
});
test('2026-12-26 14:51: geofence departure while still on Wi-Fi is not undone', () => {
  assert.deepEqual(run({ present: true, lastSeen: ago(1), actual: false, last: r(true, 'wifi', 200) }), { external: true });
  assert.deepEqual(run({ present: true, lastSeen: ago(1), actual: false, last: r(false, 'geofence', 2) }), {});
});
test('a wrong "away" for a phone still on Wi-Fi is corrected after the hold', () => {
  assert.deepEqual(run({ present: true, lastSeen: ago(1), actual: false, last: r(false, 'geofence', 10) }), { set: true });
});
test('back on Wi-Fi after an absence is home at once, inside the hold', () => {
  assert.deepEqual(run({ present: true, lastSeen: ago(4), actual: false, last: r(false, 'geofence', 5) }), { set: true });
  assert.deepEqual(run({ present: true, lastSeen: ago(4), actual: false, last: r(true, 'wifi', 90) }), { external: true, set: true });
});
test('an app report is held like a geofence', () => {
  assert.deepEqual(run({ present: false, lastSeen: ago(60), actual: true, last: r(true, 'app', 3) }), {});
});
test('Wi-Fi alone still works: home at once, away after 12 minutes', () => {
  assert.deepEqual(run({ present: true, lastSeen: ago(90), actual: false, last: r(false, 'wifi', 78) }), { set: true });
  assert.deepEqual(run({ present: false, lastSeen: ago(11), actual: true, last: r(true, 'wifi', 90) }), {});
  assert.deepEqual(run({ present: false, lastSeen: ago(12), actual: true, last: r(true, 'wifi', 90) }), { set: false });
});
test('a "home" the EISY has not taken yet is retried', () => {
  assert.deepEqual(run({ present: true, lastSeen: ago(1), actual: false, last: r(true, 'wifi', 1) }), { set: true });
});
test('a manual toggle still holds for two hours', () => {
  assert.deepEqual(run({ present: true, lastSeen: ago(1), actual: false, last: r(false, 'manual', 119) }), {});
  assert.deepEqual(run({ present: true, lastSeen: ago(1), actual: false, last: r(false, 'manual', 120) }), { set: true });
});
test('first run with nothing recorded', () => {
  assert.deepEqual(run({ present: true, lastSeen: now, actual: false, last: undefined }), { set: true });
  assert.deepEqual(run({ present: true, lastSeen: now, actual: true, last: undefined }), {});
});
test('2026-12-28 11:25: a sweep on top of a report does not take the old value as news', () => {
  assert.deepEqual(run({ present: false, lastSeen: ago(28), actual: false, last: r(true, 'geofence', 0.03) }), {});
  assert.deepEqual(run({ present: true, lastSeen: ago(1), actual: true, last: r(false, 'geofence', 0.03) }), {});
  assert.deepEqual(run({ present: true, lastSeen: ago(28), actual: false, last: r(true, 'geofence', 0.03) }), { set: true });
});
test('a report the EISY still contradicts later gives way to the EISY', () => {
  assert.deepEqual(run({ present: false, lastSeen: ago(28), actual: false, last: r(true, 'geofence', 2) }), { external: true });
});
const p = (personId, lastSeen, o = {}) => ({ personId, present: false, lastSeen: ago(lastSeen), actual: true, last: r(true, 'geofence', 600), ...o });
test('2026-12-30 04:15: three phones quiet since one Wi-Fi drop are not away', () => {
  const t = vanishedTogether([p('g', 13), p('j', 13), p('l', 12)]);
  assert.deepEqual([...t], ['g', 'j', 'l']);
  assert.deepEqual(run({ ...p('g', 13), together: true }), {});
  assert.deepEqual(run({ ...p('g', 44), together: true }), {});
  assert.deepEqual(run({ ...p('g', 45), together: true }), { set: false });
});
test('leaving together still works at the usual speed when one phone reports it', () => {
  assert.equal(vanishedTogether([p('g', 13, { actual: false, last: r(false, 'geofence', 12) }), p('j', 13), p('l', 13)]).size, 0);
});
test('phones that go quiet at different times are judged on their own', () => {
  assert.equal(vanishedTogether([p('g', 13), p('j', 20), p('a', 13, { actual: false, last: r(false, 'wifi', 4000) })]).size, 0);
});
test('asleep: silence never means away, but Wi-Fi arrivals and geofences still count', () => {
  assert.deepEqual(run({ ...p('g', 300), night: true }), {});
  assert.deepEqual(run({ present: true, lastSeen: ago(300), actual: false, last: r(false, 'wifi', 290), night: true }), { set: true });
  assert.deepEqual(run({ present: false, lastSeen: ago(300), actual: false, last: r(false, 'geofence', 5), night: true }), {});
});
