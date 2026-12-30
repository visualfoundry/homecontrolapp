// =============================================================================
// What one Wi-Fi sweep should do about one person. Pure, so it can be tested
// without a console, an EISY or a clock.
//
// A geofence knows first, in both directions: arriving, the phone crosses the
// fence minutes before it joins the Wi-Fi; leaving, it is still on the Wi-Fi when
// it crosses. Correcting the geofence from Wi-Fi at that moment re-armed the
// alarm on people walking in (2026-12-21, 2026-12-26), so a fresh report from
// anywhere but the sweep is held for a while. The hold is short because it also
// bounds how long a phone merely passing by can leave the house disarmed.
// =============================================================================

import type { PresenceReading } from './presence';

/** Silence before a device counts as gone. */
export const AWAY_AFTER_MS = 12 * 60 * 1000;
/** The same, for phones that all went quiet at once: that is what the Wi-Fi
 *  dropping looks like (2026-12-30, 4:02 AM), and sleeping phones are slow back. */
export const TOGETHER_AWAY_AFTER_MS = 45 * 60 * 1000;
/** Last seen within this of each other counts as at once. */
const TOGETHER_MS = 150 * 1000;
/** A phone's own "away" this close to it says they really left together. */
const LEFT_TOGETHER_MS = 15 * 60 * 1000;
/** How long Wi-Fi defers to a geofence or app report it disagrees with. */
export const GEOFENCE_HOLD_MS = 10 * 60 * 1000;
/** A toggle in Who's Home is held longer: someone said where they are. */
export const MANUAL_HOLD_MS = 2 * 60 * 60 * 1000;
/** Missing for at least one whole sweep, then back: a real return. */
const REJOIN_GAP_MS = 150 * 1000;
/** How long our own "home" may take to show up on the EISY. */
const WRITE_SETTLE_MS = 3 * 60 * 1000;
/** A phone's report this fresh may be newer than the EISY value the sweep read. */
const REPORT_SETTLE_MS = 90 * 1000;

export interface SweepInput {
  now: number;
  /** One of their devices is on the Wi-Fi in this sweep. */
  present: boolean;
  /** When one was last seen, before this sweep. */
  lastSeen: number;
  /** What the EISY says, if it is known. */
  actual?: boolean;
  /** The last reading recorded here, from any source. */
  last?: PresenceReading;
  /** The house is asleep: silence is not taken as anyone leaving. */
  night?: boolean;
  /** Went quiet together with someone else; see vanishedTogether. */
  together?: boolean;
}

export interface SweepDecision {
  /** The EISY was changed by something other than this app: record it. */
  external?: boolean;
  /** Write this to the EISY. */
  set?: boolean;
}

export interface VanishInput {
  personId: string;
  present: boolean;
  lastSeen: number;
  actual?: boolean;
  last?: PresenceReading;
}

/** People still marked home whose phones went quiet at the same moment as
 *  someone else's, with nobody's phone reporting that it left around then. */
export function vanishedTogether(people: VanishInput[]): Set<string> {
  const gone = people.filter(p => !p.present && p.actual === true);
  const left = people.filter(p => p.last && !p.last.home
    && (p.last.source === 'geofence' || p.last.source === 'app'));
  return new Set(gone.filter(p =>
    gone.some(o => o !== p && Math.abs(o.lastSeen - p.lastSeen) <= TOGETHER_MS)
    && !left.some(o => Math.abs(o.last!.at - p.lastSeen) <= LEFT_TOGETHER_MS),
  ).map(p => p.personId));
}

export function decideSweep({ now, present, lastSeen, actual, last, night, together }: SweepInput): SweepDecision {
  // Someone set this by hand recently: that wins for now.
  if (last?.source === 'manual' && now - last.at < MANUAL_HOLD_MS) return {};

  const patience = night ? Infinity : together ? TOGETHER_AWAY_AFTER_MS : AWAY_AFTER_MS;
  const wanted = present ? true : now - lastSeen < patience ? undefined : false;

  // The EISY disagrees with the last thing recorded here, so something else
  // moved it: the ISY Portal geofence writes these variables directly. The one
  // exception is a "home" of our own that hasn't landed yet, which is retried.
  const settling = last?.source === 'wifi' && last.home && wanted === true
    && now - last.at < WRITE_SETTLE_MS;
  if (actual !== undefined && last && last.home !== actual && !settling) {
    // A sweep that lands on top of a phone's report reads the EISY from before
    // it. That is our own change on its way, not someone else's: wait a sweep.
    if ((last.source === 'geofence' || last.source === 'app') && now - last.at < REPORT_SETTLE_MS) {
      const rejoined = present && now - lastSeen >= REJOIN_GAP_MS;
      return last.home && rejoined ? { set: true } : {};
    }
    // Joining the Wi-Fi after a real absence beats an "away" report.
    if (present && !actual && now - lastSeen >= REJOIN_GAP_MS) {
      return { external: true, set: true };
    }
    return { external: true };
  }

  if (wanted === undefined || wanted === actual) return {};

  const reported = last && (last.source === 'geofence' || last.source === 'app');
  if (reported && last.home === actual && now - last.at < GEOFENCE_HOLD_MS) {
    const rejoined = present && now - lastSeen >= REJOIN_GAP_MS;
    if (!rejoined) return {};
  }
  return { set: wanted };
}
