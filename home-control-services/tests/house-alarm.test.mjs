// node --test tests/house-alarm.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { causeText, causeValue, newCause, newTracker, readAlarm, stepAlarm, stepCause, settle } from '../src/house-alarm.ts';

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
const read = part => readAlarm(new Map(part ? [[P, new Map(Object.entries(part))]] : []), P);

test('reads the panel: alarming, fire, and absent is not silence', () => {
  assert.deepEqual(read({ ST: 6, GV2: 0 }), { alarm: true, fire: false, memory: 0 });
  assert.deepEqual(read({ ST: 3, GV8: 4 }), { alarm: false, fire: false, memory: 4 });
  assert.deepEqual(read({ ST: 6, GV2: 1 }), { alarm: true, fire: true, memory: 0 });
  assert.equal(read({}), null);
  assert.equal(read(null), null);
});

const quiet = (memory = 0) => ({ alarm: false, fire: false, memory });
const loud = (memory = 0) => ({ alarm: true, fire: false, memory });
const zone = (n, open, openedAt = null, motion = false) => ({ n, open, openedAt, motion });
const nameOf = n => ({ 7: 'Front Door', 3: 'Foyer Motion' })[n] ?? `Zone ${n}`;
const text = c => causeText(causeValue(c), nameOf);

test('cause: what was active as it began, including a door already shut again', () => {
  const c = newCause();
  stepCause(c, quiet(), [], false, T0);
  assert.equal(stepCause(c, loud(), [zone(7, false, T0 - 40 * S), zone(8, false, T0 - 10 * MIN), zone(20, true)], false, T0 + S), true);
  assert.equal(text(c), 'Active when it started: Zone 20, Front Door.');
  stepCause(c, loud(), [], false, T0 + 10 * S);
  // People running about afterwards are not the cause.
  stepCause(c, loud(), [zone(9, true, T0 + 20 * S)], false, T0 + 20 * S);
  assert.deepEqual(c.suspects, [20, 7]);
});
test('cause: motion does not count when armed Stay', () => {
  const c = newCause();
  stepCause(c, quiet(), [], true, T0);
  stepCause(c, loud(), [zone(3, true, T0, true), zone(7, true, T0)], true, T0 + S);
  assert.deepEqual(c.suspects, [7]);
});
test('cause: the zone the panel names wins, even once silenced', () => {
  const c = newCause();
  stepCause(c, quiet(), [], false, T0);
  stepCause(c, loud(), [zone(20, true)], false, T0 + S);
  assert.equal(stepCause(c, quiet(7), [], false, T0 + 5 * MIN), true);
  assert.equal(text(c), 'Triggered by Front Door.');
});
test('cause: the zone left over from an earlier alarm is not blamed', () => {
  const c = newCause();
  stepCause(c, quiet(3), [], false, T0);
  stepCause(c, loud(3), [zone(7, true)], false, T0 + S);
  assert.equal(text(c), 'Active when it started: Front Door.');
  stepCause(c, quiet(3), [], false, T0 + MIN);
  assert.equal(c.zone, null);
  const fresh = newCause();   // restarted in the middle of an alarm
  stepCause(fresh, loud(3), [], false, T0);
  assert.equal(text(fresh), null);
});
test('a trigger learned after the siren stops still reaches the end message', () => {
  const t = newTracker('alarm'); t.cleared = true;
  settle(t, stepAlarm(t, true, T0, 'Active when it started: Zone 2.'), T0);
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
