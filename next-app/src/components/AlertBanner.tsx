'use client';

import React from 'react';
import { Icon, type IconName } from '@/components/Icon';

/**
 * The red banner for conditions that can't wait: a leak, the house alarm.
 *
 * With `onClick` the whole banner is one button leading somewhere. With `action`
 * it is a plain container holding that control instead.
 */
export function AlertBanner({ icon, title, detail, onClick, label, action }: {
  icon: IconName;
  title: string;
  detail?: string | null;
  onClick?: () => void;
  label?: string;
  action?: React.ReactNode;
}) {
  const style: React.CSSProperties = {
    display: 'flex', alignItems: 'center', gap: 13, width: '100%',
    background: 'var(--red)', color: '#fff', textAlign: 'left',
    border: 'none', borderRadius: 'var(--radius)', padding: '14px 16px',
    margin: '0 0 14px', cursor: onClick ? 'pointer' : undefined, boxShadow: 'var(--shadow)',
    animation: 'leak-pulse 2.2s ease-in-out infinite',
  };
  const body = (
    <>
      <span style={{ display: 'flex', flexShrink: 0 }}>
        <Icon name={icon} size={26} strokeWidth={2.4} fill="rgba(255,255,255,0.3)" />
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 16, fontWeight: 680 }}>{title}</span>
        {detail && (
          <span style={{ display: 'block', fontSize: 13, opacity: 0.9, overflow: 'hidden',
            textOverflow: 'ellipsis', whiteSpace: action ? 'normal' : 'nowrap' }}>
            {detail}
          </span>
        )}
      </span>
      {action ?? <Icon name="chevron" size={18} />}
    </>
  );
  return onClick
    ? <button onClick={onClick} aria-label={label} style={style}>{body}</button>
    : <div role="alert" style={style}>{body}</div>;
}
