// =============================================================================
// Silent-battery report — read from WordPress
//
// Insteon sensors often go flat without reporting a low battery. WordPress runs
// a daily check of every EISY's event log (inc/battery-check.php) and publishes
// which sensors have gone quiet for far longer than their own history. Those are
// treated here as low-battery, exactly as if the sensor had said so.
// =============================================================================

import { WP_BASE_URL, HCA_INTERNAL_KEY } from './config.js';

const REFRESH_MS = 30 * 60 * 1000;
/** A report older than this is ignored — a stalled WP cron must not leave sensors flagged for ever. */
const STALE_MS = 36 * 60 * 60 * 1000;

let silent = new Set<string>();
let reportAt = 0;
/** Silent sensors heard from since the last report: the live evidence beats the daily check. */
const heardSince = new Set<string>();

/** True when WordPress's last check found this sensor's state id silent. */
export function isBatterySilent(stateId: string): boolean {
  return Date.now() - reportAt < STALE_MS && silent.has(stateId) && !heardSince.has(stateId);
}

/**
 * Call with a sensor's new state and a getter for its previous one. A flagged sensor whose motion or
 * open value just changed has demonstrably spoken, so stop calling it silent
 * now rather than at the next check. The next report is authoritative again.
 */
export function noteSensorActivity(
  stateId: string,
  getPrev: () => Record<string, unknown> | undefined,
  next: Record<string, unknown>,
): void {
  // Cheap exit for the thousands of polls on healthy sensors; only a flagged
  // one pays for fetching its previous state.
  if (!silent.has(stateId) || heardSince.has(stateId)) return;
  const prev = getPrev();
  if (!prev) return;
  for (const f of ['motion', 'open', 'on']) {
    if (f in next && f in prev && next[f] !== prev[f]) {
      heardSince.add(stateId);
      console.log(`[battery-check] ${stateId} is active again — clearing silent flag`);
      return;
    }
  }
}

/** Last reading of each door sensor's own node, by the door's state id; null = nothing reported yet. */
const doorReadings = new Map<string, number | null>();

/**
 * Call with a door sensor's own node reading (undefined when the EISY has none).
 * Only the sensor itself counts as evidence: the door's variable can also be set
 * from the app, which says nothing about the battery.
 */
export function noteDoorSensorReading(stateId: string, reading: number | undefined): void {
  const prev = doorReadings.get(stateId);
  if (reading === undefined) {
    // Blank after an EISY restart, or missing from one reading: not a report.
    if (prev === undefined) doorReadings.set(stateId, null);
    return;
  }
  doorReadings.set(stateId, reading);
  if (prev === undefined || prev === reading) return;
  if (!silent.has(stateId) || heardSince.has(stateId)) return;
  heardSince.add(stateId);
  console.log(`[battery-check] ${stateId} is active again — clearing silent flag`);
}

export async function refresh(): Promise<void> {
  if (!WP_BASE_URL || !HCA_INTERNAL_KEY) return;
  try {
    const res = await fetch(`${WP_BASE_URL}/wp-json/hca/v1/battery-check`, {
      headers: { 'X-HCA-Internal-Key': HCA_INTERNAL_KEY },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json() as { checkedAt: string | null; devices: { stateId: string; status: string; name: string }[] };
    if (!body.checkedAt) return;
    const next = new Set(body.devices.filter(d => d.status === 'silent').map(d => d.stateId));
    const added = [...next].filter(id => !silent.has(id));
    silent = next;
    // The same report read again knows nothing newer; only a fresh check replaces
    // what has been heard live since.
    const at = Date.parse(body.checkedAt);
    if (at !== reportAt) heardSince.clear();
    reportAt = at;
    if (added.length) console.log(`[battery-check] silent: ${added.join(', ')}`);
  } catch (err) {
    console.warn('[battery-check] refresh failed:', err instanceof Error ? err.message : err);
  }
}

export function startBatteryCheck(): void {
  void refresh();
  setInterval(() => void refresh(), REFRESH_MS).unref();
}
