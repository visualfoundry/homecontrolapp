// node --test tests/security-log.test.mjs   (Node 22.18+ strips the types)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SecurityLog, parseLog, prune } from '../src/security-log.ts';
import { applyPatch, watchChanges } from '../src/state-store.ts';
import { readTrouble, readZones } from '../src/house-alarm.ts';

const DAY = 86_400_000;
const file = () => join(mkdtempSync(join(tmpdir(), 'seclog-')), 'log.jsonl');

test('entries survive a restart, newest first', () => {
  const f = file(); const now = Date.now();
  const a = new SecurityLog(f);
  a.add('security', 's', true, now - 2000); a.add('zone', '_zone/2', true, now - 1000);
  const b = new SecurityLog(f);
  assert.deepEqual(b.recent(10).map(e => e.id), ['_zone/2', 's']);
  assert.deepEqual(b.recent(10, new Set(['security'])).map(e => e.id), ['s']);
  assert.equal(b.recent(1).length, 1);
});
test('a change is credited to whoever just asked for it, once', () => {
  const l = new SecurityLog(file()); const now = Date.now();
  l.credit('s', 'Greg', now); l.add('security', 's', false, now + 5000); l.add('security', 's', true, now + 9000);
  l.credit('s', 'Greg', now); l.add('security', 's', false, now + 91_000);
  assert.deepEqual(l.recent(5).map(e => e.by), [undefined, undefined, 'Greg']);
});
test('the panel answering first does not take the credit', () => {
  const l = new SecurityLog(file()); const now = Date.now();
  l.credit('s', 'Jeanette', now); l.add('panel', 's', null, now + 10); l.add('security', 's', false, now + 40);
  assert.deepEqual(l.recent(2).map(e => e.by), ['Jeanette', undefined]);
});
test('zones are kept 14 days, the rest 60, and the file is trimmed to match', () => {
  const now = Date.now();
  const e = (kind, days) => ({ at: now - days * DAY, kind, id: 'x', value: true });
  assert.equal(prune([e('zone', 15), e('zone', 13), e('lock', 59), e('lock', 61)], now).length, 2);
  const f = file();
  writeFileSync(f, [e('zone', 15), e('lock', 1)].map(x => JSON.stringify(x)).join('\n') + '\n{"at":1,"ki');
  assert.equal(new SecurityLog(f).recent(9).length, 1);
  assert.equal(parseLog(readFileSync(f, 'utf8')).length, 1);
});
test('first readings are not changes, field by field', () => {
  const seen = []; watchChanges((id, d) => seen.push([id, d]));
  applyPatch('h', { armMode: null }); applyPatch('h', { on: true }); applyPatch('h', { on: true });
  applyPatch('h', { on: false, extra: 1 }); applyPatch('h', { armMode: 'Stay' });
  assert.deepEqual(seen, [['h', { on: false }], ['h', { armMode: 'Stay' }]]);
});
test('zones and panel trouble are read from the plugin nodes', () => {
  const n = o => new Map(Object.entries(o));
  const nodes = new Map([
    ['n012_zone02', n({ ST: 1, GV0: 0, GV1: 0 })], ['n012_zone01', n({ ST: 0, GV0: 1, GV1: 327675 })],
    ['n012_zone03', n({ ST: 0, GV1: 30 })], ['n012_partition1', n({ ST: 0, GV5: 1, GV6: 1, GV7: 1 })],
  ]);
  assert.deepEqual(readZones(nodes, 'n012_partition1'), [
    { n: 1, open: false, bypassed: true, closedFor: null },
    { n: 2, open: true, bypassed: false, closedFor: null },
    { n: 3, open: false, bypassed: false, closedFor: 30_000 },
  ]);
  assert.equal(readTrouble(nodes, 'n012_partition1'), 'No mains power · Battery low');
  assert.equal(readTrouble(new Map([['n012_partition1', n({ GV7: 1 })]]), 'n012_partition1'), 'Reporting a fault');
  assert.equal(readTrouble(new Map([['n012_partition1', n({ ST: 0 })]]), 'n012_partition1'), null);
});
