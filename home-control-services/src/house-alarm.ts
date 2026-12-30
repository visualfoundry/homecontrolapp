// =============================================================================
// House alarm — is the panel sounding, and what to tell people about it
//
// The panel's partition node says "Alarming" only while the siren runs, which
// can be seconds: on 2026-12-26 it was 7 s, and nobody was told. So the start is
// announced at once, and the end is announced too, with the time it began.
//
// What set it off: the panel flags fire separately, and names the zone only in
// its alarm memory (GV8), if at all. Until then, the zones active as it began. CO, water and the rest come as Contact ID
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

export interface AlarmReading {
  alarm: boolean;
  fire: boolean;
  /** The zone in the panel's alarm memory, or 0. The plugin never clears it, so
   *  on its own it may be about an alarm from months ago: see stepCause. */
  memory: number;
}

/** Panel nodes → what is sounding; null when the panel wasn't in the reading,
 *  which must never be taken for silence. */
export function readAlarm(nodes: Nodes, partition: string): AlarmReading | null {
  const props = nodes.get(partition);
  const st = props?.get('ST');
  if (st === undefined) return null;
  return { alarm: st === ST_ALARMING, fire: (props?.get('GV2') ?? 0) > 0, memory: props?.get('GV8') ?? 0 };
}

// ---------------------------------------------------------------------------
// What set it off
// ---------------------------------------------------------------------------

/** A door sets off the entry delay, not the siren, and may be shut again by the
 *  time that sounds. So look back this far. */
const LOOK_BACK_MS = 2 * 60_000;
/** Zone readings can trail the siren slightly; later ones are people reacting. */
const SETTLE_MS = 6_000;
/** The panel may name the zone only once it has been silenced. */
const MEMORY_MS = 30 * 60_000;

export interface CauseTracker {
  since: number | null;
  lastSounding: number;
  /** Seen quiet for long enough since. A gap in the readings is not that. */
  over: boolean;
  /** Alarm memory when last quiet, and as it was before this alarm. */
  quietMemory: number | null;
  before: number | null;
  /** The zone the panel named for this alarm. */
  zone: number | null;
  /** Zones that were active as it began. Likely, not proof. */
  suspects: number[];
}

export function newCause(): CauseTracker {
  return { since: null, lastSounding: 0, over: true, quietMemory: null, before: null, zone: null, suspects: [] };
}

export interface ZoneActivity { n: number; open: boolean; openedAt: number | null; motion: boolean }

/** Take one reading. `stay`: armed for people at home, when the panel ignores
 *  motion. Returns true when what is known about the cause has changed. */
export function stepCause(c: CauseTracker, r: AlarmReading, zones: ZoneActivity[], stay: boolean, now: number): boolean {
  const was = `${c.zone}|${c.suspects}`;
  if (r.alarm || r.fire) {
    if (c.over) {
      Object.assign(c, { since: now, over: false, before: c.quietMemory, zone: null, suspects: [] });
    }
    c.lastSounding = now;
    if (now - c.since! < SETTLE_MS) {
      // What is still active comes first, then the latest to have been.
      const likeliest = [...zones].sort((a, b) => Number(b.open) - Number(a.open) || (b.openedAt ?? 0) - (a.openedAt ?? 0));
      for (const z of likeliest) {
        const recent = z.openedAt !== null && z.openedAt > c.since! - LOOK_BACK_MS;
        if ((z.open || recent) && !(stay && z.motion) && !c.suspects.includes(z.n)) c.suspects.push(z.n);
      }
    }
  } else {
    c.quietMemory = r.memory;
    if (now - c.lastSounding >= QUIET_MS) c.over = true;
  }
  // Only a memory that changed since before the alarm is about this alarm.
  if (c.since !== null && now - c.lastSounding < MEMORY_MS
    && c.before !== null && r.memory > 0 && r.memory !== c.before) c.zone = r.memory;
  return `${c.zone}|${c.suspects}` !== was && (c.zone !== null || c.suspects.length > 0);
}

/** For the log, which keeps zone numbers and leaves names to whoever reads it. */
export function causeValue(c: CauseTracker): string {
  return c.zone !== null ? `zone:${c.zone}` : `zones:${c.suspects.join(',')}`;
}

export function causeText(value: string, nameOf: (n: number) => string): string | null {
  const [kind, list = ''] = value.split(':');
  const names = list.split(',').filter(Boolean).map(n => nameOf(Number(n)));
  if (!names.length) return null;
  return kind === 'zone' ? `Triggered by ${names[0]}.` : `Active when it started: ${names.join(', ')}.`;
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
    return { do: 'clear', alertKey, title: copy.title, body: `${copy.over} ${clock(t.since)}.${because}` };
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
