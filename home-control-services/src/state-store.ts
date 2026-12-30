// =============================================================================
// State store — in-memory device state cache + SSE fan-out
//
// applyPatch(id, patch): shallow-merge a patch into one device's state.
//   - Only emits an SSE event when a value actually changes.
//   - First insertion (no prior state) always emits.
//
// subscribe(handler): register a callback that receives raw SSE chunks.
//   Returns an unsubscribe function.
//
// getSnapshot(): returns the full flat state map (all devices).
// =============================================================================

type StatePatch = Record<string, unknown>;
type SseHandler = (chunk: string) => void;
/** `before` is the state ahead of the change. Never called for a field's first
 *  reading, so a restart is not mistaken for something happening. */
type ChangeHandler = (id: string, delta: StatePatch, before: StatePatch) => void;

const state: Record<string, StatePatch> = {};
const subscribers = new Set<SseHandler>();
const watchers = new Set<ChangeHandler>();

/** Be told of every change to a value that was already known. */
export function watchChanges(handler: ChangeHandler): void {
  watchers.add(handler);
}

// ---------------------------------------------------------------------------
// Patch + emit
// ---------------------------------------------------------------------------

export function applyPatch(id: string, patch: StatePatch): void {
  const current = state[id];

  // Determine which fields actually changed
  const delta: StatePatch = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!current || current[k] !== v) delta[k] = v;
  }
  if (Object.keys(delta).length === 0) return;

  state[id] = current ? { ...current, ...delta } : { ...patch };

  const event =
    'event: patch\n' +
    `data: ${JSON.stringify({ id, patch: delta, ts: new Date().toISOString() })}\n\n`;

  for (const handler of subscribers) {
    try {
      handler(event);
    } catch {
      subscribers.delete(handler);
    }
  }

  // Only fields that already had a value: records fill in over several patches.
  const known = Object.fromEntries(Object.entries(delta).filter(([k]) => current?.[k] !== undefined));
  if (!current || Object.keys(known).length === 0) return;
  for (const watcher of watchers) {
    try { watcher(id, known, current); }
    catch (err) { console.warn('[state] watcher failed:', err instanceof Error ? err.message : err); }
  }
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export function getSnapshot(): Record<string, unknown> {
  return { ...state, ts: new Date().toISOString() };
}

// ---------------------------------------------------------------------------
// Subscribe / unsubscribe
// ---------------------------------------------------------------------------

export function subscribe(handler: SseHandler): () => void {
  subscribers.add(handler);
  return () => subscribers.delete(handler);
}
