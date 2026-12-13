// =============================================================================
// Zigbee presence spaces, read from the state map.
// The state service (home-control-services/src/zigbee.ts) publishes each space
// configured in zigbee-sensors.json as `zigbee/space/<key>`, so a new space
// shows up here without any app or WordPress change.
// (People presence, "Who's Home", is separate: see lib/presence.ts.)
// =============================================================================

import type { PresenceSpaceState } from '@/types/state';

const SPACE_PREFIX = 'zigbee/space/';

export interface PresenceSpace extends PresenceSpaceState {
  id: string;
}

/** Every presence space in the state map, sorted by name. */
export function presenceSpaces(st: Record<string, unknown>): PresenceSpace[] {
  return Object.entries(st)
    .filter(([id, v]) => id.startsWith(SPACE_PREFIX) && typeof (v as PresenceSpaceState | undefined)?.name === 'string')
    .map(([id, v]) => ({ id, ...(v as PresenceSpaceState) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** State-map id of one sensor. */
export function presenceSensorId(ieee: string): string {
  return `zigbee/${ieee}`;
}
