'use client';

import React from 'react';
import { useHC } from '@/lib/store';
import { AlertBanner } from '@/components/AlertBanner';
import type { LeakSensorState } from '@/types/state';

/** Sensors are named "<Place> Water Leak" in WP — the banner already says what
 *  kind of alert this is, so the suffix is noise there. */
function placeOf(name: string): string {
  return name.replace(/\s*water\s*leak\s*$/i, '').trim() || name;
}

/**
 * Persistent water-leak banner.
 *
 * Unlike a notification, this is derived from live device state rather than from
 * something the user can dismiss: it appears the moment a sensor reports wet and
 * disappears only when every sensor reports dry again. A leak is the one alert in
 * this app that must not be possible to swipe away and forget.
 */
export function LeakAlertBanner() {
  const { st, config, go } = useHC();

  const wet = config.leakSensors.filter(s => (st[s.id] as LeakSensorState | undefined)?.wet);
  if (wet.length === 0) return null;

  const where = wet.length === 1
    ? placeOf(wet[0].name)
    : `${wet.map(s => placeOf(s.name)).slice(0, 2).join(', ')}${wet.length > 2 ? ` +${wet.length - 2}` : ''}`;

  return (
    <AlertBanner
      icon="droplet"
      title={wet.length > 1 ? `${wet.length} water leaks detected` : 'Water leak detected'}
      detail={where}
      onClick={() => go('leak')}
      label={`Water detected: ${where}. Open water leak screen.`}
    />
  );
}
