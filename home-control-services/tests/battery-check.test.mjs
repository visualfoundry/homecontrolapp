// node --test tests/battery-check.test.mjs   (Node 22.18+ strips the types)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// The source imports './config.js', which tsc resolves to config.ts.
registerHooks({
  resolve(spec, ctx, next) {
    return next(/^\.\/.*\.js$/.test(spec) && ctx.parentURL?.includes('/src/') ? spec.replace(/\.js$/, '.ts') : spec, ctx);
  },
});
process.env.WP_BASE_URL = 'http://wp.test';
process.env.HCA_INTERNAL_KEY = 'test';
const { isBatterySilent, noteDoorSensorReading, refresh } = await import('../src/battery-check.ts');

let at = Date.now() - 60_000;
const report = async (...ids) => {
  globalThis.fetch = async () => ({ ok: true, json: async () => ({
    checkedAt: new Date(at).toISOString(), devices: ids.map(stateId => ({ stateId, status: 'silent', name: stateId })) }) });
  await refresh();
};

test('a silent door stays flagged while its sensor has nothing new to say', async () => {
  await report('d1');
  noteDoorSensorReading('d1', undefined); noteDoorSensorReading('d1', undefined);
  assert.equal(isBatterySilent('d1'), true);
});
test('the first report from a dead sensor clears it, and re-reading the same check does not bring it back', async () => {
  noteDoorSensorReading('d1', 255);
  assert.equal(isBatterySilent('d1'), false);
  await report('d1');
  assert.equal(isBatterySilent('d1'), false);
  at += 1000; await report('d1');
  assert.equal(isBatterySilent('d1'), true, 'a newer check is believed');
});
test('the value found at startup, or the same value after a gap, is not a report', async () => {
  at += 1000; await report('d2');
  noteDoorSensorReading('d2', 255); noteDoorSensorReading('d2', undefined); noteDoorSensorReading('d2', 255);
  assert.equal(isBatterySilent('d2'), true);
  noteDoorSensorReading('d2', 0);
  assert.equal(isBatterySilent('d2'), false);
});
test('every watched door sensor points at a door the app knows', () => {
  const d = JSON.parse(readFileSync(new URL('../devices.json', import.meta.url)));
  const links = Object.values(d).filter(e => e.class === 'contact-battery').map(e => e.linkedStateId);
  assert.equal(new Set(links).size, links.length);
  for (const l of links) assert.ok(['lock', 'contact-sensor'].includes(d[l]?.class), l);
});
