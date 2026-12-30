// =============================================================================
// House alarm — is the panel sounding, and what to tell people about it
//
// The panel's partition node says "Alarming" only while the siren runs, which
// can be seconds: on 2026-12-26 it was 7 s, and nobody was told. So the start is
// announced at once, and the end is announced too, with the time it began.
//
// What set it off: the panel flags fire separately, and names the zone only in
// its alarm memory (GV8), if at all. CO, water and the rest come as Contact ID
// events, which this panel has never sent (checked 2026-12-27) and the plugin
// only logs. So the zone is given when known and left out when not.
//
// Pure: takes readings and the clock, returns what to send. index.ts sends it.
// =============================================================================

/** Reserved state id, published like `_health`. The app's banner reads it, and
 *  a `disarm` action sent to it silences the panel. */
export const ALARM_ID = '_alarm';

/** The partition's ST value for "Alarming" (plugin profile, IX_APA_ST-6). */
const ST_ALARMING = 6;

/** Repeat while it goes on sounding. */
const RESEND_MS = 5 * 60_000;
/** What the app is told, a little shorter so its own rate limit never swallows
 *  a repeat sent on time. */
const APP_RESEND_MINUTES = 4;
/** Quiet this long before it counts as over — a dropout is not a new alarm. */
const QUIET_MS = 10_000;

export type AlarmKind = 'alarm' | 'fire';

const COPY: Record<AlarmKind, { title: string; raised: string; over: string }> = {
  alarm: { title: 'House Alarm', raised: 'The house alarm is going off. It started at', over: 'The house alarm has stopped. It started at' },
  fire:  { title: 'Fire Alarm',  raised: 'The fire alarm is going off. It started at',  over: 'The fire alarm has stopped. It started at' },
};

export interface AlarmTracker {
  kind: AlarmKind;
  /** When the current alarm began, or null when there is none. */
  since: number | null;
  /** What the panel says set it off, once it says so. */
  cause: string | null;
  /** When it last read as sounding. */
  lastSounding: number;
  /** When the raise last landed, or null if it hasn't yet. */
  lastSent: number | null;
  /** Whether the app has been told, since startup or the last alarm, that this
   *  alert is over. It keeps alerts on disk, so one raised before a restart
   *  would otherwise repeat for ever. */
  cleared: boolean;
}

export type AlarmStep =
  | { do: 'raise'; alertKey: string; title: string; body: string; resendMinutes: number }
  | { do: 'clear'; alertKey: string; title: string; body: string | null };

export function newTracker(kind: AlarmKind): AlarmTracker {
  return { kind, since: null, cause: null, lastSounding: 0, lastSent: null, cleared: false };
}

type Nodes = Map<string, Map<string, number>>;

export interface AlarmReading { alarm: boolean; fire: boolean; cause: string | null }

/** Panel nodes → what is sounding, and why if it says; null when the panel
 *  wasn't in the reading, which must never be taken for silence. */
export function readAlarm(nodes: Nodes, partition: string, names: Map<string, string>): AlarmReading | null {
  const props = nodes.get(partition);
  const st = props?.get('ST');
  if (st === undefined) return null;
  const zoneNode = (n: number) => partition.replace(/partition\d+$/, `zone${String(n).padStart(2, '0')}`);
  const nameOf = (n: number) => names.get(zoneNode(n)) ?? `Zone ${n}`;
  const alarm = st === ST_ALARMING;
  const memory = props?.get('GV8') ?? 0;
  let cause: string | null = null;
  if (memory > 0) cause = `Triggered by ${nameOf(memory)}.`;
  else if (alarm) {
    // Not proof, so it isn't worded as such: what is showing while it sounds.
    const open: string[] = [];
    for (let n = 1; n <= 64; n++) if (nodes.get(zoneNode(n))?.get('ST') === 1) open.push(nameOf(n));
    if (open.length) cause = `Active now: ${open.join(', ')}.`;
  }
  return { alarm, fire: (props?.get('GV2') ?? 0) > 0, cause };
}

// ---------------------------------------------------------------------------
// Zones and panel condition, for the Security page
// ---------------------------------------------------------------------------

export type ZoneType = 'door' | 'window' | 'motion' | 'glass' | 'smoke' | 'heat' | 'detector' | 'power';
/** ~/.hca-alarm-zones.json: the panel's own zone list, by zone number. The plugin
 *  passes on neither the names nor what kind of sensor each one is. Kept out of
 *  git, as it maps the house's alarm; without it zones go by number. */
export type ZoneList = Record<string, { name: string; type: ZoneType }>;

/** One alarm zone, published as `_zone/<n>`. */
export interface ZoneReading { n: number; open: boolean; bypassed: boolean; closedFor: number | null }

/** The panel stops counting here, so this means "that long, or longer". */
const ZONE_TIMER_MAX_S = 327_675;

export function readZones(nodes: Nodes, partition: string): ZoneReading[] {
  const prefix = partition.replace(/partition\d+$/, 'zone');
  const out: ZoneReading[] = [];
  for (const [addr, props] of nodes) {
    const st = props.get('ST');
    if (!addr.startsWith(prefix) || st === undefined) continue;
    const secs = props.get('GV1');
    out.push({
      n: Number(addr.slice(prefix.length)),
      open: st === 1,
      bypassed: (props.get('GV0') ?? 0) > 0,
      closedFor: st === 1 || secs === undefined || secs >= ZONE_TIMER_MAX_S ? null : secs * 1000,
    });
  }
  return out.sort((a, b) => a.n - b.n);
}

/** What the panel says is wrong with itself; null when nothing is. */
export function readTrouble(nodes: Nodes, partition: string): string | null {
  const props = nodes.get(partition);
  const on = (id: string) => (props?.get(id) ?? 0) > 0;
  const out = [
    ...(on('GV6') ? ['No mains power'] : []),
    ...(on('GV5') ? ['Battery low'] : []),
  ];
  if (!out.length && on('GV7')) out.push('Reporting a fault');
  return out.length ? out.join(' · ') : null;
}

function clock(ms: number): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: process.env.PUSH_TZ || 'America/New_York', hour: 'numeric', minute: '2-digit',
  }).format(new Date(ms));
}

/** Take one reading. Returns what is owed now; call settle() once it lands. */
export function stepAlarm(t: AlarmTracker, sounding: boolean, now: number, cause: string | null = null): AlarmStep | null {
  const alertKey = `house-alarm:${t.kind}`;
  const copy = COPY[t.kind];
  if (sounding) {
    t.since ??= now;
    t.lastSounding = now;
  }
  // A named trigger outranks a list of active zones, and either outlives the siren.
  if (t.since !== null && cause && !(t.cause?.startsWith('Triggered') && !cause.startsWith('Triggered'))) t.cause = cause;
  const because = t.cause ? ` ${t.cause}` : '';
  if (t.since !== null && now - t.lastSounding < QUIET_MS) {
    // Owed even if the siren just stopped: a short alarm must still be announced.
    if (t.lastSent !== null && (!sounding || now - t.lastSent < RESEND_MS)) return null;
    return { do: 'raise', alertKey, title: copy.title, body: `${copy.raised} ${clock(t.since)}.${because}`, resendMinutes: APP_RESEND_MINUTES };
  }
  if (t.since !== null) {
    return { do: 'clear', alertKey, title: copy.title, body: `${copy.over} ${clock(t.since)}.${because.replace('Active now', 'Active at the time')}` };
  }
  return t.cleared ? null : { do: 'clear', alertKey, title: copy.title, body: null };
}

/** Record that a step was delivered. Not called on failure, so it is retried. */
export function settle(t: AlarmTracker, step: AlarmStep, now: number): void {
  if (step.do === 'raise') {
    t.lastSent = now;
    t.cleared = false;
  } else {
    t.since = null;
    t.cause = null;
    t.lastSent = null;
    t.cleared = true;
  }
}
