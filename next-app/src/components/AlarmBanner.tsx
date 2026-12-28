'use client';

import React from 'react';
import { useHC } from '@/lib/store';
import { postCommand } from '@/lib/state-client';
import { pillBtn } from '@/lib/styles';
import { AlertBanner } from '@/components/AlertBanner';
import type { AlarmState } from '@/types/state';

/** How long the first tap stays armed, and how long "Turning off…" is believed. */
const CONFIRM_MS = 5_000;
const SENT_MS = 15_000;

/**
 * Shown on every screen while the alarm panel is sounding. Derived from the
 * panel itself, so it goes when the siren does and can't be dismissed.
 *
 * Turning the alarm off takes two taps: it also switches House Security off, and
 * the banner can appear under a thumb that was reaching for something else.
 */
export function AlarmBanner() {
  const { st } = useHC();
  const panel = st['_alarm'] as AlarmState | undefined;
  const sounding = !!(panel?.alarm || panel?.fire);
  const [step, setStep] = React.useState<'idle' | 'confirm' | 'sent'>('idle');

  React.useEffect(() => {
    if (!sounding) { setStep('idle'); return; }
    if (step === 'idle') return;
    const t = setTimeout(() => setStep('idle'), step === 'confirm' ? CONFIRM_MS : SENT_MS);
    return () => clearTimeout(t);
  }, [step, sounding]);

  if (!sounding) return null;

  function press() {
    if (step === 'idle') { setStep('confirm'); return; }
    postCommand('_alarm', undefined, 'disarm');
    setStep('sent');
  }

  return (
    <AlertBanner
      icon="bell"
      title={panel?.fire ? 'Fire alarm' : 'House alarm'}
      detail={panel?.cause ?? 'Going off now'}
      action={
        <button onClick={press} disabled={step === 'sent'}
          style={{ ...pillBtn, background: 'var(--icon-bg)', color: 'var(--red)' }}>
          {step === 'idle' ? 'Turn off' : step === 'confirm' ? 'Tap to confirm' : 'Turning off…'}
        </button>
      }
    />
  );
}
