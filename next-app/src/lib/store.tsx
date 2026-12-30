'use client';

// =============================================================================
// App store — Home Control App
//
// Provides:
//   HCtx         — React context
//   useHC()      — hook to consume the context
//   HCProvider   — wraps the app; holds device state, nav, and user prefs
//
// Device state (st / setD):
//   Flat map keyed by device id, mutated by shallow-merged patches.
//   Seeded from real config (scene rooms, light scenes, fans) for instant render,
//   then replaced by GET /state on mount. SSE /stream patches keep it live.
//   setD is optimistic (also POSTs to /command); /stream is authoritative.
//
// User prefs (prefs / setPrefs):
//   theme, accent, radius, density, font, tabs → persisted to localStorage.
//   Separate from device state — never routed through the home-control service.
//
// Nav (go / back / stack):
//   Tab slots reset the nav stack; secondary screens push onto it.
// =============================================================================

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { SECTIONS, MAX_TABS, isTabSlot } from '@/lib/sections';
import type { SectionDef } from '@/lib/sections';
import type { StateMap, StatePatch } from '@/types/state';
import { type UserPrefs, DEFAULT_PREFS, type AppConfig, type NotificationPrefs, DEFAULT_NOTIF_PREFS, type InAppNotification, type RemoteButton } from '@/types/config';
import { fetchState, postCommand, connectSSE } from '@/lib/state-client';

// ---------------------------------------------------------------------------
// Context value shape
// ---------------------------------------------------------------------------

export interface HCContextValue {
  /** Flat device state map. */
  st: StateMap;
  /** Shallow-merge a patch into one device's state.
   *  `lockMs` overrides how long the optimistic value survives an unconfirming
   *  stream — raise it for anything the hardware takes its time over. */
  setD: (id: string, patch: StatePatch, lockMs?: number) => void;
  /** Navigate to a screen. Tab slots reset the stack; others push. */
  go: (id: string) => void;
  /** Pop the nav stack. */
  back: () => void;
  /** Current nav stack. Last item is the visible screen. */
  stack: string[];
  /** User preferences (theme, tabs, accent, …). */
  prefs: UserPrefs;
  /** Update one or more user preferences (persisted to localStorage). */
  setPrefs: (patch: Partial<UserPrefs>) => void;
  /** Section registry. */
  sections: Record<string, SectionDef>;
  /** Max number of user-chosen tab slots. */
  maxTabs: typeof MAX_TABS;
  /** Ref to the overlay host div (portal target for bottom sheets). */
  overlayRef: React.RefObject<HTMLDivElement>;
  /** App catalog config (devices, scenes, rooms, etc.). */
  config: AppConfig;
  /** Press a Harmony remote button on a device node.
   *
   *  Deliberately not setD: an IR button is momentary. There is no state to
   *  apply optimistically and nothing for the stream to confirm, so taking the
   *  command lock would suppress that device's real patches until the 10 s
   *  deadline expired. Fire and forget. */
  pressRemote: (deviceId: string, button: RemoteButton) => void;
  /** In-app notification inbox. */
  notifications: InAppNotification[];
  /** Number of unread notifications. */
  unreadCount: number;
  /** Add a new notification to the inbox. */
  addNotification: (n: Pick<InAppNotification, 'title' | 'body' | 'category' | 'screen'>) => void;
  /** Delete a notification by id. */
  deleteNotification: (id: string) => void;
  /** Mark a single notification as read. */
  markRead: (id: string) => void;
  /** Mark all notifications as read. */
  markAllRead: () => void;
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

const HCtx = createContext<HCContextValue | null>(null);

export function useHC(): HCContextValue {
  const ctx = useContext(HCtx);
  if (!ctx) throw new Error('useHC must be used inside HCProvider');
  return ctx;
}

// ---------------------------------------------------------------------------
// Prefs — localStorage persistence
// ---------------------------------------------------------------------------

const PREFS_KEY   = 'hca:prefs';
const FAVS_KEY    = 'hca:favs';
const SCENES_KEY  = 'hca:scenes';

function loadPrefs(): UserPrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const saved = { ...DEFAULT_PREFS, ...JSON.parse(raw) } as UserPrefs;
    // Ensure Home is always first — guard against old saved prefs that predate this rule
    if (!saved.tabs.includes('home')) saved.tabs = ['home', ...saved.tabs];
    else if (saved.tabs[0] !== 'home') saved.tabs = ['home', ...saved.tabs.filter(t => t !== 'home')];
    return saved;
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(prefs: UserPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // storage quota exceeded — ignore
  }
}

function loadFavs(): string[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(FAVS_KEY);
    return raw ? (JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}

const NOTIF_KEY = 'hca:notifications';

export function loadNotifPrefs(): NotificationPrefs {
  if (typeof window === 'undefined') return DEFAULT_NOTIF_PREFS;
  try {
    const raw = localStorage.getItem(NOTIF_KEY);
    if (!raw) return DEFAULT_NOTIF_PREFS;
    return { ...DEFAULT_NOTIF_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_NOTIF_PREFS;
  }
}

export function saveNotifPrefs(prefs: NotificationPrefs): void {
  try {
    localStorage.setItem(NOTIF_KEY, JSON.stringify(prefs));
  } catch {
    // storage quota exceeded — ignore
  }
}

// ---------------------------------------------------------------------------
// In-app notification inbox — localStorage persistence
// ---------------------------------------------------------------------------

const INBOX_KEY = 'hca:inbox';
const INBOX_SEEDED_KEY = 'hca:inbox-seeded';

function makeNotifId(): string {
  return `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function saveNotifications(list: InAppNotification[]): void {
  try { localStorage.setItem(INBOX_KEY, JSON.stringify(list)); } catch { /* quota */ }
}

/** Prepend incoming notifications, dropping any older row that shares a `tag`.
 *  A leak re-notifies every 30 minutes until it is dealt with; without this the
 *  inbox would collect one row per repeat and the unread count would climb even
 *  though it is all the same unresolved condition. */
function mergeNotifications(
  prev: InAppNotification[],
  incoming: InAppNotification[],
): InAppNotification[] {
  const ids  = new Set(prev.map(n => n.id));
  const fresh = incoming.filter(n => !ids.has(n.id));
  if (!fresh.length) return prev;
  const tags = new Set(fresh.map(n => n.tag).filter(Boolean));
  const kept = tags.size ? prev.filter(n => !n.tag || !tags.has(n.tag)) : prev;
  return [...fresh, ...kept];
}

// Shared with the service worker — keep the version and store names in sync with sw.js.
const SW_IDB_NAME = 'hca-sw';
const SW_IDB_VERSION = 2;

function openSwIdb(): IDBOpenDBRequest {
  const open = indexedDB.open(SW_IDB_NAME, SW_IDB_VERSION);
  open.onupgradeneeded = () => {
    const db = open.result;
    if (!db.objectStoreNames.contains('inbox')) db.createObjectStore('inbox', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('meta'))  db.createObjectStore('meta',  { keyPath: 'k' });
  };
  return open;
}

/** Publish the authoritative unread count to the SW, which increments it for
 *  pushes that arrive while the app is closed. Without this the SW would count
 *  undismissed OS banners instead, and the two badges would disagree. */
function saveSwUnread(n: number): void {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return;
  try {
    const open = openSwIdb();
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ k: 'unread', v: n });
      tx.oncomplete = () => db.close();
      tx.onerror    = () => db.close();
    };
  } catch { /* private mode / blocked */ }
}

/** Write the inbox's unread count to both the SW's shared counter and the
 *  home-screen icon badge. The inbox is the single source of truth for both, so
 *  they always move together. */
function applyBadge(unread: number): void {
  saveSwUnread(unread);
  if (typeof navigator === 'undefined' || !('setAppBadge' in navigator)) return;
  const nav = navigator as Navigator & { setAppBadge(n?: number): Promise<void>; clearAppBadge(): Promise<void> };
  if (unread > 0) nav.setAppBadge(unread).catch(() => {});
  else nav.clearAppBadge().catch(() => {});
}

// Reads and clears any push notifications the SW stored in IndexedDB while the app was closed.
async function drainSwInbox(): Promise<InAppNotification[]> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return [];
  return new Promise((resolve) => {
    const open = openSwIdb();
    open.onsuccess = () => {
      const db = open.result;
      const items: InAppNotification[] = [];
      const tx = db.transaction('inbox', 'readwrite');
      const req = tx.objectStore('inbox').openCursor();
      req.onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (cursor) { items.push(cursor.value as InAppNotification); cursor.delete(); cursor.continue(); }
      };
      tx.oncomplete = () => { db.close(); resolve(items); };
      tx.onerror    = () => { db.close(); resolve([]); };
    };
    open.onerror = () => resolve([]);
  });
}

function loadNotifications(): InAppNotification[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(INBOX_KEY);
    if (raw) return JSON.parse(raw) as InAppNotification[];
    // Seed a few example notifications on first load.
    if (!localStorage.getItem(INBOX_SEEDED_KEY)) {
      const now = Date.now();
      const seeds: InAppNotification[] = [
        { id: makeNotifId(), title: 'Front Door Unlocked', body: 'The front door was unlocked at 8:32 AM.', timestamp: now - 3_600_000, read: false, category: 'doors' },
        { id: makeNotifId(), title: 'Motion Detected', body: 'Motion detected in the Backyard at 7:15 AM.', timestamp: now - 7_200_000, read: true, category: 'motion' },
        { id: makeNotifId(), title: 'House Mode Changed', body: 'House transitioned to Morning mode.', timestamp: now - 14_400_000, read: true, category: 'houseMode' },
      ];
      localStorage.setItem(INBOX_SEEDED_KEY, '1');
      saveNotifications(seeds);
      return seeds;
    }
    return [];
  } catch { return []; }
}


function saveFavs(ids: string[]): void {
  try {
    localStorage.setItem(FAVS_KEY, JSON.stringify(ids));
  } catch {
    // storage quota exceeded — ignore
  }
}

function loadScenes(): string[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SCENES_KEY);
    return raw ? (JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}

function saveScenes(ids: string[]): void {
  try {
    localStorage.setItem(SCENES_KEY, JSON.stringify(ids));
  } catch {
    // storage quota exceeded — ignore
  }
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

/** Kept by this app, not the device service. */
const USER_KEYS = new Set(['_favs', '_scenes', '_global']);

export function HCProvider({ children, config }: { children: React.ReactNode; config: AppConfig }) {
  const [st, setSt] = useState<StateMap>(() => {
    const seed: StateMap = {};
    const savedFavs = loadFavs();
    seed['_favs']   = { ids: savedFavs ?? [...config.favorites] };
    const savedScenes = loadScenes();
    seed['_scenes'] = { ids: savedScenes ?? [...config.sceneDefault] };
    seed['_global'] = { timeOfDay: 'Morning', weather: 'Clear' };
    for (const r of config.sceneRooms) {
      seed[`auto:${r.id}`] = {
        automated: true, motion: false, doorOpen: false,
        manual: false, nightDim: false, intensity: 50,
      };
      if (r.steps) seed[r.id] = { value: 0 };
    }
    for (const r of config.lightSceneRooms) seed[r.id] = { on: false };
    for (const f of config.fans) seed[f.id] = { on: false, speed: 0 };
    for (const o of config.outdoorsPool) seed[o.id] = { on: false };
    // poolValves: positions are tracked in local component state (momentary relays
    // return to off after pulsing the actuator, so SSE state ≠ valve position)
    for (const o of config.outdoorsBackyard) seed[o.id] = { on: false };
    seed['pool'] = {
      pumpOn: false, pumpSpeed: 65,
      heaterOn: false, heaterRunning: false,
      poolTemp: 0, heaterTarget: 82,
      ph: 7.4, phTarget: 7.4,
      chlorinatorOn: false, orpSet: 700, orpNow: 650,
      saltPPM: 3200,
      pumpSchedules: [], heaterSchedules: [],
    };
    return seed;
  });
  // Command-lock map: device id → { target patch, deadline }.
  // SSE patches for a locked device are suppressed until the stream confirms the
  // commanded fields have reached their target values (value-based settlement),
  // or until the deadline passes (safety fallback for failed/lost commands).
  const pendingUntil = useRef<Map<string, { target: Record<string, unknown>; deadline: number }>>(new Map());
  // Mirror of current st — updated synchronously so the SSE onPatch handler can
  // read the current store state without triggering a re-render.
  const stRef = useRef<StateMap>({} as StateMap);

  const [stack, setStack] = useState<string[]>(['home']);
  // Initialize with DEFAULT_PREFS so server and client render identically.
  // Hydrate from localStorage after mount to avoid SSR/client mismatch.
  const [prefs, setPrefsState] = useState<UserPrefs>(DEFAULT_PREFS);
  const [notifications, setNotifications] = useState<InAppNotification[]>(loadNotifications);
  const overlayRef = useRef<HTMLDivElement>(null);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounced server sync — reads from localStorage (always up-to-date by call time).
  const schedulePrefsSync = useCallback(() => {
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      const savedPrefs = loadPrefs();
      const savedFavs = loadFavs() ?? [];
      const savedScenes = loadScenes() ?? [];
      fetch('/api/prefs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefs: savedPrefs, favs: savedFavs, scenes: savedScenes }),
      }).catch(() => {});
    }, 1500);
  }, []);

  // Keep stRef in sync so SSE onPatch can read current state without closure staleness.
  useEffect(() => { stRef.current = st; }, [st]);

  // Load saved prefs after hydration (must not run on server)
  useEffect(() => { setPrefsState(loadPrefs()); }, []);

  // Hydrate from server after mount — server wins over localStorage for cross-device sync
  useEffect(() => {
    fetch('/api/prefs')
      .then(r => r.ok ? r.json() : null)
      .then((data: { prefs?: Partial<UserPrefs>; favs?: string[]; scenes?: string[] } | null) => {
        if (!data) return;
        if (data.prefs && typeof data.prefs === 'object') {
          const merged = { ...DEFAULT_PREFS, ...data.prefs } as UserPrefs;
          if (!merged.tabs.includes('home')) merged.tabs = ['home', ...merged.tabs];
          else if (merged.tabs[0] !== 'home') merged.tabs = ['home', ...merged.tabs.filter(t => t !== 'home')];
          setPrefsState(merged);
          savePrefs(merged);
        }
        if (Array.isArray(data.favs)) {
          const favIds = data.favs as string[];
          setSt(prev => ({ ...prev, _favs: { ids: favIds } } as StateMap));
          saveFavs(favIds);
        }
        if (Array.isArray(data.scenes)) {
          const sceneIds = data.scenes as string[];
          setSt(prev => ({ ...prev, _scenes: { ids: sceneIds } } as StateMap));
          saveScenes(sceneIds);
        }
      })
      .catch(() => {});
  }, []);

  // Apply theme attribute to #hca-root whenever theme pref changes.
  // 'system' follows the OS preference and re-applies when it changes.
  useEffect(() => {
    const root = document.getElementById('hca-root');
    if (!root) return;
    if (prefs.theme !== 'system') {
      root.setAttribute('data-theme', prefs.theme);
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => root.setAttribute('data-theme', mq.matches ? 'dark' : 'light');
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [prefs.theme]);

  // Apply dynamic CSS vars for user-tunable tokens
  useEffect(() => {
    const root = document.getElementById('hca-root');
    if (!root) return;
    root.style.setProperty('--accent', prefs.accent);
    root.style.setProperty('--radius', `${prefs.radius}px`);
    const pad = { compact: 13, regular: 16, comfy: 20 }[prefs.density];
    root.style.setProperty('--card-pad', `${pad}px`);
    const font =
      prefs.font === 'rounded'
        ? 'ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif'
        : '-apple-system, system-ui, "Segoe UI", sans-serif';
    root.style.setProperty('--font', font);
  }, [prefs.accent, prefs.radius, prefs.density, prefs.font]);

  // ── SSE connection + /state re-seed on mount / reconnect ──────────────────
  useEffect(() => {
    let alive = true;

    // Seed from /state on mount (replaces config-seeded defaults after first render).
    function reseed() {
      fetchState().then((live) => {
        if (!alive) return;
        setSt((prev) => {
          // Preserve user-owned and automation keys; overwrite device-control keys from server.
          // auto:* keys are not managed by the device service (see setD comment below).
          const preserved: StateMap = {
            '_favs':   prev['_favs'],
            '_scenes': prev['_scenes'],
            '_global': prev['_global'],
          };
          for (const [k, v] of Object.entries(prev)) {
            if (k.startsWith('auto:')) preserved[k] = v;
          }
          // Light scene room IDs are plain WP numbers not in the mock service —
          // preserve them so favoured scene tiles survive reseeds.
          for (const r of config.lightSceneRooms) {
            if (r.id in prev && !(r.id in live)) preserved[r.id] = prev[r.id];
          }
          // Fan IDs: preserve current state (optimistic or live) when the
          // service snapshot doesn't include them (ID not yet mapped in WP).
          for (const f of config.fans) {
            if (f.id in prev && !(f.id in live)) preserved[f.id] = prev[f.id];
          }
          // Scene room step variables: preserve when not in live snapshot.
          for (const r of config.sceneRooms) {
            if (r.steps && r.id in prev && !(r.id in live)) preserved[r.id] = prev[r.id];
          }
          // Outdoor pool toggle IDs (270, 271, 272 / eisy4/var/*): preserve when
          // absent from live snapshot — eisy4 variables can be missing from a
          // snapshot if the EISY 4 poll hasn't completed yet, which would drop
          // the tiles from the DOM entirely since the tile guards with `if (!s)`.
          for (const o of config.outdoorsPool) {
            if (o.id in prev && !(o.id in live)) preserved[o.id] = prev[o.id];
          }
          // Pool hardware variable IDs: preserve so readings don't revert to
          // seed/default when a reseed races the state snapshot.
          for (const id of [
            config.poolNodeId, config.poolPumpNodeId, config.poolPumpSpeedId,
            config.poolHeaterId, config.poolHeaterSetpointId, config.poolChlorinatorId,
            config.poolHeaterFiringId, config.poolPhId, config.poolOrpId,
            config.poolSaltLevelId, config.poolSaltLevelAvgId,
          ]) {
            if (id && id in prev && !(id in live)) preserved[id] = prev[id];
          }
          // Strip user-owned keys from live state — they must never overwrite preserved values.
          // By name: the service's own '_' keys (_alarm, _zone/<n>, _panel, _health) must
          // get through, as the stream only repeats them when they change.
          const deviceState = Object.fromEntries(
            Object.entries(live).filter(([k]) => !USER_KEYS.has(k) && !k.startsWith('auto:')),
          );
          // Overlay pending optimistic values so a reconnect-triggered reseed doesn't
          // revert in-flight commands before the EISY has confirmed them.
          for (const [lockedId, { target }] of pendingUntil.current) {
            if (lockedId in deviceState) {
              deviceState[lockedId] = {
                ...(deviceState[lockedId] as Record<string, unknown>),
                ...target,
              };
            }
          }
          // Pool state is managed by OmniLogic (not the ISY state service).
          // Always carry forward from prev — placed AFTER deviceState so it wins the spread.
          const poolState = prev['pool'];
          return { ...preserved, ...deviceState, ...(poolState ? { pool: poolState } : {}) };
        });
      }).catch(() => {
        // Service unreachable — keep using seed state.
      });
    }

    reseed();

    const stream = connectSSE(
      // onPatch — value-based command lock.
      // After setD sends a command, the device is locked to the optimistic value
      // until the stream confirms ALL commanded fields have reached their targets.
      // This prevents intermediate EISY ramp/execution values from triggering
      // re-commands (the feedback oscillation problem with variable-backed controls).
      // A 10 s deadline releases the lock if the EISY never confirms (lost command).
      (id, patch) => {
        const pending = pendingUntil.current.get(id);
        if (pending) {
          if (Date.now() > pending.deadline) {
            // Safety timeout — release lock regardless of value.
            pendingUntil.current.delete(id);
          } else {
            // Check whether every commanded field has reached its target value.
            // A field can settle either by appearing in this patch with the right value,
            // OR by already being at the target in the current store state (i.e. it was
            // already there before the command so the EISY delta won't include it).
            const current = stRef.current[id] as Record<string, unknown> | undefined;
            const settled = Object.entries(pending.target).every(([k, v]) =>
              patch[k] !== undefined ? patch[k] === v : current?.[k] === v,
            );
            if (settled) {
              pendingUntil.current.delete(id);
              // Fall through — apply the confirmed patch below.
            } else {
              return; // Suppress intermediate value — keep optimistic state.
            }
          }
        }
        setSt((prev) => ({
          ...prev,
          [id]: { ...(prev[id] ?? {}), ...patch } as StateMap[string],
        }));
      },
      // onReseed — called by connectSSE before it reconnects
      reseed,
    );

    // Coming back to the app is the moment its state is most likely to be wrong:
    // a suspended PWA loses its stream without an error, so what's on screen is
    // frozen at the moment it was backgrounded. Reseed and re-check the stream on
    // every resume — visibilitychange for a tab, pageshow for a bfcache restore,
    // online for a network that dropped underneath it.
    const onResume = () => {
      if (document.visibilityState === 'visible') stream.revalidate();
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('pageshow', onResume);
    window.addEventListener('online', onResume);
    window.addEventListener('focus', onResume);

    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('pageshow', onResume);
      window.removeEventListener('online', onResume);
      window.removeEventListener('focus', onResume);
      stream.close();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // intentionally run once on mount

  // Mirror of the inbox, readable from event handlers that must not re-subscribe
  // every time a notification arrives.
  const notifsRef = useRef<InAppNotification[]>(notifications);
  useEffect(() => { notifsRef.current = notifications; }, [notifications]);

  // Pull anything the SW parked in IndexedDB into the inbox, and reconcile the
  // badge if there was nothing new to pull.
  const syncSwInbox = useCallback(async () => {
    const pending = await drainSwInbox();
    const ids = new Set(notifsRef.current.map(n => n.id));
    const fresh = pending.filter(n => !ids.has(n.id));
    if (fresh.length) {
      // The badge follows from the unread count changing — see the effect below.
      setNotifications(prev => {
        const next = mergeNotifications(prev, fresh);
        saveNotifications(next);
        return next;
      });
      return;
    }
    // Nothing new. The badge can still be stale — the SW increments its own
    // counter for every push, so a push whose entry we already hold (or that we
    // read and then dismissed) leaves the icon showing a count the inbox
    // disagrees with. Re-assert the inbox's count as the truth.
    applyBadge(notifsRef.current.filter(n => !n.read).length);
  }, []);

  // Sync push notifications into the inbox:
  // 1. Drain any notifications the SW stored in IndexedDB while the app was away.
  // 2. While the app is open, listen for real-time postMessage from the SW.
  //
  // The drain has to run on every foreground, not just on mount. An installed
  // PWA is resumed rather than remounted, and a postMessage aimed at a frozen or
  // discarded client is dropped on the floor — so a mount-only drain strands the
  // entry in IndexedDB with the badge already counting it.
  useEffect(() => {
    syncSwInbox();

    const onSwMessage = (e: MessageEvent) => {
      if (e.data?.type !== 'hca-push-notif') return;
      const notif = e.data.notif as InAppNotification;
      setNotifications(prev => {
        const next = mergeNotifications(prev, [notif]);
        if (next === prev) return prev;
        saveNotifications(next);
        return next;
      });
    };
    const onForeground = () => { if (document.visibilityState === 'visible') syncSwInbox(); };

    navigator.serviceWorker?.addEventListener('message', onSwMessage);
    document.addEventListener('visibilitychange', onForeground);
    window.addEventListener('pageshow', onForeground);
    return () => {
      navigator.serviceWorker?.removeEventListener('message', onSwMessage);
      document.removeEventListener('visibilitychange', onForeground);
      window.removeEventListener('pageshow', onForeground);
    };
  }, [syncSwInbox]);

  const unreadCount = notifications.filter(n => !n.read).length;

  // Update PWA home-screen badge whenever unread count changes. The inbox is the
  // single source of truth for the badge — mirror it to the SW so a push arriving
  // while the app is closed increments from the correct base.
  useEffect(() => { applyBadge(unreadCount); }, [unreadCount]);

  const addNotification = useCallback((n: Pick<InAppNotification, 'title' | 'body' | 'category' | 'screen'>) => {
    const notif: InAppNotification = { id: makeNotifId(), ...n, timestamp: Date.now(), read: false };
    setNotifications(prev => { const next = [notif, ...prev]; saveNotifications(next); return next; });
  }, []);

  const deleteNotification = useCallback((id: string) => {
    setNotifications(prev => { const next = prev.filter(n => n.id !== id); saveNotifications(next); return next; });
  }, []);

  const markRead = useCallback((id: string) => {
    setNotifications(prev => {
      if (prev.find(n => n.id === id)?.read) return prev;
      const next = prev.map(n => n.id === id ? { ...n, read: true } : n);
      saveNotifications(next);
      return next;
    });
  }, []);

  const markAllRead = useCallback(() => {
    setNotifications(prev => {
      if (prev.every(n => n.read)) return prev;
      const next = prev.map(n => ({ ...n, read: true }));
      saveNotifications(next);
      return next;
    });
  }, []);

  /**
   * Optimistically apply a patch to local state and POST it to /command
   * for device-control keys (everything except _*, person:*, auto:* which
   * are user-prefs / presence / automation — not routed through the service).
   */
  const setD = useCallback((id: string, patch: StatePatch, lockMs = 10_000) => {
    setSt((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? {}), ...patch } as StateMap[string],
    }));
    if (id === '_favs' && 'ids' in patch) {
      saveFavs(patch.ids as string[]);
      schedulePrefsSync();
    }
    if (id === '_scenes' && 'ids' in patch) {
      saveScenes(patch.ids as string[]);
      schedulePrefsSync();
    }
    const isDeviceControl =
      !id.startsWith('_') &&
      !id.startsWith('auto:');
    if (isDeviceControl) {
      postCommand(id, patch as Record<string, unknown>);
      // Lock this device until the stream confirms the commanded values have
      // settled, or `lockMs` elapses (safety fallback for lost/failed commands).
      // Each new setD call overwrites the previous target so rapid re-commands
      // always track the latest intent.
      pendingUntil.current.set(id, {
        target: patch as Record<string, unknown>,
        deadline: Date.now() + lockMs,
      });
    }
  }, [schedulePrefsSync]);

  const pressRemote = useCallback((deviceId: string, button: RemoteButton) => {
    postCommand(deviceId, { button }, 'button');
  }, []);

  const go = useCallback(
    (id: string) => {
      setStack((prev) => {
        if (prev[prev.length - 1] === id) return prev;
        if (isTabSlot(id, prefs.tabs)) return [id];
        return [...prev, id];
      });
    },
    [prefs.tabs],
  );

  const back = useCallback(
    () => setStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev)),
    [],
  );

  const setPrefs = useCallback((patch: Partial<UserPrefs>) => {
    setPrefsState((prev) => {
      const next = { ...prev, ...patch };
      savePrefs(next);
      schedulePrefsSync();
      return next;
    });
  }, [schedulePrefsSync]);

  const value: HCContextValue = {
    st,
    setD,
    pressRemote,
    go,
    back,
    stack,
    prefs,
    setPrefs,
    sections: SECTIONS,
    maxTabs: MAX_TABS,
    overlayRef,
    config,
    notifications,
    unreadCount,
    addNotification,
    deleteNotification,
    markRead,
    markAllRead,
  };

  return <HCtx.Provider value={value}>{children}</HCtx.Provider>;
}
