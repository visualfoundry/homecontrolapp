'use client';

import React from 'react';
import { useHC } from '@/lib/store';
import type { IconName } from '@/components/Icon';
import { StatusRow } from '@/components/StatusRow';
import { Toggle } from '@/components/Toggle';
import { Card, SectionTitle } from '@/components/Card';
import { LargeTitle } from '@/components/LargeTitle';
import type { FlagState } from '@/types/state';
import type { SettingItem } from '@/types/config';

function ControlRow({
  item,
  on,
  onToggle,
  icon,
  last,
}: {
  item: SettingItem;
  on: boolean;
  onToggle: () => void;
  icon: string;
  last: boolean;
}) {
  return (
    <StatusRow icon={icon as IconName} tone={on ? 'good' : 'idle'} name={item.name} last={last}>
      <Toggle on={on} onChange={onToggle} />
    </StatusRow>
  );
}

export function WhosHomeScreen() {
  const { st, setD, config } = useHC();

  const presence = config.whoIsHome.filter(s => /at home|car at home/i.test(s.name));
  const security = config.whoIsHome.filter(s => !/at home|car at home/i.test(s.name));

  const personIds = new Set(config.people.map(p => p.id));

  const homeCount = presence.filter(s => (st[s.id] as FlagState | undefined)?.on).length;

  const renderRows = (items: SettingItem[], iconFn: (name: string) => string) =>
    items.map((s, i) => {
      const on = (st[s.id] as FlagState | undefined)?.on ?? false;
      return (
        <ControlRow
          key={s.id}
          item={s}
          on={on}
          onToggle={() => {
            setD(s.id, { on: !on });
            // A person's own presence set by hand: tell the server, so the Wi-Fi
            // sweep doesn't undo it on its next pass.
            if (personIds.has(s.id)) {
              void fetch('/api/presence/manual', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ personId: s.id, home: !on }),
              }).catch(() => {});
            }
          }}
          icon={iconFn(s.name)}
          last={i === items.length - 1}
        />
      );
    });

  const presenceIcon = () => 'person';
  const securityIcon = (name: string) => {
    if (/water/i.test(name)) return 'droplet';
    return 'shield';
  };

  return (
    <div>
      <LargeTitle
        title="Who's Home"
        sub={homeCount === 0
          ? 'Nobody home'
          : `${homeCount} ${homeCount === 1 ? 'person' : 'people'} home`}
      />

      {presence.length > 0 && (
        <>
          <SectionTitle>Presence</SectionTitle>
          <Card pad={false}>{renderRows(presence, presenceIcon)}</Card>
        </>
      )}

      {security.length > 0 && (
        <div style={{ marginTop: 22 }}>
          <SectionTitle>Security</SectionTitle>
          <Card pad={false}>{renderRows(security, securityIcon)}</Card>
        </div>
      )}
    </div>
  );
}
