import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';

/** The operator's panel of the Olympus 593, as data. */

/** spool speeds as fractions of 100 % (6,500 and 8,530 rev/min) */
export const N2_IDLE = 0.61;
/** the start switch returns to OFF here */
export const N2_CUTOUT = 0.55;
export const N1_MAX = 1.02;
export const N2_MAX = 1.057;
/** the reheat lights above the first N1 and is cut below the second */
export const REHEAT_N1 = 0.81;
export const REHEAT_CUT = 0.75;
export const EGT_START_LIMIT = 550;
export const VIB_LIMIT = 2.5;
/** highest total air temperature the aircraft may reach, deg C */
export const TMO = 127;
/** area of the engine's face, m2 */
export const FACE_AREA = 1.12;

export interface Rating {
  name: string;
  /** most N1 and N2, fractions of 100 %; corrected N2 at full throttle, as a fraction of the design speed */
  n1: number;
  n2: number;
  n2c: number;
  /** exhaust gas temperature limit, deg C */
  egt: number;
}

/** What full throttle means under each rating. */
export const RATINGS: Rating[] = [
  { name: 'cruise', n1: 1.01, n2: 1.035, n2c: 0.985, egt: 714 },
  { name: 'climb', n1: 1.015, n2: 1.045, n2c: 1.0, egt: 739 },
  { name: 'take-off', n1: 1.02, n2: 1.05, n2c: 1.0, egt: 806 },
  { name: 'contingency', n1: 1.02, n2: 1.057, n2c: 1.008, egt: 833 },
];

export const controlGroups: ControlGroupSpec[] = [
  { id: 'electrical', label: 'Services', dock: 'main' },
  { id: 'starting', label: 'Starting', dock: 'main' },
  { id: 'engine', label: 'Power', dock: 'main' },
  { id: 'intake', label: 'Intake', dock: 'main' },
  { id: 'environment', label: 'Flight', dock: 'environment' },
];

const d = INPUT_DEFAULTS;
const pct = (v: number) => `${Math.round(v * 100)} %`;

export const controls: ControlSpec[] = [
  { id: 'battery', label: 'Battery', kind: 'toggle', group: 'electrical', default: d.battery, states: ['OFF', 'ON'], hint: 'Powers the aircraft side: the fuel pumps, the start valve, the igniters, and the engine’s electronic controls until it turns fast enough to power them itself.' },
  { id: 'generator', label: 'Generator', kind: 'toggle', group: 'electrical', default: d.generator, states: ['OFF', 'ON'], hint: 'The engine-driven generator. Once on line it carries the aircraft and charges the battery.' },
  { id: 'fuelPumps', label: 'Fuel pumps', kind: 'toggle', group: 'electrical', default: d.fuelPumps, states: ['OFF', 'ON'], hint: 'The pumps in the tanks. Without them the engine-driven pump has to suck the fuel up: enough at low power near the ground, not in thin air and nowhere near enough for the reheat.' },
  { id: 'bleed', label: 'Cabin air', kind: 'toggle', group: 'electrical', default: d.bleed, states: ['OFF', 'ON'], hint: 'Air from behind the compressor for the cabin, 1.6 kg/s. It is air the engine does not get to burn: the turbine runs a little hotter for the same speed.' },

  { id: 'startAir', label: 'Air cart', kind: 'toggle', group: 'starting', default: d.startAir, states: ['OFF', 'ON'], hint: 'Compressed air from a ground cart for the starter. Concorde has no auxiliary power unit: the first engine is started from the ground.' },
  {
    id: 'startSwitch', label: 'Start switch', kind: 'selector', group: 'starting', default: d.startSwitch,
    options: [
      { value: 0, label: 'OFF' },
      { value: 1, label: 'START' },
      { value: 2, label: 'RELIGHT' },
    ],
    hint: 'START opens the start valve, and fires the igniters once fuel is on. It returns to OFF by itself at 55 % N2. RELIGHT fires the igniters only, to light a windmilling engine in flight.',
  },
  { id: 'debow', label: 'Debow', kind: 'toggle', group: 'starting', default: d.debow, states: ['NORM', 'DEBOW'], hint: 'An engine stopped hot bends its shafts as it cools, the top slower than the bottom. DEBOW holds the start at 31 % N2 for a minute or so, until they are straight again; then back to NORM to run up to idle.' },
  { id: 'hpValve', label: 'HP valve', kind: 'toggle', group: 'starting', default: d.hpValve, states: ['SHUT', 'OPEN'], hint: 'Lets high-pressure fuel through to the burners. Open it at 13 % N2 on a start; shutting it is how the engine is stopped.' },

  {
    id: 'throttle', label: 'Throttle', kind: 'lever', group: 'engine', default: d.throttle, min: 0, max: 1, step: 0.005, color: '#2b2d31', ends: ['FULL', 'IDLE'],
    format: (v, sim) => `${(100 * (sim.outputs.idleN2 + (sim.outputs.fullN2 - sim.outputs.idleN2) * v)).toFixed(1)} % N2`,
    hint: 'Asks for a speed of the high-pressure spool, from idle to the full power of the rating selected. N1 follows, set by the primary nozzle.',
  },
  { id: 'reheat', label: 'Reheat', kind: 'toggle', group: 'engine', default: d.reheat, states: ['OFF', 'ON'], hint: 'Burns more kerosene in the jet pipe, behind the turbines: a fifth more thrust for well over half as much fuel again. For take-off, and from Mach 0.95 to 1.7. It lights once N1 is above 81 %.' },
  {
    id: 'rating', label: 'Rating', kind: 'selector', group: 'engine', default: d.rating,
    options: [
      { value: 0, label: 'CRUISE' },
      { value: 1, label: 'CLIMB' },
      { value: 2, label: 'T/O' },
      { value: 3, label: 'CONT' },
    ],
    hint: 'What full throttle means: the speed and the exhaust temperature the engine may be held at. CONT, contingency, is for two and a half minutes when another engine has failed.',
  },
  {
    id: 'reverse', label: 'Reverse', kind: 'lever', group: 'engine', default: d.reverse, min: 0, max: 1, step: 0.01, color: '#8c2f2f', ends: ['MAX', 'STOW'],
    format: (v, sim) => (v < 0.05 ? 'stowed' : sim.outputs.reverse < 0.95 ? 'deploying' : v < 0.15 ? 'reverse idle' : `${Math.round((v - 0.15) * (100 / 0.85))} % reverse`),
    hint: 'With the throttle closed. Lifting it swings the buckets of the secondary nozzle across the jet, which leaves forward above and below the nacelle. Power in reverse only on the ground.',
  },

  { id: 'intakeAuto', label: 'Intake control', kind: 'toggle', group: 'intake', default: d.intakeAuto, states: ['MAN', 'AUTO'], hint: 'In AUTO a computer sets the ramps by the Mach number and opens the spill door for whatever air the engine leaves. In MAN the two levers beside it do.' },
  { id: 'ramp', label: 'Ramps', kind: 'lever', group: 'intake', default: d.ramp, min: 0, max: 1, step: 0.01, color: '#3b5b7a', ends: ['DOWN', 'UP'], format: (v, sim) => (sim.inputs.intakeAuto > 0.5 ? `auto ${sim.outputs.ramp.toFixed(1)}°` : `${(v * 12.5).toFixed(1)}°`), hint: 'Used only in MAN. How far the movable roof of the intake is lowered to slow the air by gentle shocks. Fully up below Mach 1.6; about 10° at Mach 2.' },
  { id: 'spill', label: 'Spill door', kind: 'lever', group: 'intake', default: d.spill, min: 0, max: 1, step: 0.01, color: '#3b5b7a', ends: ['OPEN', 'SHUT'], format: (v, sim) => (sim.inputs.intakeAuto > 0.5 ? `auto ${pct(sim.outputs.door)}` : pct(v)), hint: 'Used only in MAN. The door in the floor of the intake that lets out what the engine does not take. Closing the throttle at Mach 2 with this door shut makes the intake surge.' },

  { id: 'mach', label: 'Mach number', kind: 'slider', group: 'environment', default: d.mach, min: 0, max: 2.2, step: 0.01, quantity: 'ratio', hint: 'Speed of flight in multiples of the speed of sound. Low down the air is too dense for the airframe to go fast in, and the bench holds the speed back: Mach 0.7 at sea level, Mach 2 from about 15,000 m.' },
  { id: 'altitude', label: 'Altitude', kind: 'slider', group: 'environment', default: d.altitude, min: 0, max: 18300, step: 100, quantity: 'altitude', hint: 'Pressure altitude, up to Concorde’s ceiling of 60,000 ft. Above 11,000 m the air gets no colder, only thinner.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -30, max: 45, step: 1, quantity: 'temperature', hint: 'Sea-level air temperature; the air at every height is warmer or colder by the same amount.' },
  { id: 'warmup', label: 'Thermal speed', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up the heating and cooling of the heavy metal parts and the oil, and above 5× the straightening of the shafts. 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Engine' },
  { id: 'core', label: '' },
  { id: 'output', label: '', columns: 3 },
  { id: 'flight', label: 'Flight and intake' },
  { id: 'nozzle', label: 'Reheat and nozzles' },
  { id: 'gas', label: 'Gas path' },
  { id: 'oil', label: 'Oil', columns: 3 },
  { id: 'fuel', label: 'Fuel and services' },
];

export const gauges: GaugeSpec[] = [
  { id: 'n1', label: 'N1', kind: 'dial', source: 'n1', quantity: 'percent', min: 0, max: 1.1, size: 'large', group: 'power', decimals: 1, ranges: [{ from: 0.2, to: 1.01, status: 'good' }], redline: N1_MAX, note: '100 % N1 is 6,500 rev/min: the low-pressure compressor and its turbine. Take-off on a standard day needs 95 %; at Mach 2, in air at 120 °C, it runs near 100 %.' },
  {
    id: 'egt', label: 'EGT', kind: 'dial', source: 'egt', quantity: 'temperature', min: 0, max: 1000, size: 'large', group: 'power',
    ranges: [{ from: 200, to: 739, status: 'good' }, { from: 739, to: 806, status: 'warning' }, { from: 806, to: 1000, status: 'critical' }], redline: 806,
    note: `Exhaust gas temperature behind the turbines, ahead of the reheat. Limits: 806 °C at take-off, 833 °C contingency, 739 °C continuous, ${EGT_START_LIMIT} °C while starting.`,
  },
  { id: 'n2', label: 'N2', kind: 'dial', source: 'n2', quantity: 'percent', min: 0, max: 1.1, size: 'small', group: 'core', decimals: 1, ranges: [{ from: N2_IDLE - 0.02, to: 1.05, status: 'good' }], redline: N2_MAX, note: '100 % N2 is 8,530 rev/min: the high-pressure spool, which the throttle sets' },
  { id: 'area', label: 'Primary nozzle', kind: 'dial', source: 'area', quantity: 'percent', min: 0.8, max: 1.5, size: 'small', group: 'core', ranges: [{ from: 0.9, to: 1.45, status: 'good' }], note: 'throat area, 100 % at take-off without reheat' },
  { id: 'thrust', label: 'Thrust', kind: 'readout', source: 'thrust', quantity: 'force', min: -60000, max: 180000, group: 'output' },
  { id: 'fuelFlow', label: 'Fuel flow', kind: 'readout', source: 'fuelFlow', quantity: 'fuelMassFlow', min: 0, max: 7, group: 'output', note: 'main fuel and reheat together' },
  { id: 'airFlow', label: 'Air flow', kind: 'readout', source: 'airFlow', quantity: 'massFlow', min: 0, max: 200, group: 'output' },

  { id: 'mach', label: 'Mach number', kind: 'readout', source: 'mach', quantity: 'ratio', min: 0, max: 2.2, group: 'flight' },
  { id: 'speed', label: 'True airspeed', kind: 'readout', source: 'speed', quantity: 'speed', min: 0, max: 650, group: 'flight' },
  { id: 'tat', label: 'Total air temperature', kind: 'readout', source: 'tat', quantity: 'temperature', min: -60, max: 160, group: 'flight', note: `what the air heats up to when it is stopped: ${TMO} °C is the most the airframe may see` },
  { id: 'intakePR', label: 'Intake pressure ratio', kind: 'readout', source: 'intakePR', quantity: 'ratio', min: 1, max: 9, group: 'flight', note: 'pressure at the engine face over the pressure outside: the compression the intake does with no moving blades' },
  { id: 'recovery', label: 'Pressure recovered', kind: 'readout', source: 'recovery', quantity: 'percent', min: 0.6, max: 1, group: 'flight', note: 'of what perfect, lossless slowing-down of the air would give' },
  { id: 'ramp', label: 'Ramp angle', kind: 'readout', source: 'ramp', quantity: 'angle', min: 0, max: 12.5, group: 'flight' },
  { id: 'door', label: 'Spill door', kind: 'readout', source: 'door', quantity: 'percent', min: 0, max: 1, group: 'flight' },

  { id: 'reheatFuel', label: 'Reheat fuel', kind: 'readout', source: 'reheatFuel', quantity: 'fuelMassFlow', min: 0, max: 3, group: 'nozzle' },
  { id: 't7', label: 'Jet pipe temperature', kind: 'readout', source: 't7', quantity: 'temperature', min: 0, max: 1400, group: 'nozzle', note: 'behind the reheat flame' },
  { id: 'buckets', label: 'Bucket angle', kind: 'readout', source: 'buckets', quantity: 'angle', min: 0, max: 73, group: 'nozzle', decimals: 0, note: '21° at take-off, 0° above Mach 1.1, 73° in reverse' },
  { id: 'jet', label: 'Jet velocity', kind: 'readout', source: 'jet', quantity: 'velocity', min: 0, max: 1300, group: 'nozzle', note: 'as it leaves the secondary nozzle' },

  { id: 'opr', label: 'Engine pressure ratio', kind: 'readout', source: 'opr', quantity: 'ratio', min: 1, max: 20, group: 'gas', decimals: 1, note: 'the two compressors together' },
  { id: 'totalPR', label: 'With the intake', kind: 'readout', source: 'totalPR', quantity: 'ratio', min: 1, max: 95, group: 'gas', decimals: 0, note: 'compressor delivery over the pressure outside: about 80 at Mach 2' },
  { id: 'lpcMargin', label: 'LP surge margin', kind: 'readout', source: 'lpcMargin', quantity: 'percent', min: 0, max: 0.6, group: 'gas', note: 'pressure the low-pressure compressor still has in hand; it surges at zero' },
  { id: 'hpcMargin', label: 'HP surge margin', kind: 'readout', source: 'hpcMargin', quantity: 'percent', min: 0, max: 0.6, group: 'gas' },
  { id: 'tet', label: 'Turbine entry temperature', kind: 'readout', source: 'tet', quantity: 'temperature', min: 0, max: 1300, group: 'gas' },
  { id: 'p3', label: 'Compressor delivery', kind: 'readout', source: 'p3', quantity: 'pressure', min: 0, max: 20e5, group: 'gas' },
  { id: 'tsfc', label: 'Fuel per thrust, g/(kN·s)', kind: 'readout', source: 'tsfc', quantity: 'none', min: 0, max: 60, group: 'gas', decimals: 1, note: 'grams of fuel each second for each kilonewton of thrust' },
  { id: 'efficiency', label: 'Overall efficiency', kind: 'readout', source: 'efficiency', quantity: 'percent', min: 0, max: 0.5, group: 'gas', note: 'thrust times speed, over the heat in the fuel. Nil standing still; about 40 % at Mach 2, where few engines of any kind do better' },

  { id: 'oilPressure', label: 'Oil pressure', kind: 'dial', source: 'oilPressure', quantity: 'pressure', min: 0, max: 5e5, size: 'small', group: 'oil', decimals: 1, ranges: [{ from: 0, to: 0.35e5, status: 'critical' }, { from: 0.35e5, to: 1e5, status: 'warning' }, { from: 1e5, to: 5e5, status: 'good' }] },
  { id: 'oilTemp', label: 'Oil temperature', kind: 'dial', source: 'oilTemp', quantity: 'temperature', min: 0, max: 200, size: 'small', group: 'oil', ranges: [{ from: 30, to: 150, status: 'good' }, { from: 150, to: 180, status: 'warning' }, { from: 180, to: 200, status: 'critical' }], redline: 180 },
  { id: 'vibration', label: 'Vibration', kind: 'dial', source: 'vibration', quantity: 'none', min: 0, max: 5, size: 'small', group: 'oil', ranges: [{ from: 0, to: VIB_LIMIT, status: 'good' }, { from: VIB_LIMIT, to: 5, status: 'warning' }], note: '0 smooth, 5 a violent shake' },
  { id: 'oilQty', label: 'Oil quantity', kind: 'readout', source: 'oilQty', quantity: 'volume', min: 0, max: 21, group: 'oil' },

  { id: 'fuelQty', label: 'Fuel for this engine', kind: 'readout', source: 'fuelQty', quantity: 'volume', min: 0, max: 30000, group: 'fuel', decimals: 0, note: 'a quarter of the aircraft’s tanks' },
  { id: 'airPressure', label: 'Start air', kind: 'readout', source: 'airPressure', quantity: 'pressure', min: 0, max: 3.5e5, group: 'fuel', note: 'gauge pressure in the hose from the ground cart' },
  { id: 'volts', label: 'Bus voltage', kind: 'readout', source: 'volts', quantity: 'voltage', min: 0, max: 30, group: 'fuel' },
  { id: 'battery', label: 'Battery charge', kind: 'readout', source: 'battery', quantity: 'percent', min: 0, max: 1, group: 'fuel' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'startValve', label: 'START VALVE', level: 'info', hint: 'The start valve is open: air from the ground cart is driving the starter.', active: (o) => o.startValve > 0.5 },
  { id: 'ignition', label: 'IGNITION', level: 'info', hint: 'The igniter plugs are sparking.', active: (o) => o.igniting > 0.5 },
  { id: 'debow', label: 'DEBOW', level: 'info', hint: 'The start is being held below idle while the shafts straighten.', active: (o, sim) => sim.inputs.debow > 0.5 && o.lit > 0.5 },
  { id: 'reheat', label: 'REHEAT', level: 'good', hint: 'The reheat is alight.', active: (o) => o.reheat > 0.5 },
  { id: 'reheatFail', label: 'REHEAT FAIL', level: 'warn', hint: 'The reheat has not lit and its fuel has been shut off. Switch it off and on again.', active: (o) => o.reheatFailed > 0.5 },
  { id: 'con', label: 'CONTINGENCY', level: 'warn', hint: 'Contingency rating selected: two and a half minutes at most.', active: (o, sim) => sim.inputs.rating > 2.5 && o.running > 0.5 && sim.inputs.throttle > 0.9 },
  { id: 'accel', label: 'ACCEL LIMIT', level: 'info', hint: 'The control is holding the fuel back: more would surge a compressor or overheat the turbine.', active: (o) => o.limited > 0.5 && o.running > 0.5 },
  { id: 'revUnlk', label: 'BUCKETS', level: 'warn', hint: 'The buckets are moving toward or away from reverse.', active: (o) => o.reverse > 0.02 && o.reverse < 0.97 },
  { id: 'rev', label: 'REVERSE', level: 'good', hint: 'The buckets are across the jet: reverse power is available on the ground.', active: (o) => o.reverse >= 0.97 },
  { id: 'intake', label: 'INTAKE', level: 'alert', hint: 'The intake is surging: it catches more air than the engine takes and cannot get rid of it.', active: (o) => o.buzz > 0.1 },
  { id: 'surge', label: 'SURGE', level: 'alert', hint: 'A compressor is surging. Close the throttle.', active: (o) => o.surging > 0.25 },
  { id: 'flameout', label: 'FLAME OUT', level: 'alert', hint: 'Fuel is being supplied but nothing is burning.', active: (o, sim) => o.lit < 0.5 && sim.inputs.hpValve > 0.5 && o.n2 > 0.03 && o.mainFuel > 0.02 },
  { id: 'egt', label: 'EGT', level: 'alert', hint: 'Exhaust gas temperature over the limit of the rating, or over the starting limit.', active: (o) => o.egt > (o.running > 0.5 ? o.egtLimit + 3 : EGT_START_LIMIT) },
  { id: 'overspeed', label: 'OVERSPEED', level: 'alert', hint: `A spool is above its limit: N1 ${Math.round(N1_MAX * 100)} %, N2 ${(N2_MAX * 100).toFixed(1)} %.`, active: (o) => o.n1 > N1_MAX + 0.005 || o.n2 > N2_MAX + 0.002 },
  { id: 'tmo', label: 'TMO', level: 'warn', hint: `Total air temperature above ${TMO} °C: slow down.`, active: (o) => o.tat > TMO },
  { id: 'oil', label: 'OIL PRESS', level: 'alert', hint: 'Oil pressure below the minimum. Shut down before the main bearings fail.', active: (o) => o.n2 > 0.3 && o.oilPressure < 0.35e5 },
  { id: 'vib', label: 'VIB', level: 'warn', hint: 'Vibration is high.', active: (o) => o.vibration > VIB_LIMIT },
  { id: 'fuelPress', label: 'FUEL PRESS', level: 'warn', hint: 'The tank pumps are not delivering. The engine-driven pump must suck the fuel up on its own.', active: (o, sim) => o.fuelPressure < 0.5e5 && sim.inputs.hpValve > 0.5 },
  { id: 'pooled', label: 'FUEL IN ENGINE', level: 'warn', hint: 'Unburned fuel is lying in the engine. Leave the starter turning with the HP valve shut to blow it out.', active: (o) => o.pooled > 0.2 && o.lit < 0.5 },
  { id: 'gen', label: 'GEN OFF', level: 'warn', hint: 'The engine’s generator is not on line: the battery is not being charged.', active: (o, sim) => o.running > 0.5 && sim.inputs.battery > 0.5 && sim.inputs.generator < 0.5 },
  { id: 'turbine', label: 'TURBINE DAMAGE', level: 'alert', hint: 'The high-pressure turbine blades have been overheated. Reset the bench to repair.', active: (o) => o.turbineDamage > 0.03 },
  { id: 'rub', label: 'BLADE RUB', level: 'warn', hint: 'The blades have rubbed on their seals while the shafts were bowed or shaking: the compressor has lost some of its efficiency.', active: (o) => o.rubDamage > 0.05 },
  { id: 'seized', label: 'SEIZED', level: 'alert', hint: 'A main bearing has failed and the high-pressure spool is locked. Reset the bench.', active: (o) => o.seized > 0.5 },
];

export const faults: FaultSpec[] = [
  { id: 'fodDamage', label: 'Compressor damage', description: 'Something hard has gone through the intake and bent the blades of the low-pressure compressor.', symptoms: 'Vibration rises with N1, past the amber line toward full power. The compressor moves less air for the same speed, and has less in hand against surge.', onGauges: true },
  { id: 'nozzleJam', label: 'Primary nozzle jammed', description: 'The petals of the primary nozzle stay where they are when the fault strikes.', symptoms: 'N1 and N2 no longer keep step as the power or the speed changes. Lit with the nozzle stuck at its dry setting, the reheat chokes the jet pipe: N1 drops by a tenth and the compressors run toward surge.', onGauges: true },
  { id: 'rampJam', label: 'Intake ramps jammed', description: 'The movable roof of the intake stops where it is.', symptoms: 'Nothing below Mach 1.6. Beyond, the last shock grows strong: with the ramps stuck up the pressure recovered at Mach 2 falls from some 93 % to 82 %, and the thrust with it. Coming back to land with them stuck down, the throat is too narrow for full power.' },
  { id: 'bucketJam', label: 'Buckets jammed', description: 'The two buckets of the secondary nozzle stop where they are.', symptoms: 'Stuck at their take-off angle, they let the jet spread into the open instead of pushing on a widening nozzle: at Mach 2 a third of the thrust is missing. And there is no reverse.' },
  { id: 'reheatIgniter', label: 'Reheat igniter dead', description: 'The single igniter of the reheat gives no spark.', symptoms: 'Reheat fuel flows for four seconds and nothing lights; then the control shuts it off, and REHEAT FAIL comes on. Take-off thrust is a fifth less than expected.', onGauges: true },
  { id: 'accelLimiter', label: 'Acceleration control off', description: 'The fuel control no longer holds the fuel back as the engine speeds up.', symptoms: 'Harmless while the throttle is moved gently. Slammed open, too much fuel raises the pressure faster than the compressors can follow: a string of bangs, flames at both ends, and the EGT far over its limit.', onGauges: true },
  { id: 'hotSection', label: 'Worn turbine', description: 'The high-pressure turbine blades are eroded and their tip clearances have opened.', symptoms: 'The same N2 takes more fuel and a hotter turbine: EGT is some 40 °C higher everywhere, and on a warm day the EGT limit holds the take-off power back.', onGauges: true },
  { id: 'igniters', label: 'Igniters dead', description: 'Neither igniter plug of the main combustion chamber gives a spark.', symptoms: 'The engine turns and fuel flows, but there is no light-off: the EGT stays cold and fuel collects in the engine.' },
  { id: 'oilLeak', label: 'Oil leak', description: 'Oil is being lost from a seal in the oil system.', symptoms: 'Oil quantity falls steadily, then the pressure collapses. Keep running and a main bearing fails and the spool seizes.', onGauges: true },
];
