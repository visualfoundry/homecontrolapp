// =============================================================================
// Security log wording — server side
//
// The state service records what changed as ids and values. Names are the config
// plane's, so they are joined here, on the way to the Security page. Anything
// without a name there (an interior door, a retired sensor) is left out.
// =============================================================================

import { fetchConfig } from '@/lib/config';
import { zoneWords } from '@/lib/alarm-zones';
import { STATE_API_BASE_URL } from '@/lib/state-service';
import type { AppConfig } from '@/types/config';
import type { SecurityEvent, ZoneState } from '@/types/state';

export const HOUSE_SECURITY_ID = 'eisy0/var/2';

interface LogEntry {
  at: number;
  kind: string;
  id: string;
  value: boolean | number | string | null;
  by?: string;
}

const GROUPS: Record<string, string> = {
  Security: 'security,panel,alarm,fire,cause,mode,person,zone',
  Doors: 'zone,door,lock',
};

/** House Status values (val_House_* on eisy0). */
const MODES = ['Manual', 'Morning', 'Day', 'Evening', 'Sleep'];

const doorName = (name: string) => name.replace(/\s+Open$/, '');

/** state id → the name the log should use for it. */
function namesFor(config: AppConfig): Map<string, string> {
  const out = new Map<string, string>();
  const add = (id: string | undefined, name: string) => {
    const stateId = id && config.controlStateIds[id];
    if (stateId) out.set(stateId, name);
  };
  for (const d of config.doorsExterior) { add(d.id, doorName(d.name)); add(d.openId, doorName(d.name)); }
  for (const d of config.garageCarDoors) add(d.id, d.name);
  for (const p of config.people) add(p.id, p.name);
  return out;
}

/** Whether a change to this state id is something the log would show. */
export async function isLogged(stateId: string): Promise<boolean> {
  if (stateId === HOUSE_SECURITY_ID || stateId === '_alarm') return true;
  return namesFor(await fetchConfig()).has(stateId);
}

export function describe(e: LogEntry, names: Map<string, string>, types: Map<string, ZoneState['type']> = new Map()): SecurityEvent | null {
  const on = e.value === true;
  const by = e.by ? { by: e.by } : {};
  const say = (text: string, tone: SecurityEvent['tone'], icon: SecurityEvent['icon']): SecurityEvent =>
    ({ at: e.at, text, tone, icon, ...by });
  switch (e.kind) {
    case 'security': return say(`House Security turned ${on ? 'on' : 'off'}`, on ? 'good' : 'idle', 'shield');
    case 'panel':
      if (e.value === null) return say('Alarm disarmed', 'idle', 'shield');
      // Passing states: the arming that follows, or the alarm itself, says it.
      if (e.value === 'Exit Delay' || e.value === 'Alarm') return null;
      return say(`Alarm armed, ${String(e.value)}`, 'good', 'shield');
    case 'alarm': return on ? say('House alarm went off', 'bad', 'bell') : say('House alarm stopped', 'idle', 'bell');
    case 'fire':  return on ? say('Fire alarm went off', 'bad', 'bell') : say('Fire alarm stopped', 'idle', 'bell');
    case 'cause': {
      const [kind, list = ''] = String(e.value).split(':');
      const zones = list.split(',').filter(Boolean).map(n => names.get(`_zone/${n}`) ?? `Zone ${n}`);
      if (!zones.length) return null;
      return say(kind === 'zone' ? `Alarm triggered by ${zones[0]}` : `Active when it started: ${zones.join(', ')}`, 'bad', 'bell');
    }
    case 'mode': {
      const mode = MODES[Number(e.value)];
      return mode ? say(`House set to ${mode}`, 'idle', 'home') : null;
    }
    case 'zone': {
      const name = names.get(e.id) ?? `Zone ${e.id.split('/')[1]}`;
      const w = zoneWords(types.get(e.id));
      if (on) return say(`${name} ${w.began}`, w.tone, w.iconActive);
      return w.ended ? say(`${name} ${w.ended}`, 'idle', w.icon) : null;
    }
  }
  const name = names.get(e.id);
  if (!name) return null;
  switch (e.kind) {
    case 'person': return on ? say(`${name} came home`, 'good', 'person') : say(`${name} left`, 'idle', 'away');
    case 'door':   return on ? say(`${name} opened`, 'warn', 'doorOpen') : say(`${name} closed`, 'idle', 'door');
    case 'lock':   return Number(e.value) === 1 ? say(`${name} locked`, 'good', 'lock') : say(`${name} unlocked`, 'warn', 'unlock');
    default: return null;
  }
}

export async function readSecurityLog(group: string | null, limit: number): Promise<SecurityEvent[]> {
  const kinds = group ? GROUPS[group] ?? '' : '';
  const get = (path: string) =>
    fetch(`${STATE_API_BASE_URL}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(6_000) });
  const [config, logRes, stateRes] = await Promise.all([
    fetchConfig(),
    // Asked for with room to spare, as some entries have no name and drop out.
    get(`/security-log?limit=500${kinds ? `&kinds=${kinds}` : ''}`),
    get('/state'),
  ]);
  if (!logRes.ok) throw new Error(`upstream ${logRes.status}`);
  const names = namesFor(config);
  const types = new Map<string, ZoneState['type']>();
  if (stateRes.ok) {
    const state = await stateRes.json() as Record<string, ZoneState | undefined>;
    for (const [id, z] of Object.entries(state)) {
      if (!id.startsWith('_zone/') || !z) continue;
      if (z.name) names.set(id, z.name);
      types.set(id, z.type);
    }
  }
  const { entries } = await logRes.json() as { entries: LogEntry[] };
  // Zones split between the two: ones that open are doors, the rest are security.
  const belongs = (e: LogEntry) => {
    if (!group || e.kind !== 'zone') return true;
    return (zoneWords(types.get(e.id)).icon === 'door') === (group === 'Doors');
  };
  return entries.filter(belongs).flatMap(e => describe(e, names, types) ?? []).slice(0, limit);
}
