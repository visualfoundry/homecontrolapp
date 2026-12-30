// POST /api/presence/wifi-sweep — one pass of Wi-Fi presence.
//
// Driven by cron rather than a timer in this process, matching how the alert
// re-sends already work: a Next server can be restarted at any moment, and a
// missed tick then costs nothing.
//
// Asymmetric on purpose. Seeing a device is proof of presence, so home applies at
// once. Not seeing one is weak evidence — phones sleep their radios, and a
// console can drop a client briefly — so away waits for a grace period of silence.
// Getting this backwards means the house declares everyone out while they are
// asleep upstairs.
//
// Wi-Fi also defers to a fresh geofence report, never marks anyone away while the
// house is asleep, and doubts phones that all vanish at once; see
// lib/presence-sweep.ts.

import { type NextRequest, NextResponse } from 'next/server';
import { listClients } from '@/lib/unifi-network';
import {
  deviceMap, macsSeen, noteMacsSeen, applyPresence, currentPresence, houseAsleep, lastAsleep, lastReadings, noteAsleep, recordReading,
} from '@/lib/presence';
import { decideSweep, vanishedTogether } from '@/lib/presence-sweep';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const key = req.headers.get('x-hca-internal-key');
  if (!key || key !== process.env.HCA_INTERNAL_KEY) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const devices = deviceMap();
  if (Object.keys(devices).length === 0) {
    return NextResponse.json({ ok: true, note: 'no devices assigned' });
  }

  const { clients, error } = await listClients();
  if (error) return NextResponse.json({ ok: false, error }, { status: 502 });

  const now = Date.now();
  const present = new Set(clients.filter(c => !c.wired).map(c => c.mac));
  // Read before this pass is noted, so a phone that was missing and is back shows.
  const seenBefore = macsSeen();
  noteMacsSeen([...present], now);

  // A MAC we have never observed has no clock to measure silence against, and
  // "never seen" would otherwise read as "silent since 1970" — declaring someone
  // away the instant their device is assigned, even if they are home with their
  // phone briefly on cellular. Start its clock now and let the grace period run.
  const known = macsSeen();
  const unclocked = Object.values(devices).flat().filter(m => !present.has(m) && !known[m]);
  if (unclocked.length) noteMacsSeen(unclocked, now);

  // What the EISY says now, not what we remember saying. Anything else can move
  // these variables, and a sweep that trusts its own memory would go quiet
  // instead of correcting a value some other writer left wrong.
  const [actual, night] = await Promise.all([currentPresence(), houseAsleep()]);
  if (night) noteAsleep(now);
  const last = lastReadings();
  const wokeAt = lastAsleep();
  const changed: Array<{ personId: string; home: boolean }> = [];

  const people = Object.entries(devices).map(([personId, macs]) => {
    const here = macs.some(m => present.has(m));
    // Never seen before counts as seen now, for the reason above.
    const seen = Math.max(...macs.map(m => seenBefore[m] ?? now));
    return {
      personId,
      present: here,
      // Silence is counted from waking up, not from some time in the night.
      lastSeen: here ? seen : Math.max(seen, wokeAt),
      actual: actual[personId],
      last: last[personId],
    };
  });
  const together = vanishedTogether(people);

  for (const { personId, ...person } of people) {
    const decision = decideSweep({ now, ...person, night, together: together.has(personId) });

    const reported = actual[personId];
    if (decision.external && reported !== undefined) {
      recordReading(personId, { home: reported, source: 'geofence', at: now });
      console.log(`[presence] ${personId} → ${reported ? 'home' : 'away'} (set on the EISY)`);
    }
    const home = decision.set;
    if (home === undefined) continue;
    if (await applyPresence(personId, home, 'wifi')) {
      changed.push({ personId, home });
    }
  }

  if (changed.length) console.log('[presence] wifi sweep changed:', JSON.stringify(changed));
  return NextResponse.json({ ok: true, wireless: present.size, changed });
}
