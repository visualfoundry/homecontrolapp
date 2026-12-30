'use client';

// =============================================================================
// Security — arm and disarm, what the alarm panel sees, the exterior doors, and
// a log of what happened. Where House Security notifications lead.
// =============================================================================

import React from 'react';
import { useHC } from '@/lib/store';
import { Card, SectionTitle } from '@/components/Card';
import { CarDoorTile } from '@/components/CarDoorTile';
import { ExteriorDoorRow } from '@/components/ExteriorDoorRow';
import { LargeTitle } from '@/components/LargeTitle';
import { Segmented } from '@/components/Segmented';
import { Chip, StatusRow, StatusText, type Tone } from '@/components/StatusRow';
import { Toggle } from '@/components/Toggle';
import { dispatchSessionExpired } from '@/lib/auth';
import { ZONE_GROUPS, zoneWords } from '@/lib/alarm-zones';
import { deviceTag } from '@/lib/debug';
import { relativeTime } from '@/lib/format';
import type { AlarmState, FlagState, LastAlarmState, PanelState, SecurityEvent, VariableState, ZoneState } from '@/types/state';

const HOUSE_SECURITY = 'eisy0/var/2';
const GROUPS = ['Security', 'Doors', 'All'];
const PAGE = 25;

/** Time of day, with the date in front once it isn't today. */
function when(at: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`;
}

function Activity() {
  const { st } = useHC();
  const mark = (st['_security_log'] as unknown as { at?: number } | undefined)?.at;
  const [group, setGroup] = React.useState(GROUPS[0]);
  const [events, setEvents] = React.useState<SecurityEvent[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [shown, setShown] = React.useState(PAGE);

  // Reloads when the service says something was added, a moment later so that a
  // burst (everyone home, disarm, unlock) is one request.
  React.useEffect(() => {
    let current = true;
    const t = setTimeout(() => {
      fetch(`/api/security-log${group === 'All' ? '' : `?group=${group}`}`, {
        cache: 'no-store', signal: AbortSignal.timeout(15_000),
      }).then(async res => {
        if (res.status === 401) { dispatchSessionExpired(); return; }
        if (!res.ok) throw new Error(String(res.status));
        const body = await res.json() as { events: SecurityEvent[] };
        if (!current) return;
        setEvents(body.events);
        setFailed(false);
      }).catch(() => { if (current) setFailed(true); });
    }, events ? 700 : 0);
    return () => { current = false; clearTimeout(t); };
  }, [group, mark]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = events?.slice(0, shown) ?? [];
  const more = (events?.length ?? 0) > shown;
  return (
    <div style={{ marginTop: 22 }}>
      <SectionTitle action={more ? 'Show more' : undefined} onAction={() => setShown(n => n + PAGE)}>
        Activity
      </SectionTitle>
      <div style={{ marginBottom: 14 }}>
        <Segmented options={GROUPS} value={group} aria-label="Show"
          onChange={g => { setGroup(g); setEvents(null); setShown(PAGE); }} />
      </div>
      <Card pad={false}>
        {rows.map((e, i) => (
          <StatusRow key={`${e.at}-${i}`} icon={e.icon} tone={e.tone} name={e.text}
            detail={e.by ? `${when(e.at)} · ${e.by}` : when(e.at)} last={i === rows.length - 1} />
        ))}
        {rows.length === 0 && (
          <StatusRow icon="calendar" tone="idle" last
            name={failed ? 'Activity could not be loaded' : events ? 'Nothing yet' : 'Loading…'} />
        )}
      </Card>
    </div>
  );
}

type Zone = ZoneState & { id: string; n: number; label: string };

const zoneTone = (z: Zone): Tone => z.bypassed ? 'idle' : z.open ? zoneWords(z.type).tone : 'good';

function ZoneRow({ z, last }: { z: Zone; last: boolean }) {
  const w = zoneWords(z.type);
  return (
    <StatusRow name={z.label} control={`${z.label} | ${z.id}`} last={last}
      icon={z.open ? w.iconActive : w.icon} tone={zoneTone(z)}
      detail={z.since ? `Zone ${z.n} · ${relativeTime(z.since)}` : `Zone ${z.n}`}>
      <StatusText tone={zoneTone(z)}>{z.bypassed ? 'Bypassed' : z.open ? w.active : w.quiet}</StatusText>
    </StatusRow>
  );
}

const VIEWS = ['Grid', 'List'];

/** Every zone by number at a glance, as on the alarm's own app, or by name. */
function Zones({ zones }: { zones: Zone[] }) {
  const [view, setView] = React.useState(VIEWS[0]);
  const [picked, setPicked] = React.useState<number | null>(null);
  const byNumber = new Map(zones.map(z => [z.n, z]));
  const cells = Array.from({ length: zones[zones.length - 1].n }, (_, i) => i + 1);
  // Under the grid: the one tapped, and anything active, by name.
  const named = zones.filter(z => z.n === picked || z.open);
  return (
    <div style={{ marginTop: 22 }}>
      <SectionTitle>Alarm Zones</SectionTitle>
      <div style={{ marginBottom: 14 }}>
        <Segmented options={VIEWS} value={view} onChange={setView} aria-label="Show zones as" />
      </div>
      {view === 'Grid' ? (
        <>
          <Card style={{ padding: '14px 12px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8,1fr)', justifyItems: 'center', gap: 4 }}>
              {cells.map(n => {
                const z = byNumber.get(n);
                if (!z) return <Chip key={n} tone="idle">{n}</Chip>;
                return (
                  <button key={n} data-control={`${z.label} | ${z.id}`} aria-pressed={n === picked}
                    aria-label={`Zone ${n}, ${z.label}, ${z.bypassed ? 'bypassed' : z.open ? zoneWords(z.type).active : zoneWords(z.type).quiet}`}
                    onClick={() => setPicked(p => p === n ? null : n)}
                    style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', font: 'inherit', fontWeight: 640 }}>
                    <Chip tone={zoneTone(z)}>{n}</Chip>
                  </button>
                );
              })}
            </div>
          </Card>
          <div style={{ marginTop: 12 }}>
            <Card pad={false}>
              {named.map((z, i) => <ZoneRow key={z.id} z={z} last={i === named.length - 1} />)}
              {named.length === 0 && (
                <StatusRow icon="check" tone="good" name="All zones clear" detail="Tap a number to see which zone it is" last />
              )}
            </Card>
          </div>
        </>
      ) : ZONE_GROUPS.map(g => {
        const items = zones.filter(z => g.types.includes(z.type ?? null));
        if (!items.length) return null;
        return (
          <div key={g.title} style={{ marginTop: 22 }}>
            <SectionTitle>{g.title}</SectionTitle>
            <Card pad={false}>
              {items.map((z, i) => <ZoneRow key={z.id} z={z} last={i === items.length - 1} />)}
            </Card>
          </div>
        );
      })}
    </div>
  );
}

export function SecurityScreen() {
  const { st, setD, go, config } = useHC();

  // The control's own id, so its tile on Home and this switch stay in step.
  const ids = Object.keys(config.controlStateIds).filter(id => config.controlStateIds[id] === HOUSE_SECURITY);
  const securityId = ids.find(id => st[id]) ?? ids[0] ?? HOUSE_SECURITY;
  const security = st[securityId] as FlagState | undefined;
  const alarm = st['_alarm'] as AlarmState | undefined;
  const last = st['_alarm_last'] as unknown as LastAlarmState | undefined;
  const panel = st['_panel'] as unknown as PanelState | undefined;
  const on = security?.on ?? false;
  const mode = security?.armMode ?? null;
  const armed = mode !== null && mode !== 'Exit Delay' && mode !== 'Alarm';
  const sounding = !!(alarm?.alarm || alarm?.fire);

  const zones = Object.keys(st)
    .filter(id => id.startsWith('_zone/'))
    .map(id => ({ id, n: Number(id.slice(6)), ...(st[id] as unknown as ZoneState) }))
    .sort((a, b) => a.n - b.n)
    .map(z => ({ ...z, label: z.name ?? `Zone ${z.n}` }));
  // Not the motion sensors: they trip all day with people at home, and a Stay
  // arming ignores them.
  const open = zones.filter(z => z.open && !z.bypassed && z.type !== 'motion');

  const isLocked = (id: string) => (st[id] as VariableState | undefined)?.value === 1;
  const unlocked = config.doorsExterior.filter(d => !isLocked(d.id));
  const home = config.people.filter(p => (st[p.id] as FlagState | undefined)?.on && !/ car$/i.test(p.name));

  const panelText = sounding ? 'Going off'
    : mode === 'Exit Delay' ? 'Arming'
    : armed ? `Armed, ${mode}`
    : open.length ? 'Not ready' : 'Ready';
  // The two should agree. When they don't, that is the thing to know.
  const mismatch = security === undefined || sounding || mode === 'Exit Delay' ? null
    : on && !armed ? 'The alarm panel is not armed'
    : !on && armed ? 'The alarm panel is still armed'
    : null;

  return (
    <div>
      <LargeTitle title="Security"
        sub={sounding ? 'Alarm going off' : on ? (armed ? `On, armed ${mode}` : 'On') : 'Off'} />

      <Card pad={false}>
        <StatusRow icon="shield" tone={mismatch ? 'warn' : on ? 'good' : 'idle'} name="House Security"
          detail={mismatch ?? (!on && open.length ? `Active now: ${open.map(z => z.label).join(', ')}` : 'Turns the house alarm on and off')}
          last={false} control={deviceTag('House Security', securityId, config.controlStateIds)}>
          <Toggle on={on} aria-label="House Security" onChange={next => setD(securityId, { on: next })} />
        </StatusRow>
        <StatusRow icon="bell" name="House Alarm"
          tone={sounding ? 'bad' : panel?.trouble ? 'warn' : armed ? 'good' : 'idle'}
          detail={sounding ? alarm?.cause : panel?.trouble} last={!last}>
          <StatusText tone={sounding ? 'bad' : armed ? 'good' : open.length ? 'warn' : 'idle'}>{panelText}</StatusText>
        </StatusRow>
        {last && (
          <StatusRow icon="calendar" tone="idle" name={`Last alarm: ${when(last.at)}`}
            detail={last.cause ?? 'The panel did not say what caused it'} last />
        )}
      </Card>

      {zones.length > 0 && <Zones zones={zones} />}

      {config.doorsExterior.length > 0 && (
        <div style={{ marginTop: 22 }}>
          <SectionTitle action={unlocked.length ? 'Lock All' : undefined}
            onAction={() => unlocked.forEach(d => setD(d.id, { value: 1 }))}>
            Door Locks
          </SectionTitle>
          <Card pad={false}>
            {config.doorsExterior.map((d, i) => (
              <ExteriorDoorRow key={d.id} door={d} last={i === config.doorsExterior.length - 1} />
            ))}
          </Card>
        </div>
      )}

      {config.garageCarDoors.length > 0 && (
        <div style={{ marginTop: 22 }}>
          <SectionTitle>Garage Car Doors</SectionTitle>
          <div className="hca-tile-grid">
            {config.garageCarDoors.map(d => <CarDoorTile key={d.id} door={d} />)}
          </div>
        </div>
      )}

      <div style={{ marginTop: 22 }}>
        <SectionTitle action="Edit" onAction={() => go('whoshome')}>Who&apos;s Home</SectionTitle>
        <Card pad={false}>
          <StatusRow icon="person" tone={home.length ? 'good' : 'idle'} last
            name={home.length ? home.map(p => p.name).join(', ') : 'Nobody home'} />
        </Card>
      </div>

      <Activity />
    </div>
  );
}
