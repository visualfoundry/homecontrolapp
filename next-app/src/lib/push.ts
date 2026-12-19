// =============================================================================
// Push notification helpers
//
// Subscription storage: a flat JSON file whose path is set by
// PUSH_SUBSCRIPTIONS_FILE (default /tmp/hca-push-subs.json for local dev;
// set to a persistent path on the server, e.g.
//   /home/administrator/homecontrolapp/push-subscriptions.json).
//
// VAPID keys are read from:
//   VAPID_PUBLIC_KEY  — base64url public key (also set as NEXT_PUBLIC_VAPID_PUBLIC_KEY)
//   VAPID_PRIVATE_KEY — base64url private key (server-only)
//   VAPID_SUBJECT     — mailto: or https: URI for the push service contact
// =============================================================================

import webpush from 'web-push';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { dirname } from 'path';

declare global {
  // eslint-disable-next-line no-var
  var _hcaAlertInterval: ReturnType<typeof setInterval> | undefined;
}

const vapidPublicKey  = process.env.VAPID_PUBLIC_KEY  ?? '';
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY ?? '';
const vapidSubject    = process.env.VAPID_SUBJECT     ?? 'mailto:admin@example.com';

if (vapidPublicKey && vapidPrivateKey) {
  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
}

// ---------------------------------------------------------------------------
// Subscription persistence
// ---------------------------------------------------------------------------

export interface PushSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** The person whose phone this is, when the subscribing user matched one.
   *  Lets an alert go only to the people it concerns (see sendToAll's filter). */
  personId?: string;
}

const SUBS_FILE = process.env.PUSH_SUBSCRIPTIONS_FILE ?? '/tmp/hca-push-subs.json';

function readSubs(): PushSub[] {
  try {
    if (!existsSync(SUBS_FILE)) return [];
    return JSON.parse(readFileSync(SUBS_FILE, 'utf8')) as PushSub[];
  } catch { return []; }
}

function writeSubs(subs: PushSub[]): void {
  try {
    mkdirSync(dirname(SUBS_FILE), { recursive: true });
    writeFileSync(SUBS_FILE, JSON.stringify(subs, null, 2));
  } catch (e) {
    console.error('[push] failed to write subs file:', e);
  }
}

export function addSubscription(sub: PushSub): void {
  const all = readSubs();
  // A re-sync without a session mustn't forget whose phone this is.
  const personId = sub.personId ?? all.find(s => s.endpoint === sub.endpoint)?.personId;
  const subs = all.filter(s => s.endpoint !== sub.endpoint);
  subs.push({ endpoint: sub.endpoint, keys: sub.keys, ...(personId ? { personId } : {}) });
  writeSubs(subs);
}

export function removeSubscription(endpoint: string): void {
  writeSubs(readSubs().filter(s => s.endpoint !== endpoint));
}

// ---------------------------------------------------------------------------
// Send
// ---------------------------------------------------------------------------

export interface PushPayload {
  title: string;
  body: string;
  /** Tap destination, e.g. "/?screen=leak". The SW turns ?screen= into in-app navigation. */
  url?: string;
  /** Inbox grouping hint — mirrors InAppNotification['category']. */
  category?: string;
  /** Escalates delivery: high urgency to the push service (so it isn't held back
   *  while the phone is idle), and a banner the SW keeps on screen until the user
   *  acts on it. For conditions that damage the house — currently leaks only. */
  urgent?: boolean;
  /** Collapse key for the OS banner. Repeats of the same alert replace the old
   *  banner instead of stacking, while still re-alerting the user. */
  tag?: string;
}

// ---------------------------------------------------------------------------
// Persistent alert tracking — conditions that should re-notify daily until
// the home-control service signals they are resolved (low battery, leak, etc.)
//
// The service includes { alertKey: "low-battery:42" } when firing a persistent
// alert, and { alertKey: "low-battery:42", clear: true } when it is resolved.
//
// PUSH_ALERTS_FILE should point to a persistent path on the server, e.g.
//   /home/administrator/homecontrolapp/push-alerts.json
// ---------------------------------------------------------------------------

export interface ActiveAlert {
  key: string;
  payload: PushPayload;
  firstSent: number;  // unix ms
  lastSent: number;   // unix ms
  /** Per-alert resend window. Absent = the default 24 h. A leak repeats far more
   *  often than a low battery, so the interval belongs to the alert, not the app. */
  resendMs?: number;
  /** Hour (0–23, in PUSH_TZ) of a once-a-day delivery. When set, the alert is never
   *  sent on arrival — the scheduler sends it at this hour each day for as long
   *  as it stands, and `resendMs` is ignored. */
  dailyHour?: number;
}

const ALERTS_FILE = process.env.PUSH_ALERTS_FILE ?? '/tmp/hca-push-alerts.json';

// How often to re-send an unresolved alert (default 24 h, override via env).
const RESEND_MS = (parseInt(process.env.PUSH_ALERT_RESEND_HOURS ?? '24', 10) || 24) * 60 * 60 * 1000;

function readAlerts(): ActiveAlert[] {
  try {
    if (!existsSync(ALERTS_FILE)) return [];
    return JSON.parse(readFileSync(ALERTS_FILE, 'utf8')) as ActiveAlert[];
  } catch { return []; }
}

function writeAlerts(alerts: ActiveAlert[]): void {
  try {
    mkdirSync(dirname(ALERTS_FILE), { recursive: true });
    writeFileSync(ALERTS_FILE, JSON.stringify(alerts, null, 2));
  } catch (e) {
    console.error('[push] failed to write alerts file:', e);
  }
}

/**
 * Returns true if an alert with this key was already sent within the resend window.
 * Use this to skip sendToAll when the state service re-fires on restart.
 */
export function isAlertRateLimited(key: string, resendMs?: number): boolean {
  const existing = readAlerts().find(a => a.key === key);
  if (!existing) return false;
  const window = resendMs ?? existing.resendMs ?? RESEND_MS;
  return Date.now() - existing.lastSent < window;
}

/** Record or update a persistent alert. Pass didSend=false to update the record
 *  without resetting the lastSent timestamp (used when the send was skipped). */
export function setActiveAlert(
  key: string, payload: PushPayload, didSend = true, resendMs?: number, dailyHour?: number,
): void {
  const now = Date.now();
  const alerts = readAlerts();
  const existing = alerts.find(a => a.key === key);
  if (existing) {
    existing.payload = payload;
    if (resendMs !== undefined) existing.resendMs = resendMs;
    if (dailyHour !== undefined) existing.dailyHour = dailyHour;
    if (didSend) existing.lastSent = now;
  } else {
    alerts.push({
      key, payload, firstSent: now, lastSent: didSend ? now : 0,
      ...(resendMs !== undefined ? { resendMs } : {}),
      ...(dailyHour !== undefined ? { dailyHour } : {}),
    });
  }
  writeAlerts(alerts);
  console.log(`[push] active alert ${didSend ? 'sent' : 'recorded (rate-limited)'}: ${key}`);
}

/** Remove a persistent alert — called when the condition is resolved. */
export function clearActiveAlert(key: string): void {
  writeAlerts(readAlerts().filter(a => a.key !== key));
  console.log(`[push] active alert cleared: ${key}`);
}

/** Timezone the daily-delivery hour is read in. The server runs on UTC, which put
 *  an "8 o'clock" digest at 3 am Eastern. */
const PUSH_TZ = process.env.PUSH_TZ || 'America/New_York';

/** The most recent `hour`:00 in PUSH_TZ, at or before `now`. */
function lastDailySlot(hour: number, now: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: PUSH_TZ, hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(now));
  const get = (t: string) => Number(parts.find(p => p.type === t)?.value ?? 0);
  const sinceSlotS = ((get('hour') - hour + 24) % 24) * 3600 + get('minute') * 60 + get('second');
  // Whole seconds only, so the slot lands exactly on the hour. A DST changeover
  // day can be an hour off, which a once-a-day digest can live with.
  return Math.floor(now / 1000) * 1000 - sinceSlotS * 1000;
}

/** Whether an alert is owed a send now. A daily alert is owed one when it
 *  already stood at the latest slot and nothing has gone out since — so one
 *  raised at 3 pm waits for tomorrow morning rather than going out at once. */
function isDue(alert: ActiveAlert, now: number): boolean {
  if (alert.dailyHour !== undefined) {
    const slot = lastDailySlot(alert.dailyHour, now);
    return alert.firstSent <= slot && alert.lastSent < slot;
  }
  return now - alert.lastSent >= (alert.resendMs ?? RESEND_MS);
}

/** Re-send any alert that hasn't been sent within the resend window. */
export async function checkAndResendAlerts(): Promise<void> {
  if (!vapidPublicKey || !vapidPrivateKey) return;
  const now = Date.now();
  const alerts = readAlerts();
  let changed = false;
  for (const alert of alerts) {
    if (isDue(alert, now)) {
      console.log(`[push] re-sending persistent alert: ${alert.key}`);
      await sendToAll(alert.payload);
      alert.lastSent = now;
      changed = true;
    }
  }
  if (changed) writeAlerts(alerts);
}

// Auto-start the hourly scheduler when this module is first loaded.
// globalThis guard prevents duplicate intervals on hot-reloads.
// Also callable on-demand via POST /api/push/alerts/check (for cron jobs).
// Ticks every 10 min rather than hourly: an alert may carry a resend window far
// shorter than an hour (leaks repeat every 30 min), and the scheduler is the
// backstop for when the state service itself has stopped re-firing.
if (!global._hcaAlertInterval) {
  global._hcaAlertInterval = setInterval(() => { void checkAndResendAlerts(); }, 10 * 60 * 1000);
  console.log(`[push] alert scheduler started — resend window: ${RESEND_MS / 3_600_000}h`);
}

export async function sendToAll(
  payload: PushPayload,
  /** Only subscriptions this accepts get the alert; all of them when omitted. */
  filter?: (sub: PushSub) => boolean,
): Promise<void> {
  if (!vapidPublicKey || !vapidPrivateKey) {
    console.warn('[push] VAPID keys not configured — skipping push');
    return;
  }
  const subs = filter ? readSubs().filter(filter) : readSubs();
  if (!subs.length) return;

  const data = JSON.stringify(payload);
  // Urgent alerts ask the push service not to hold delivery while the device is
  // idle, and to keep trying for an hour; routine ones stay cheap on battery.
  const opts = payload.urgent
    ? { urgency: 'high' as const, TTL: 3600 }
    : { urgency: 'normal' as const, TTL: 86400 };
  const results = await Promise.allSettled(
    subs.map(s => webpush.sendNotification(s, data, opts)),
  );

  // Remove subscriptions the push service reports as expired / invalid
  const toRemove: string[] = [];
  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      const err = r.reason as { statusCode?: number };
      if (err?.statusCode === 410 || err?.statusCode === 404) {
        toRemove.push(subs[i].endpoint);
      }
    }
  });
  toRemove.forEach(e => removeSubscription(e));
}
