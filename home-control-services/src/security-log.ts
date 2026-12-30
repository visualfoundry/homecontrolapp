// =============================================================================
// Security log — what happened at the house, newest last, for the Security page
//
// Fed by the state store's changes, so it records what the house did rather than
// what anyone asked for. Stores ids and raw values only: names belong to WP (and
// the EISY, for alarm zones), and the app puts them in when it shows the log.
//
// A JSON-lines file in the home directory, not the project folder: it says when
// the house is empty, and Apache serves the project folder to the LAN.
// =============================================================================

import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type LogKind = 'security' | 'panel' | 'alarm' | 'fire' | 'cause' | 'zone' | 'door' | 'lock' | 'person' | 'mode';

export interface LogEntry {
  at: number;
  kind: LogKind;
  /** State id of what changed. */
  id: string;
  /** Its new value. */
  value: boolean | number | string | null;
  /** Who or what asked for it, when it came through this service. */
  by?: string;
}

const DAY = 24 * 60 * 60_000;
/** Zones can open dozens of times a day, so they are kept for less long. */
const KEEP_MS = 60 * DAY;
const KEEP_ZONE_MS = 14 * DAY;
/** How long a request may take to show up as a change it can be credited with. */
const CREDIT_MS = 90_000;

export function prune(entries: LogEntry[], now: number): LogEntry[] {
  return entries.filter(e => now - e.at < (e.kind === 'zone' ? KEEP_ZONE_MS : KEEP_MS));
}

export function parseLog(text: string): LogEntry[] {
  return text.split('\n').flatMap(line => {
    try {
      const e = JSON.parse(line) as LogEntry;
      return typeof e.at === 'number' && typeof e.kind === 'string' && typeof e.id === 'string' ? [e] : [];
    } catch { return []; }   // blank, or cut short by a crash
  });
}

export class SecurityLog {
  private entries: LogEntry[] = [];
  private credits = new Map<string, { by: string; at: number }>();
  private prunedAt = 0;
  private file: string;

  constructor(file = process.env.SECURITY_LOG_FILE ?? join(homedir(), '.hca-security-log.jsonl')) {
    this.file = file;
    try { this.entries = parseLog(readFileSync(file, 'utf8')); } catch { /* first run */ }
    this.compact(Date.now());
  }

  /** Remember who asked, so the change that follows can say so. */
  credit(id: string, by: string, now = Date.now()): void {
    this.credits.set(id, { by, at: now });
  }

  add(kind: LogKind, id: string, value: LogEntry['value'], now = Date.now()): void {
    // The panel's mode shares House Security's id and often moves first; the
    // name belongs on the switch somebody used.
    const credit = kind === 'panel' ? undefined : this.credits.get(id);
    if (credit) this.credits.delete(id);
    const entry: LogEntry = {
      at: now, kind, id, value,
      ...(credit && now - credit.at < CREDIT_MS ? { by: credit.by } : {}),
    };
    this.entries.push(entry);
    try {
      appendFileSync(this.file, JSON.stringify(entry) + '\n', { mode: 0o600 });
    } catch (err) {
      console.warn('[security-log] write failed:', err instanceof Error ? err.message : err);
    }
    if (now - this.prunedAt > DAY) this.compact(now);
  }

  /** Newest first. */
  recent(limit: number, kinds?: Set<string>): LogEntry[] {
    const out: LogEntry[] = [];
    for (let i = this.entries.length - 1; i >= 0 && out.length < limit; i--) {
      if (!kinds || kinds.has(this.entries[i].kind)) out.push(this.entries[i]);
    }
    return out;
  }

  private compact(now: number): void {
    this.prunedAt = now;
    const kept = prune(this.entries, now);
    if (kept.length === this.entries.length) return;
    this.entries = kept;
    try {
      writeFileSync(this.file + '.tmp', kept.map(e => JSON.stringify(e) + '\n').join(''), { mode: 0o600 });
      renameSync(this.file + '.tmp', this.file);
    } catch (err) {
      console.warn('[security-log] compact failed:', err instanceof Error ? err.message : err);
    }
  }
}
