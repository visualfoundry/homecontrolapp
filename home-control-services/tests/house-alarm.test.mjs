// node --test tests/house-alarm.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { newTracker, readAlarm, stepAlarm, settle } from '../src/house-alarm.ts';

const S = 1000, MIN = 60 * S;
const T0 = Date.parse('2026-12-26T22:20:55Z'); // 5:20:55 PM Eastern
/** Feed one reading a second from `from` to `to`; every step lands unless `fails`. */
function play(t, from, to, sounding, out = [], fails = () => false) {
  for (let s = from; s < to; s++) {
    const now = T0 + s * S;
    const step = stepAlarm(t, sounding(s), now);
    if (step) { const ok = !fails(s); out.push([s, step.do, step.body?.replace(/\u202f/g, ' ') ?? null, ok]); if (ok) settle(t, step, now); }
  }
  return out;
}

const P = 'n012_partition1';
const read = (part, zones = {}, names = {}) => readAlarm(
  new Map([...(part ? [[P, new Map(Object.entries(part))]] : []),
    ...Object.entries(zones).map(([z, st]) => [`n012_zone${z}`, new Map([['ST', st]])])]),
  P, new Map(Object.entries(names)));

test('reads the panel: alarming, fire, and absent is not silence', () => {
  assert.deepEqual(read({ ST: 6, GV2: 0 }), { alarm: true, fire: false, cause: null });
  assert.deepEqual(read({ ST: 3 }, { '02': 1 }), { alarm: false, fire: false, cause: null });
  assert.deepEqual(read({ ST: 6, GV2: 1 }), { alarm: true, fire: true, cause: null });
  assert.equal(read({}), null);
  assert.equal(read(null), null);
});
test('names the zone from alarm memory, else what is open', () => {
  assert.equal(read({ ST: 8, GV8: 3 }).cause, 'Triggered by Zone 3.');
  assert.equal(read({ ST: 6, GV8: 3 }, { '02': 1 }, { n012_zone03: 'Front Door' }).cause, 'Triggered by Front Door.');
  assert.equal(read({ ST: 6 }, { '02': 1, '03': 0, '08': 1 }).cause, 'Active now: Zone 2, Zone 8.');
});
test('a trigger learned after the siren stops still reaches the end message', () => {
  const t = newTracker('alarm'); t.cleared = true;
  settle(t, stepAlarm(t, true, T0, 'Active now: Zone 2.'), T0);
  stepAlarm(t, false, T0 + 5 * S, 'Triggered by Zone 3.');
  stepAlarm(t, false, T0 + 6 * S, null);
  assert.equal(stepAlarm(t, false, T0 + 15 * S).body.replace(/\u202f/g, ' '), 'The house alarm has stopped. It started at 5:20 PM. Triggered by Zone 3.');
});
test('a quiet start clears any stale alert once, and says nothing', () => {
  assert.deepEqual(play(newTracker('alarm'), 0, 60, () => false), [[0, 'clear', null, true]]);
});
test('2026-12-26: a 7 s alarm is announced at once, then its end', () => {
  const t = newTracker('alarm'); t.cleared = true;
  assert.deepEqual(play(t, 0, 60, s => s < 7), [
    [0, 'raise', 'The house alarm is going off. It started at 5:20 PM.', true],
    [16, 'clear', 'The house alarm has stopped. It started at 5:20 PM.', true],
  ]);
});
test('a long alarm repeats every 5 minutes, keeping its start time', () => {
  const t = newTracker('fire'); t.cleared = true;
  const out = play(t, 0, 11 * 60, () => true);
  assert.deepEqual(out.map(o => o[0]), [0, 300, 600]);
  assert.equal(new Set(out.map(o => o[2])).size, 1);
});
test('a dropout shorter than 10 s is the same alarm', () => {
  const t = newTracker('alarm'); t.cleared = true;
  assert.deepEqual(play(t, 0, 40, s => s < 5 || s > 12).map(o => o[1]), ['raise']);
});
test('a failed send is retried until it lands', () => {
  const t = newTracker('alarm'); t.cleared = true;
  assert.deepEqual(play(t, 0, 8, () => true, [], s => s < 3).map(o => [o[0], o[3]]), [[0, false], [1, false], [2, false], [3, true]]);
});
test('a second alarm soon after the first is announced again', () => {
  const t = newTracker('alarm'); t.cleared = true;
  assert.deepEqual(play(t, 0, 60, s => s < 5 || (s >= 30 && s < 35)).map(o => o[1]), ['raise', 'clear', 'raise', 'clear']);
});
test('the end message puts open doors in the past', () => {
  const t = newTracker('alarm'); t.cleared = true;
  settle(t, stepAlarm(t, true, T0, 'Active now: Garage.'), T0);
  assert.match(stepAlarm(t, false, T0 + 10 * S).body, /Active at the time: Garage\.$/);
});
