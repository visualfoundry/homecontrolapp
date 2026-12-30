// =============================================================================
// State model types — Home Control App
// Source of truth: .claude/state-contract.md
//
// One interface per device class. The flat StateMap is keyed by device id.
// Non-device keys (_favs, _global, person:*, auto:*) are typed separately.
// =============================================================================

// ---------------------------------------------------------------------------
// Device classes
// ---------------------------------------------------------------------------

export interface LightState {
  on: boolean;
  level: number; // 0–100
}

export interface LockState {
  locked: boolean;
}

export interface ContactSensorState {
  open: boolean;
  lowBattery?: boolean;
}

export interface ThermostatState {
  temp: number;
  mode: 'heat' | 'cool' | 'auto' | 'off';
  lo: number;
  hi: number;
  running?: 'idle' | 'heating' | 'cooling' | 'fan';
}

export interface SpeakerState {
  on: boolean;
  vol: number; // 0–100
}

export interface FanState {
  on: boolean;
  speed: 0 | 1 | 2 | 3; // Off / Low / Med / High
}

export interface IrrigationProgramState {
  on: boolean;
}

export interface IrrigationZoneState {
  mins: number;
}

export interface LeakSensorState {
  wet: boolean;
  lowBattery?: boolean;
}

export interface MotionSensorState {
  motion: boolean;
  lowBattery?: boolean;
}

/** A Zigbee presence space (`zigbee/space/<key>`): occupied while any of its
 *  sensors sees someone. `presence` is absent until the space is decided. */
export interface PresenceSpaceState {
  name: string;
  /** IEEE addresses; each sensor's own state is at `zigbee/<ieee>`. */
  sensors: string[];
  presence?: boolean;
}

/** One Zigbee presence sensor (`zigbee/<ieee>`). */
export interface PresenceSensorState {
  /** Zigbee2MQTT friendly name. */
  name?: string;
  presence?: boolean;
  linkquality?: number;
}

// Each pool valve sub-node (open/close relay) is a plain toggle device.
export type PoolValveNodeState = { on: boolean };

export interface OutdoorState {
  on: boolean;
  level?: number; // only for dimmable outdoor (ob-pergola-l)
}

export interface FlagState {
  on: boolean;
  /** House Security only: the alarm panel's arm mode (Away, Stay…), null when disarmed. */
  armMode?: string | null;
}

/**
 * Service health, published by the state service under `_health`.
 *
 * Flat by necessity, not by preference — the service's patch store compares
 * fields with `!==`, so a nested object would read as changed on every cycle.
 */
export interface HealthState {
  /** Comma-joined EISY indexes with no complete sweep inside the stale window. */
  staleEisys: string;
  degraded: boolean;
  /** Seconds since the worst-affected EISY last answered. */
  staleSeconds: number;
  /** Most recent command the EISY refused — state id, reason, ISO timestamp.
   *  Empty strings when there is nothing outstanding. */
  cmdErrTarget: string;
  cmdErrReason: string;
  cmdErrAt: string;
}

/** The alarm panel, published by the state service under `_alarm`. */
export interface AlarmState {
  /** The siren is sounding. */
  alarm: boolean;
  /** The panel's own fire flag. */
  fire: boolean;
  /** What set it off, as a sentence, when the panel says. */
  cause: string | null;
}

/** The latest alarm, published as `_alarm_last`. */
export interface LastAlarmState { at: number; cause: string | null }

export type ZoneType = 'door' | 'window' | 'motion' | 'glass' | 'smoke' | 'heat' | 'detector' | 'power';

/** One alarm-panel zone, published as `_zone/<n>`. */
export interface ZoneState {
  /** Faulted: open for a door, movement for a motion sensor, and so on. */
  open: boolean;
  /** What kind of sensor it is, or null for one not on the panel's list. */
  type: ZoneType | null;
  bypassed: boolean;
  /** Its name, or null when it has none beyond its number. */
  name: string | null;
  /** When it last opened or closed; null if not in the last few days. */
  since: number | null;
}

/** The alarm panel's own condition, published as `_panel`. */
export interface PanelState {
  /** What it says is wrong with itself, or null. */
  trouble: string | null;
}

/** One line of the Security page's activity list. */
export interface SecurityEvent {
  at: number;
  text: string;
  tone: 'good' | 'warn' | 'bad' | 'idle';
  icon: 'shield' | 'bell' | 'home' | 'person' | 'away' | 'door' | 'doorOpen' | 'lock' | 'unlock'
    | 'motion' | 'bolt';
  /** Who or what did it, when known. */
  by?: string;
}

/** A Harmony hub node. `activity` is the index it is running (0 = Power Off),
 *  which is what `on` is derived from on both sides of the wire. */
export interface HarmonyHubState {
  on: boolean;
  activity: number;
}

// ---------------------------------------------------------------------------
// Pool controller node (PG3 Balboa plugin — EISY 0, n003_bow1)
// ---------------------------------------------------------------------------

export interface PoolNodeState {
  // Circuit power — service returns 'on'; 'pumpOn' kept for forward-compat with OmniLogic adapter.
  on?: boolean;
  pumpOn?: boolean;
  waterTemp?: number;     // ST: pool water temperature °F
  ph?: number;            // GV1÷10: water pH
  orp?: number;           // GV2: ORP in mV
  saltLevel?: number;     // GV5: current salt level ppm
  saltLevelAvg?: number;  // GV6: averaged salt level ppm
  heaterFiring?: boolean; // GV7: heater is actively firing
}

// ---------------------------------------------------------------------------
// Pool composite (OmniLogic adapter — built against mock for now)
// ---------------------------------------------------------------------------

export interface PoolScheduleBase {
  id: string;
  enabled: boolean;
  start: string; // "HH:MM"
  end: string;
  days: [boolean, boolean, boolean, boolean, boolean, boolean, boolean]; // Sun–Sat
}

export interface PumpScheduleItem extends PoolScheduleBase {
  speed: number; // 0–100
}

export interface HeaterScheduleItem extends PoolScheduleBase {
  target: number; // °F
}

export interface PoolState {
  pumpOn: boolean;
  pumpSpeed: number;      // 0–100
  heaterOn: boolean;
  heaterRunning: boolean;
  poolTemp: number;
  heaterTarget: number;
  ph: number;
  phTarget: number;
  chlorinatorOn: boolean;
  orpSet: number;         // 600–800 mV
  orpNow: number;
  saltPPM: number;
  pumpSchedules: PumpScheduleItem[];
  heaterSchedules: HeaterScheduleItem[];
}

// ---------------------------------------------------------------------------
// Non-device state keys (user prefs, presence, ambient, automation)
// These do NOT go through the home-control state service.
// ---------------------------------------------------------------------------

export type TimeOfDay = 'Morning' | 'Day' | 'Evening' | 'Night';
export type WeatherCondition = 'Clear' | 'Cloudy' | 'Rain' | 'Snow';
export type SceneView = 'Detailed' | 'Compact';

export interface GlobalState {
  timeOfDay: TimeOfDay;
  weather: WeatherCondition;
}

export interface FavsState {
  ids: string[]; // ordered list of device ids pinned to Home dashboard
}

export interface ScenesListState {
  ids: string[]; // ordered list of scene ids pinned to Home dashboard
}

export interface PersonState {
  home: boolean;
}

export interface AutomationState {
  automated: boolean;
  motion: boolean;
  doorOpen: boolean;
  manual: boolean;
  nightDim: boolean;
  intensity: number; // 0–100
}

/** A numeric hub variable (e.g. 'Weather Variable Current Temperature'). */
export interface VariableState {
  value: number;
}

/** A text hub variable (e.g. 'Weather Variable Weather Conditions'). */
export interface TextVariableState {
  text: string;
}

/** Commanded position for a pool valve — stored under auto:valve:<id>, never sent to hardware. */
export interface ValvePosState {
  position: 'Open' | 'Close' | 'Off';
}

// ---------------------------------------------------------------------------
// Union of all record types that can live in the flat state map
// ---------------------------------------------------------------------------

export type DeviceRecord =
  | LightState
  | LockState
  | ContactSensorState
  | ThermostatState
  | SpeakerState
  | FanState
  | IrrigationProgramState
  | IrrigationZoneState
  | LeakSensorState
  | MotionSensorState
  | OutdoorState
  | FlagState
  | HarmonyHubState
  | HealthState
  | PoolState
  | PoolNodeState
  | GlobalState
  | FavsState
  | ScenesListState
  | PersonState
  | AutomationState
  | VariableState
  | TextVariableState
  | ValvePosState;

/** The full flat state map keyed by device id or special key. */
export type StateMap = Record<string, DeviceRecord>;

/** A shallow patch for any device record. */
export type StatePatch = Partial<DeviceRecord>;
