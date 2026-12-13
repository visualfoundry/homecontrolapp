'use client';

// =============================================================================
// Shared pieces of the sensor list screens (Presence: presence spaces + motion).
//   ActivityBanner — accent banner listing what is active right now
//   SensorSection  — section heading + card around a list of SensorRows
//   SensorRow      — name, optional trailing items, and an active/idle dot
// =============================================================================

import React from 'react';
import { Icon, type IconName } from '@/components/Icon';
import { Card, SectionTitle } from '@/components/Card';

export function ActivityBanner({ icon, title, sub }: { icon: IconName; title: string; sub: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 13, background: 'var(--accent)',
      borderRadius: 'var(--radius)', padding: 16, marginBottom: 18, color: '#fff' }}>
      <Icon name={icon} size={26} />
      <div>
        <div style={{ fontSize: 16, fontWeight: 680 }}>{title}</div>
        <div style={{ fontSize: 13, opacity: 0.9 }}>{sub}</div>
      </div>
    </div>
  );
}

export function SensorSection({ title, first = false, children }: {
  title: string;
  /** First section on the screen: no top gap. */
  first?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div style={{ marginTop: first ? 0 : 22 }}>
      <SectionTitle>{title}</SectionTitle>
      <Card pad={false}>{children}</Card>
    </div>
  );
}

export function SensorRow({ name, active, last, control, children }: {
  name: string;
  active: boolean;
  /** Last row in its card: no separator below. */
  last: boolean;
  /** data-control diagnostic tag. */
  control?: string;
  /** Trailing items shown before the dot (e.g. a low-battery button). */
  children?: React.ReactNode;
}) {
  return (
    <div data-control={control} style={{ display: 'flex', alignItems: 'center', padding: '13px 16px',
      borderBottom: last ? 'none' : '0.5px solid var(--sep)' }}>
      <span style={{ flex: 1, fontSize: 16, fontWeight: 520, color: 'var(--text)' }}>{name}</span>
      {children}
      <span style={{
        width: 12, height: 12, borderRadius: '50%',
        background: active ? 'var(--red)' : 'var(--switch-off)',
        boxShadow: active ? '0 0 0 4px color-mix(in srgb, var(--red) 25%, transparent)' : 'none',
        display: 'block',
      }} />
    </div>
  );
}
