// What to call each kind of alarm zone when it is quiet and when it isn't.
// Shared by the Security page's list and its activity log.

import type { ZoneState, ZoneType } from '@/types/state';

interface ZoneWords {
  icon: 'door' | 'motion' | 'bell' | 'bolt';
  iconActive: 'doorOpen' | 'motion' | 'bell' | 'bolt';
  quiet: string;
  active: string;
  /** Log lines, after the zone's name. No `ended` means it isn't worth saying. */
  began: string;
  ended?: string;
  tone: 'warn' | 'bad';
}

const OPENS: ZoneWords = { icon: 'door', iconActive: 'doorOpen', quiet: 'Closed', active: 'Open', began: 'opened', ended: 'closed', tone: 'warn' };
const SENSES: ZoneWords = { icon: 'bell', iconActive: 'bell', quiet: 'Normal', active: 'Triggered', began: 'triggered', ended: 'back to normal', tone: 'bad' };

const WORDS: Record<ZoneType, ZoneWords> = {
  door: OPENS,
  window: OPENS,
  motion: { icon: 'motion', iconActive: 'motion', quiet: 'Clear', active: 'Movement', began: 'saw movement', tone: 'warn' },
  glass: SENSES,
  smoke: SENSES,
  heat: SENSES,
  detector: SENSES,
  power: { icon: 'bolt', iconActive: 'bolt', quiet: 'Normal', active: 'Fault', began: 'fault', ended: 'back to normal', tone: 'bad' },
};

export const zoneWords = (type: ZoneState['type'] | undefined): ZoneWords => (type && WORDS[type]) || OPENS;

/** The Security page's sections, in order. */
export const ZONE_GROUPS: { title: string; types: (ZoneType | null)[] }[] = [
  { title: 'Doors', types: ['door', null] },
  { title: 'Windows', types: ['window'] },
  { title: 'Motion & Glass', types: ['motion', 'glass'] },
  { title: 'Smoke & Heat', types: ['smoke', 'heat', 'detector'] },
  { title: 'Power', types: ['power'] },
];
