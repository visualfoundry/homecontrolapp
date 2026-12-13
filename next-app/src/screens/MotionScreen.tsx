'use client';

// Presence page (route id `motion`): Zigbee presence spaces first, then the
// Insteon motion sensors. Each room is covered by one or the other, never both.

import React, { useState } from 'react';
import { useHC } from '@/lib/store';
import { Icon } from '@/components/Icon';
import { LargeTitle } from '@/components/LargeTitle';
import { ActivityBanner, SensorRow, SensorSection } from '@/components/SensorList';
import { deviceTag } from '@/lib/debug';
import { postCommand } from '@/lib/state-client';
import { presenceSensorId, presenceSpaces } from '@/lib/zigbee-presence';
import type { PresenceSensorState } from '@/types/state';

export function MotionScreen() {
  const { st, config } = useHC();
  const [querying, setQuerying] = useState<Set<string>>(new Set());

  const motionActive = (id: string) => {
    const s = st[id] as { motion?: boolean; on?: boolean } | undefined;
    return s?.motion ?? s?.on ?? false;
  };
  const spaces = presenceSpaces(st);
  const occupied = spaces.filter(s => s.presence === true);
  const motion = config.motionSensors.filter(s => motionActive(s.id));
  const activeNames = [...occupied.map(s => s.name), ...motion.map(s => s.name)];
  // Sensors are listed on their own only when a space has more than one —
  // otherwise each row would just repeat its space.
  const showSensors = spaces.some(s => s.sensors.length > 1);
  const sensors = showSensors ? spaces.flatMap(s => s.sensors) : [];

  const queryBattery = (id: string) => {
    postCommand(id, {}, 'query');
    setQuerying(prev => new Set(prev).add(id));
    setTimeout(() => {
      setQuerying(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }, 6_000);
  };

  return (
    <div>
      <LargeTitle title="Presence" sub={`${activeNames.length} active now`} />

      {activeNames.length > 0 && (
        <ActivityBanner icon="motion" title="Someone's here" sub={activeNames.join(' · ')} />
      )}

      {spaces.length > 0 && (
        <SensorSection title="Presence sensors" first>
          {spaces.map((s, i) => (
            <SensorRow key={s.id} name={s.name} active={s.presence === true}
              last={i === spaces.length - 1} control={`${s.name} | ${s.id}`} />
          ))}
        </SensorSection>
      )}

      {sensors.length > 0 && (
        <SensorSection title="Sensors">
          {sensors.map((ieee, i) => {
            const id = presenceSensorId(ieee);
            const state = st[id] as PresenceSensorState | undefined;
            return (
              <SensorRow key={id} name={state?.name ?? ieee} active={state?.presence === true}
                last={i === sensors.length - 1} control={`${state?.name ?? ieee} | ${id}`} />
            );
          })}
        </SensorSection>
      )}

      {config.motionSensors.length > 0 && (
        <SensorSection title="Motion sensors" first={spaces.length === 0}>
          {config.motionSensors.map((s, i) => {
            const state = st[s.id] as { lowBattery?: boolean } | undefined;
            const isQuerying = querying.has(s.id);
            return (
              <SensorRow key={s.id} name={s.name} active={motionActive(s.id)}
                last={i === config.motionSensors.length - 1}
                control={deviceTag(s.name, s.id, config.controlStateIds)}>
                {state?.lowBattery && (
                  <button
                    onClick={() => queryBattery(s.id)}
                    disabled={isQuerying}
                    title={isQuerying ? 'Querying…' : 'Low battery — tap to re-query'}
                    style={{
                      background: 'none', border: 'none', padding: 0, marginRight: 12,
                      display: 'flex', cursor: isQuerying ? 'default' : 'pointer',
                      color: 'var(--amber)', opacity: isQuerying ? 0.5 : 1,
                      WebkitTapHighlightColor: 'transparent',
                    }}
                  >
                    <Icon name="battery" size={19} />
                  </button>
                )}
              </SensorRow>
            );
          })}
        </SensorSection>
      )}
    </div>
  );
}
