import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';

/** The operator's panel of the turbofan, as data. */

/** spool speeds as fractions of 100 % */
export const N2_IDLE = 0.6;
/** the start switch drops back to OFF here */
export const N2_CUTOUT = 0.56;
export const N1_MAX = 1.04;
export const N2_MAX = 1.05;
/** most fan speed the control allows in reverse */
export const N1_REVERSE_MAX = 0.84;
/** exhaust gas temperature limits, deg C: the take-off limit and the starting limit */
export const EGT_LIMIT = 950;
export const EGT_START_LIMIT = 725;
/** fan vibration above which the gauge turns amber, cockpit units */
export const VIB_LIMIT = 3;

export const controlGroups: ControlGroupSpec[] = [
  { id: 'electrical', label: 'Electrical', dock: 'main' },
  { id: 'air', label: 'Bleed air', dock: 'main' },
  { id: 'starting', label: 'Starting', dock: 'main' },
  { id: 'engine', label: 'Thrust', dock: 'main' },
  { id: 'environment', label: 'Conditions', dock: 'environment' },
];

const d = INPUT_DEFAULTS;

export const controls: ControlSpec[] = [
  { id: 'battery', label: 'Battery', kind: 'toggle', group: 'electrical', default: d.battery, states: ['OFF', 'ON'], hint: 'Powers the aircraft side: the fuel pumps, the start valve, the igniters, and the engine control until its own alternator takes over.' },
  { id: 'generator', label: 'Generator', kind: 'toggle', group: 'electrical', default: d.generator, states: ['OFF', 'ON'], hint: 'The engine-driven generator. Once on line it carries the aircraft and charges the battery, and its load is taken from the core.' },
  { id: 'fuelPumps', label: 'Fuel pumps', kind: 'toggle', group: 'electrical', default: d.fuelPumps, states: ['OFF', 'ON'], hint: 'The tank boost pumps. Without them the engine-driven pump has to suck the fuel up, which it can do at idle on the ground but not at high power or high up.' },
  { id: 'apuBleed', label: 'APU bleed', kind: 'toggle', group: 'air', default: d.apuBleed, states: ['OFF', 'ON'], hint: 'Compressed air from the auxiliary power unit into the bleed duct, about 3 bar. It turns the air turbine starter.' },
  { id: 'engineBleed', label: 'Engine bleed', kind: 'toggle', group: 'air', default: d.engineBleed, states: ['OFF', 'ON'], hint: 'The engine’s own bleed valve. Once it runs, the engine can supply the duct, and the air it gives away is air its core does not get to burn.' },
  {
    id: 'bleedDemand',
    label: 'Air users',
    kind: 'selector',
    group: 'air',
    default: d.bleedDemand,
    options: [
      { value: 0, label: 'OFF' },
      { value: 1, label: 'PACKS' },
      { value: 2, label: '+ A/ICE' },
    ],
    hint: 'What the aircraft takes from the bleed duct: the air-conditioning packs (0.9 kg/s), and the wing anti-icing as well (another 0.8 kg/s). During a start they rob the starter of pressure.',
  },
  {
    id: 'startSwitch',
    label: 'Start switch',
    kind: 'selector',
    group: 'starting',
    default: d.startSwitch,
    options: [
      { value: 0, label: 'OFF' },
      { value: 1, label: 'GRD' },
      { value: 2, label: 'CONT' },
    ],
    hint: 'GRD opens the start valve: duct air spins the starter turbine, which turns the core through the gearbox. The igniters fire once the start lever is at IDLE. It drops back to OFF by itself at 56 % N2. CONT fires the igniters continuously, for heavy rain or a relight.',
  },
  { id: 'startLever', label: 'Start lever', kind: 'toggle', group: 'starting', default: d.startLever, states: ['CUTOFF', 'IDLE'], hint: 'Fuel on or off. At IDLE the engine control meters the fuel and schedules the start; CUTOFF closes the shut-off valve, which is how the engine is stopped.' },
  {
    id: 'throttle',
    label: 'Thrust lever',
    kind: 'lever',
    group: 'engine',
    default: d.throttle,
    min: 0,
    max: 1,
    step: 0.005,
    color: '#2b2d31',
    ends: ['TO', 'IDLE'],
    format: (v, sim) => `${Math.round((sim.outputs.idleN1 + (sim.outputs.takeoffN1 - sim.outputs.idleN1) * v) * 1000) / 10} % N1`,
    hint: 'Asks for a fan speed, from idle to take-off. The control computes take-off N1 from the air temperature: the engine is flat-rated, giving the same thrust up to 30 °C.',
  },
  {
    id: 'reverse',
    label: 'Reverse',
    kind: 'lever',
    group: 'engine',
    default: d.reverse,
    min: 0,
    max: 1,
    step: 0.01,
    color: '#8c2f2f',
    ends: ['MAX', 'STOW'],
    format: (v, sim) => (v < 0.05 ? 'stowed' : sim.outputs.reverser < 0.95 ? 'deploying' : v < 0.15 ? 'reverse idle' : `${Math.round((v - 0.15) * (100 / 0.85))} % reverse`),
    hint: 'On the ground and with the thrust lever at idle only. Lifting it runs the reverser sleeves aft: blocker doors close the bypass duct and cascades turn the fan air forward. Further up is reverse power.',
  },

  { id: 'airspeed', label: 'Airspeed', kind: 'slider', group: 'environment', default: d.airspeed, min: 0, max: 260, step: 5, quantity: 'speed', hint: 'Speed of the air arriving at the intake, as in flight. The fan takes in more air, but the engine has to accelerate all of it from that speed.' },
  { id: 'altitude', label: 'Altitude', kind: 'slider', group: 'environment', default: d.altitude, min: 0, max: 11000, step: 100, quantity: 'altitude', hint: 'Pressure altitude. The reverser is locked out above the ground.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -30, max: 50, step: 1, quantity: 'temperature', hint: 'Sea-level air temperature. Up to 30 °C the control raises N1 to hold the rated thrust; above it, thrust falls to keep the turbine within its limit.' },
  { id: 'warmup', label: 'Thermal speed', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up the heating and cooling of the heavy metal parts and the oil. 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Engine' },
  { id: 'core', label: '' },
  { id: 'output', label: '', columns: 3 },
  { id: 'gas', label: 'Gas path' },
  { id: 'air', label: 'Bleed air' },
  { id: 'oil', label: 'Oil', columns: 3 },
  { id: 'fuel', label: 'Fuel' },
  { id: 'electrical', label: 'Electrical', columns: 3 },
];

export const gauges: GaugeSpec[] = [
  { id: 'n1', label: 'N1 fan', kind: 'dial', source: 'n1', quantity: 'percent', min: 0, max: 1.1, size: 'large', group: 'power', decimals: 1, ranges: [{ from: 0.2, to: 1.02, status: 'good' }], redline: N1_MAX, note: '100 % N1 is 5,200 rev/min. The thrust setting: the control holds the N1 the lever asks for.' },
  {
    id: 'egt', label: 'EGT', kind: 'dial', source: 'egt', quantity: 'temperature', min: 0, max: 1100, size: 'large', group: 'power',
    ranges: [{ from: 250, to: 900, status: 'good' }, { from: 900, to: EGT_LIMIT, status: 'warning' }, { from: EGT_LIMIT, to: 1100, status: 'critical' }], redline: EGT_LIMIT,
    note: `Exhaust gas temperature, measured between the two turbines. ${EGT_LIMIT} °C for five minutes at take-off; ${EGT_START_LIMIT} °C while starting.`,
  },
  { id: 'n2', label: 'N2 core', kind: 'dial', source: 'n2', quantity: 'percent', min: 0, max: 1.1, size: 'small', group: 'core', decimals: 1, ranges: [{ from: N2_IDLE - 0.02, to: 1.03, status: 'good' }], redline: N2_MAX, note: '100 % N2 is 14,460 rev/min' },
  { id: 'vib', label: 'Fan vibration', kind: 'dial', source: 'vibN1', quantity: 'none', min: 0, max: 5, size: 'small', group: 'core', ranges: [{ from: 0, to: VIB_LIMIT, status: 'good' }, { from: VIB_LIMIT, to: 5, status: 'warning' }], note: 'cockpit units: 0 smooth, 5 a violent shake' },
  { id: 'thrust', label: 'Thrust', kind: 'readout', source: 'thrust', quantity: 'force', min: -40000, max: 135000, group: 'output' },
  { id: 'fuelFlow', label: 'Fuel flow', kind: 'readout', source: 'fuelFlow', quantity: 'fuelMassFlow', min: 0, max: 1.4, group: 'output' },
  { id: 'airFlow', label: 'Air flow', kind: 'readout', source: 'airFlow', quantity: 'massFlow', min: 0, max: 380, group: 'output' },

  { id: 'bpr', label: 'Bypass ratio', kind: 'readout', source: 'bpr', quantity: 'ratio', min: 0, max: 12, group: 'gas', decimals: 1, note: 'air going round the core for each kilogram going through it' },
  { id: 'bypassShare', label: 'Thrust from the bypass', kind: 'readout', source: 'bypassShare', quantity: 'percent', min: 0, max: 1, group: 'gas', note: 'the share of the thrust made by air that never burns' },
  { id: 'opr', label: 'Overall pressure ratio', kind: 'readout', source: 'opr', quantity: 'ratio', min: 1, max: 45, group: 'gas', decimals: 1, note: 'fan, booster and core compressor together' },
  { id: 'hpcMargin', label: 'Compressor surge margin', kind: 'readout', source: 'hpcMargin', quantity: 'percent', min: 0, max: 0.6, group: 'gas', note: 'of the core compressor; it stalls at zero' },
  { id: 'boosterMargin', label: 'Booster stall margin', kind: 'readout', source: 'boosterMargin', quantity: 'percent', min: 0, max: 0.8, group: 'gas', note: 'of the low-pressure compressor behind the fan, which the bleed valves protect' },
  { id: 'tet', label: 'Turbine entry temperature', kind: 'readout', source: 'tet', quantity: 'temperature', min: 0, max: 1400, group: 'gas', note: 'the hottest point of the cycle: hotter than the blades’ metal can stand, which only the cooling air makes possible' },
  { id: 'p3', label: 'Compressor delivery', kind: 'readout', source: 'p3', quantity: 'pressure', min: 0, max: 35e5, group: 'gas' },
  { id: 'jetBypass', label: 'Bypass jet', kind: 'readout', source: 'jetBypass', quantity: 'velocity', min: 0, max: 400, group: 'gas', note: 'speed of the fan air leaving its nozzle' },
  { id: 'jetCore', label: 'Core jet', kind: 'readout', source: 'jetCore', quantity: 'velocity', min: 0, max: 600, group: 'gas', note: 'speed of the hot gas leaving the core nozzle' },
  { id: 'tsfc', label: 'Fuel per thrust, g/(kN·s)', kind: 'readout', source: 'tsfc', quantity: 'none', min: 0, max: 30, group: 'gas', decimals: 1, note: 'grams of fuel each second for each kilonewton: about a third of what the turbojet burns for the same thrust' },

  { id: 'ductPressure', label: 'Duct pressure', kind: 'readout', source: 'ductPressure', quantity: 'pressure', min: 0, max: 3e5, group: 'air', note: 'gauge pressure in the bleed duct, which drives the starter' },
  { id: 'bleedFlow', label: 'Engine bleed', kind: 'readout', source: 'bleedFlow', quantity: 'massFlow', min: 0, max: 3, group: 'air', note: 'air the engine is giving the aircraft' },

  {
    id: 'oilPressure', label: 'Oil pressure', kind: 'dial', source: 'oilPressure', quantity: 'pressure', min: 0, max: 7e5, size: 'small', group: 'oil', decimals: 1,
    ranges: [{ from: 0, to: 0.9e5, status: 'critical' }, { from: 0.9e5, to: 1.7e5, status: 'warning' }, { from: 1.7e5, to: 7e5, status: 'good' }],
  },
  { id: 'oilTemp', label: 'Oil temperature', kind: 'dial', source: 'oilTemp', quantity: 'temperature', min: 0, max: 180, size: 'small', group: 'oil', ranges: [{ from: 30, to: 140, status: 'good' }, { from: 140, to: 155, status: 'warning' }, { from: 155, to: 180, status: 'critical' }], redline: 155 },
  { id: 'oilQty', label: 'Oil quantity', kind: 'readout', source: 'oilQty', quantity: 'volume', min: 0, max: 20, group: 'oil' },

  { id: 'fuelPressure', label: 'Boost pump pressure', kind: 'readout', source: 'fuelPressure', quantity: 'pressure', min: 0, max: 3e5, group: 'fuel' },
  { id: 'fuelQty', label: 'Fuel on board', kind: 'readout', source: 'fuelQty', quantity: 'volume', min: 0, max: 6000, group: 'fuel', decimals: 0 },

  { id: 'volts', label: 'Bus voltage', kind: 'readout', source: 'volts', quantity: 'voltage', min: 0, max: 30, group: 'electrical' },
  { id: 'amps', label: 'Battery current', kind: 'readout', source: 'amps', quantity: 'current', min: -60, max: 80, group: 'electrical', note: 'negative while discharging' },
  { id: 'battery', label: 'Battery charge', kind: 'readout', source: 'battery', quantity: 'percent', min: 0, max: 1, group: 'electrical' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'startValve', label: 'START VALVE', level: 'info', hint: 'The start valve is open: duct air is driving the starter turbine.', active: (o) => o.startValve > 0.5 && !(o.running > 0.5 && o.startValve > 0.5 && o.n2 > 0.58) },
  { id: 'valveOpen', label: 'VALVE OPEN', level: 'alert', hint: 'The start valve is still open with the engine running. Cut the air to the starter before it races to destruction: APU bleed and engine bleed OFF.', active: (o) => o.startValve > 0.5 && o.n2 > 0.58 && o.running > 0.5 },
  { id: 'ignition', label: 'IGNITION', level: 'info', hint: 'The igniter plugs are sparking.', active: (o) => o.igniting > 0.5 },
  { id: 'vbv', label: 'VBV OPEN', level: 'info', hint: 'The variable bleed valves are letting booster air out into the bypass duct, to keep the booster from stalling at low core speed.', active: (o) => o.vbv > 0.5 && o.n1 > 0.05 },
  { id: 'accel', label: 'ACCEL LIMIT', level: 'info', hint: 'The control is holding the fuel back: more would stall the core compressor or overheat the turbine.', active: (o) => o.limited > 0.5 && o.running > 0.5 },
  { id: 'revUnlk', label: 'REV UNLKD', level: 'warn', hint: 'The reverser sleeves are moving, or have stopped part way.', active: (o) => o.reverser > 0.02 && o.reverser < 0.97 },
  { id: 'rev', label: 'REVERSE', level: 'good', hint: 'The reverser is fully deployed: reverse power is available.', active: (o) => o.reverser >= 0.97 },
  { id: 'stall', label: 'STALL', level: 'alert', hint: 'A compressor has stalled: the core compressor or the booster. Reduce power.', active: (o) => o.surging > 0.25 },
  { id: 'flameout', label: 'FLAME OUT', level: 'alert', hint: 'Fuel is being supplied but nothing is burning.', active: (o, sim) => o.lit < 0.5 && sim.inputs.startLever > 0.5 && o.n2 > 0.03 && o.fuelFlow > 0.01 },
  { id: 'egt', label: 'EGT', level: 'alert', hint: 'Exhaust gas temperature over its limit.', active: (o) => o.egt > (o.running > 0.5 ? EGT_LIMIT : EGT_START_LIMIT) },
  { id: 'overspeed', label: 'OVERSPEED', level: 'alert', hint: `A spool is above its limit: N1 ${Math.round(N1_MAX * 100)} %, N2 ${Math.round(N2_MAX * 100)} %.`, active: (o) => o.n1 > N1_MAX || o.n2 > N2_MAX },
  { id: 'oil', label: 'OIL PRESS', level: 'alert', hint: 'Oil pressure below the minimum. Shut down before the main bearings fail.', active: (o) => o.n2 > 0.3 && o.oilPressure < 0.9e5 },
  { id: 'vib', label: 'VIB', level: 'warn', hint: 'Fan vibration is high: the fan is out of balance.', active: (o) => o.vibN1 > VIB_LIMIT },
  { id: 'fuelPress', label: 'FUEL PRESS', level: 'warn', hint: 'The tank boost pumps are not delivering. The engine-driven pump must suck the fuel up on its own.', active: (o, sim) => o.fuelPressure < 0.5e5 && sim.inputs.startLever > 0.5 },
  { id: 'pooled', label: 'FUEL IN ENGINE', level: 'warn', hint: 'Unburned fuel is lying in the combustor and the turbines. Motor the engine with the start lever at CUTOFF to blow it out.', active: (o) => o.pooled > 0.05 && o.lit < 0.5 },
  { id: 'gen', label: 'GEN OFF', level: 'warn', hint: 'The engine’s generator is not on line: the battery is not being charged.', active: (o, sim) => o.running > 0.5 && sim.inputs.battery > 0.5 && sim.inputs.generator < 0.5 },
  { id: 'eec', label: 'EEC OFF', level: 'alert', hint: 'The electronic engine control has no power, so there is no fuel metering. Switch the battery on.', active: (o, sim) => o.eec < 0.5 && (sim.inputs.startLever > 0.5 || sim.inputs.startSwitch > 0.5) },
  { id: 'turbine', label: 'TURBINE DAMAGE', level: 'alert', hint: 'The high-pressure turbine blades have been overheated. Reset the bench to repair.', active: (o) => o.turbineDamage > 0.03 },
  { id: 'starter', label: 'STARTER FAIL', level: 'alert', hint: 'The starter turbine has overspeeded and broken. Reset the bench to repair.', active: (o) => o.starterFailed > 0.5 },
  { id: 'seized', label: 'SEIZED', level: 'alert', hint: 'A main bearing has failed and the core is locked. Reset the bench.', active: (o) => o.seized > 0.5 },
];

export const faults: FaultSpec[] = [
  { id: 'fanDamage', label: 'Fan blade damage', description: 'A bird has gone through the fan and bent the leading edges of several blades.', symptoms: 'Fan vibration rises with N1, past the amber line at take-off. The bent blades move less air for the same speed: some 7 % less thrust at take-off N1.', onGauges: true },
  { id: 'hotSection', label: 'Worn turbine', description: 'Many thousands of hours have eroded the high-pressure turbine blades and opened their tip clearances.', symptoms: 'The same thrust takes more fuel and a hotter turbine: EGT is some 40 °C higher everywhere. On a hot day the take-off EGT reaches the limit, and the control has to hold N1 back.' },
  { id: 'vbvStuck', label: 'Bleed valves stuck shut', description: 'The variable bleed valves between the booster and the core compressor do not open.', symptoms: 'Fine at high power. At low core speed the booster has nowhere to put the air the core will not take: its stall margin is thin at idle, and a quick reduction from high power stalls it with a series of bangs.', onGauges: true },
  { id: 'vsvRigging', label: 'Stator vanes misrigged', description: 'The variable stator vanes of the core compressor are set too far open at low speed.', symptoms: 'The front of the core compressor is close to stall at part speed: the surge margin at idle is a third of what it should be, and a quick acceleration stalls the core with a string of bangs, the EGT shooting up while N2 hesitates. Advance the thrust lever slowly.', onGauges: true },
  { id: 'startValve', label: 'Start valve stuck open', description: 'The start valve does not close when the start switch returns to OFF.', symptoms: 'VALVE OPEN after the start, and the starter keeps working against the running engine. Cut the duct air within a minute, APU bleed and engine bleed off, or the starter turbine overspeeds and breaks up.' },
  { id: 'igniters', label: 'Igniters dead', description: 'Neither igniter plug gives a spark.', symptoms: 'The core turns and fuel flows, but there is no light-off: the EGT stays cold and fuel collects in the engine. Start lever to CUTOFF and motor it dry.' },
  { id: 'oilLeak', label: 'Oil leak', description: 'Oil is being lost from a seal in the oil system.', symptoms: 'Oil quantity falls steadily, then the pressure collapses. Keep running and a main bearing fails and the core seizes.', onGauges: true },
  { id: 'reverserJam', label: 'Reverser jammed', description: 'One reverser sleeve sticks after it unlocks.', symptoms: 'REV UNLKD stays on and the reverser never reaches full deployment, so the control allows only reverse idle. Stow it and stop with the brakes.' },
];
