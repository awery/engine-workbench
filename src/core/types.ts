import type * as THREE from 'three';
import type { Cutaway } from './Cutaway';
import type { FlowSystem } from './FlowSystem';
import type { PartRegistry } from './Parts';
import type { Stage } from './Stage';
import type { AudioBus } from './AudioBus';

/**
 * The contract between the workbench and an engine.
 *
 * The workbench knows nothing about pistons, turbines or nozzles. An engine
 * plugs in by describing itself with data (controls, gauges, faults,
 * checklists) and by supplying three objects: a simulation, a 3D view and,
 * optionally, a sound model. Everything the UI shows is generated from the
 * specs below, so a new engine type needs no UI code of its own.
 */

// ───────────────────────────────── units ──────────────────────────────────

export type UnitSystem = 'metric' | 'imperial';

/**
 * Physical quantity of a value. Simulations always publish SI values
 * (see `units.ts` for the base unit of each quantity); the UI converts.
 */
export type Quantity =
  | 'none'
  | 'rpm'
  | 'temperature'
  | 'pressure'
  | 'manifoldPressure'
  | 'force'
  | 'power'
  | 'torque'
  | 'speed'
  | 'landSpeed'
  | 'velocity'
  | 'fuelFlow'
  | 'volumeFlow'
  | 'massFlow'
  | 'gramFlow'
  | 'fuelMassFlow'
  | 'volume'
  | 'smallVolume'
  | 'voltage'
  | 'current'
  | 'percent'
  | 'angle'
  | 'ratio'
  | 'altitude';

// ─────────────────────────────── simulation ───────────────────────────────

export type MessageLevel = 'info' | 'good' | 'warn' | 'alert';

export interface SimMessage {
  kind: 'message';
  level: MessageLevel;
  text: string;
  /** messages with the same key are rate-limited as a group */
  key?: string;
}

/** Engine-specific event (combustion pulse, knock, ...) for audio and effects. */
export interface SimSignal {
  kind: string;
  /** simulation time of the event, seconds */
  t: number;
  [extra: string]: number | string;
}

export type SimEvent = SimMessage | SimSignal;

export interface EngineSim {
  /** Operator inputs by id. Booleans are 0/1. The UI reads and writes these. */
  readonly inputs: Record<string, number>;
  /** Telemetry by key, in SI units. Gauges and checklists read these. */
  readonly outputs: Record<string, number>;
  /** Active faults by id. */
  readonly faults: Record<string, boolean>;
  /** Simulation time in seconds. */
  readonly time: number;

  setInput(id: string, value: number): void;
  /** Fire a momentary action (one primer stroke, ...). */
  trigger(id: string): void;
  setFault(id: string, active: boolean): void;
  /** Advance the simulation by `dt` seconds of simulated time. */
  step(dt: number): void;
  /** Take the events produced since the last call. */
  drainEvents(): SimEvent[];
  /** Back to a cold, stopped, healthy engine. */
  reset(): void;
  /** Advance by one small, meaningful increment (used by the "step" button while paused). */
  advanceFine?(): void;
}

// ───────────────────────────────── UI specs ───────────────────────────────

export interface SelectorOption {
  value: number;
  label: string;
  /** spring-loaded: returns to `returnsTo` on release */
  momentary?: boolean;
  returnsTo?: number;
}

export interface ControlSpec {
  /** input id on the simulation (or action id for `kind: 'action'`) */
  id: string;
  label: string;
  kind: 'lever' | 'toggle' | 'selector' | 'slider' | 'action';
  /** controls with the same group are laid out together */
  group: string;
  default: number;
  min?: number;
  max?: number;
  step?: number;
  /** knob colour for levers (CSS colour) */
  color?: string;
  /** labels at the two ends of a lever, top first */
  ends?: [string, string];
  options?: SelectorOption[];
  quantity?: Quantity;
  /** number of decimals when the value is shown */
  decimals?: number;
  /** custom value text; overrides quantity formatting */
  format?: (value: number, sim: EngineSim, units: UnitSystem) => string;
  /** one-line explanation shown as a tooltip */
  hint?: string;
  /** for toggles: labels for off / on */
  states?: [string, string];
}

export interface ControlGroupSpec {
  id: string;
  label: string;
  /** where the group is docked */
  dock: 'main' | 'environment';
}

export type RangeStatus = 'good' | 'warning' | 'critical';

export interface GaugeRange {
  from: number;
  to: number;
  status: RangeStatus;
}

export interface GaugeSpec {
  id: string;
  label: string;
  kind: 'dial' | 'bars' | 'readout';
  /** output key, or several keys for `bars` */
  source: string | string[];
  quantity: Quantity;
  /** scale limits in SI */
  min: number;
  max: number;
  ranges?: GaugeRange[];
  /** a hard limit drawn as a red radial line */
  redline?: number;
  size?: 'large' | 'small';
  group: string;
  barLabels?: string[];
  decimals?: number;
  /** secondary readouts under the main one, each an output key with its quantity */
  note?: string;
}

export interface GaugeGroupSpec {
  id: string;
  /** heading of the group; leave empty to continue the group above */
  label: string;
  /** gauges per row (default 2) */
  columns?: number;
}

export interface AnnunciatorSpec {
  id: string;
  label: string;
  level: 'warn' | 'alert' | 'good' | 'info';
  /** what the light means, shown as a tooltip */
  hint: string;
  active: (out: Record<string, number>, sim: EngineSim) => boolean;
}

export interface FaultSpec {
  id: string;
  label: string;
  description: string;
  /** what the operator should observe when the fault is active */
  symptoms: string;
  /**
   * The gauges of a running engine give it away, so the bench may hide it (see `Mystery`).
   * `test/fault-gauges-*.test.ts` check that they do; `scripts/faults.report.ts` measures by how much.
   */
  onGauges?: boolean;
}

/** What an automatic run of a checklist may do. Waits are in simulated time. */
export interface ScriptApi {
  sim: EngineSim;
  set(id: string, value: number, rampSeconds?: number): Promise<void>;
  trigger(id: string): void;
  wait(seconds: number): Promise<void>;
  until(predicate: () => boolean, timeoutSeconds: number): Promise<boolean>;
}

export interface ChecklistStep {
  text: string;
  /** the why behind the step */
  detail?: string;
  /** control ids to highlight while this step is current */
  controls?: string[];
  /** true once the step is satisfied */
  done: (sim: EngineSim) => boolean;
  /** performs the step during an automatic run */
  auto?: (api: ScriptApi) => Promise<void> | void;
}

export interface Checklist {
  id: string;
  title: string;
  description: string;
  steps: ChecklistStep[];
  /** it puts a fault in by itself: not to be had while the bench hides one */
  setsFault?: boolean;
}

// ─────────────────────────────────── view ─────────────────────────────────

export interface FlowGroupSpec {
  id: string;
  label: string;
  /** CSS colour of the legend swatch */
  color: string;
  defaultOn: boolean;
}

export interface CutPlaneSpec {
  /** unit normal pointing toward the side that is REMOVED */
  normal: [number, number, number];
  /** signed distance of the plane from the origin along the normal */
  offset: number;
}

export interface CutPreset {
  id: string;
  label: string;
  description: string;
  planes: CutPlaneSpec[];
  /** remove only where ALL planes cut (a wedge) instead of where ANY cuts */
  wedge?: boolean;
  /** also cut away the fixtures: the test stand and whatever else hangs on the engine, such as a propeller (normally left whole) */
  cutFixtures?: boolean;
  /** section the moving parts too when this preset is chosen (the operator can still switch it) */
  cutInternals?: boolean;
  /** slider range for the offset of the first plane */
  range?: [number, number];
  /** camera placement that shows this cut well */
  camera?: { position: [number, number, number]; target: [number, number, number] };
}

export interface FrameInfo {
  /** wall-clock seconds since the previous frame */
  dtReal: number;
  /** simulated seconds per wall-clock second (1 = real time) */
  timeScale: number;
  paused: boolean;
  units: UnitSystem;
}

/** An engine-specific display switch, listed with the generic view settings. */
export interface ViewOption {
  id: string;
  label: string;
  hint?: string;
  get(): boolean;
  set(on: boolean): void;
}

export interface EngineView {
  /** everything the engine draws */
  readonly root: THREE.Object3D;
  readonly flowGroups: FlowGroupSpec[];
  readonly cutPresets: CutPreset[];
  readonly cameraHome: { position: [number, number, number]; target: [number, number, number] };
  /** optional engine-specific overlay shown over the viewport */
  readonly hud?: HTMLElement;
  /** optional engine-specific display switches */
  readonly options?: ViewOption[];
  /** short status text for the viewport (for example the stroboscope notice) */
  statusText?(): string;
  update(frame: FrameInfo): void;
  setThermalView(on: boolean): void;
  /** range of the thermal colour scale in deg C */
  readonly thermalRange: [number, number];
  dispose(): void;
}

export interface EngineAudio {
  update(frame: FrameInfo, events: SimEvent[]): void;
  dispose(): void;
}

/** Services the workbench hands to an engine when it is put on the bench. */
export interface BenchContext {
  stage: Stage;
  cutaway: Cutaway;
  flows: FlowSystem;
  parts: PartRegistry;
  audio: AudioBus;
  /** report what is being built while the engine loads; resolves after the screen has had a chance to update */
  progress(label: string): Promise<void>;
}

export interface EngineInstance {
  sim: EngineSim;
  view: EngineView;
  audio?: EngineAudio;
}

// ──────────────────────────────── definition ──────────────────────────────

export type EngineCategory = 'aircraft-piston' | 'automotive' | 'rail' | 'gas-turbine' | 'marine' | 'rocket';

/** What the engine runs on, as far as the engine list tells them apart. */
export type EngineFuel = 'avgas' | 'petrol' | 'diesel' | 'fuel-oil' | 'kerosene' | 'kerosene-oxygen' | 'coal' | 'electricity';

export interface EngineSpecLine {
  label: string;
  value: string;
}

export interface EngineDefinition {
  id: string;
  name: string;
  category: EngineCategory;
  fuel: EngineFuel;
  /** one or two sentences for the engine picker */
  summary: string;
  specs: EngineSpecLine[];
  /** `planned` entries appear in the picker but cannot be loaded yet */
  status: 'available' | 'planned';

  controlGroups?: ControlGroupSpec[];
  controls?: ControlSpec[];
  gaugeGroups?: GaugeGroupSpec[];
  gauges?: GaugeSpec[];
  annunciators?: AnnunciatorSpec[];
  faults?: FaultSpec[];
  checklists?: Checklist[];

  /**
   * What the one-click button in the top bar does: the checklists to run to
   * start and to stop the engine, and how to tell which of the two applies.
   */
  quick?: {
    start: string;
    stop?: string;
    running: (sim: EngineSim) => boolean;
  };

  /** Build the simulation, view and audio. Loaded lazily so engines are code-split. */
  create?: (ctx: BenchContext) => Promise<EngineInstance>;
}

export const CATEGORY_LABELS: Record<EngineCategory, string> = {
  'aircraft-piston': 'Aircraft piston engines',
  automotive: 'Automotive engines',
  rail: 'Locomotive engines',
  'gas-turbine': 'Gas turbines',
  marine: 'Marine engines',
  rocket: 'Rocket engines',
};

export const FUEL_LABELS: Record<EngineFuel, string> = {
  avgas: 'Avgas',
  petrol: 'Petrol',
  diesel: 'Diesel',
  'fuel-oil': 'Heavy fuel oil',
  kerosene: 'Kerosene',
  'kerosene-oxygen': 'Kerosene and oxygen',
  coal: 'Coal',
  electricity: 'Electricity',
};
