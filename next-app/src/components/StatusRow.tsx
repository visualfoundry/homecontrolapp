'use client';

// =============================================================================
// StatusRow — icon chip, name, optional second line, and whatever goes on the
// right. Shared by Who's Home and Security. Wrap rows in a <Card pad={false}>;
// pass `last` to drop the bottom separator.
// =============================================================================

import React from 'react';
import { Icon, type IconName } from '@/components/Icon';

export type Tone = 'good' | 'warn' | 'bad' | 'idle';

/** Same chip colours as ExteriorDoorRow. */
const TONES: Record<Tone, { background: string; color: string }> = {
  good: { background: 'rgba(52,168,83,0.12)', color: 'var(--green)' },
  warn: { background: 'rgba(240,160,40,0.14)', color: 'var(--amber)' },
  bad:  { background: 'rgba(224,72,61,0.12)', color: 'var(--red)' },
  idle: { background: 'var(--icon-bg)', color: 'var(--text2)' },
};

/** The tinted square at the start of a row; also a cell of the zone grid. */
export function Chip({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <div style={{
      width: 36, height: 36, borderRadius: 10, ...TONES[tone],
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      {children}
    </div>
  );
}

export function StatusRow({ icon, tone, name, detail, last, control, children }: {
  icon: IconName;
  tone: Tone;
  name: string;
  detail?: string | null;
  last: boolean;
  /** data-control diagnostic tag. */
  control?: string;
  children?: React.ReactNode;
}) {
  return (
    <div data-control={control} style={{
      display: 'flex', alignItems: 'center', padding: '13px 16px',
      borderBottom: last ? 'none' : '0.5px solid var(--sep)',
    }}>
      <div style={{ marginRight: 13, flex: '0 0 auto' }}>
        <Chip tone={tone}><Icon name={icon} size={20} /></Chip>
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 16, fontWeight: 560, color: 'var(--text)' }}>{name}</div>
        {detail && <div style={{ fontSize: 13, color: 'var(--text2)', marginTop: 1 }}>{detail}</div>}
      </div>
      {children}
    </div>
  );
}

/** The word on the right of a row: Open, Closed, Ready. */
export function StatusText({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span style={{ fontSize: 14, fontWeight: 640, color: TONES[tone].color }}>{children}</span>;
}
