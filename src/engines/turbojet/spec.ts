import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';

/** The operator's panel of the turbojet, as data. */

/** shaft speeds as fractions of 100 % */
export const N_IDLE = 0.4;
export const N_STARTER_CUTOUT = 0.38;
/** jet pipe temperature limits, deg C */
export const EGT_LIMIT = 720;
export const EGT_START_LIMIT = 780;

export const controlGroups: ControlGroupSpec[] = [
  { id: 'electrical', label: 'Electrical', dock: 'main' },
  { id: 'starting', label: 'Starting', dock: 'main' },
  { id: 'fuel', label: 'Fuel', dock: 'main' },
  { id: 'engine', label: 'Thrust', dock: 'main' },
  { id: 'environment', label: 'Conditions', dock: 'environment' },
];

const d = INPUT_DEFAULTS;

export const controls: ControlSpec[] = [
  { id: 'master', label: 'Master', kind: 'toggle', group: 'electrical', default: d.master, states: ['OFF', 'ON'], hint: 'Connects the battery: it feeds the starter motor, the igniters and the tank pump.' },
  { id: 'generator', label: 'Generator', kind: 'toggle', group: 'electrical', default: d.generator, states: ['OFF', 'ON'], hint: 'Once the engine runs, the starter motor is driven by it and becomes the generator that recharges the battery.' },
  { id: 'lpPump', label: 'Tank pump', kind: 'toggle', group: 'electrical', default: d.lpPump, states: ['OFF', 'ON'], hint: 'Low-pressure pump in the tank. It feeds the engine-driven pump, which cannot draw fuel up on its own at any real flow.' },
  {
    id: 'starter',
    label: 'Starter',
    kind: 'selector',
    group: 'starting',
    default: d.starter,
    options: [
      { value: 0, label: 'OFF' },
      { value: 1, label: 'MOTOR' },
      { value: 2, label: 'START' },
    ],
    hint: 'START turns the engine and fires the igniters; it drops out by itself at 38 %. MOTOR turns the engine without ignition, to blow unburned fuel out.',
  },
  { id: 'igniters', label: 'Igniters', kind: 'toggle', group: 'starting', default: d.igniters, states: ['AUTO', 'ON'], hint: 'AUTO: the igniters spark only during a start. ON: they spark all the time, for relighting an engine that the airstream is already turning.' },
  { id: 'hpCock', label: 'HP fuel cock', kind: 'toggle', group: 'fuel', default: d.hpCock, states: ['SHUT', 'OPEN'], hint: 'The tap between the fuel control and the burners. Opened during the start once air is flowing; shutting it is how the engine is stopped.' },
  {
    id: 'fuelControl',
    label: 'Fuel control',
    kind: 'toggle',
    group: 'fuel',
    default: d.fuelControl,
    states: ['GOVERNED', 'DIRECT'],
    hint: 'GOVERNED: the lever asks for a speed and the fuel control unit gets there as fast as the engine can stand. DIRECT: the lever is a fuel tap and nothing protects the engine from you.',
  },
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
    ends: ['FULL', 'IDLE'],
    format: (v, sim) => (sim.inputs.fuelControl > 0.5 ? `${Math.round(v * 100)} % fuel` : `${Math.round((N_IDLE + (1 - N_IDLE) * v) * 100)} % rpm`),
    hint: 'Sets the shaft speed the fuel control holds, from idle (40 %) to full speed. Thrust rises much faster than speed: half the thrust is in the last 15 %.',
  },

  { id: 'airspeed', label: 'Airspeed', kind: 'slider', group: 'environment', default: d.airspeed, min: 0, max: 280, step: 5, quantity: 'speed', hint: 'Speed of the air arriving at the intake, as in flight. It rams air into the engine but also has to be paid for: thrust is what the jet adds to that speed.' },
  { id: 'altitude', label: 'Altitude', kind: 'slider', group: 'environment', default: d.altitude, min: 0, max: 11000, step: 100, quantity: 'altitude', hint: 'Pressure altitude. Thin air means less mass flow and less thrust, but cold air is easier to compress.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -30, max: 45, step: 1, quantity: 'temperature', hint: 'Sea-level air temperature. On a hot day the same shaft speed compresses less and the turbine runs hotter.' },
  { id: 'warmup', label: 'Thermal speed', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up the heating and cooling of the heavy metal parts and the oil. 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Engine' },
  { id: 'output', label: '', columns: 3 },
  { id: 'gas', label: 'Gas path' },
  { id: 'oil', label: 'Oil', columns: 3 },
  { id: 'fuel', label: 'Fuel' },
  { id: 'electrical', label: 'Electrical' },
];

export const gauges: GaugeSpec[] = [
  { id: 'n', label: 'Shaft speed', kind: 'dial', source: 'n', quantity: 'percent', min: 0, max: 1.1, size: 'large', group: 'power', decimals: 1, ranges: [{ from: N_IDLE - 0.01, to: 1, status: 'good' }], redline: 1.03, note: '100 % is 13,800 rev/min' },
  {
    id: 'egt', label: 'Jet pipe temperature', kind: 'dial', source: 'egt', quantity: 'temperature', min: 0, max: 900, size: 'large', group: 'power',
    ranges: [{ from: 250, to: EGT_LIMIT, status: 'good' }, { from: EGT_LIMIT, to: EGT_START_LIMIT, status: 'warning' }, { from: EGT_START_LIMIT, to: 900, status: 'critical' }], redline: EGT_LIMIT,
    note: 'Measured behind the turbine, because nothing survives in front of it. 720 °C is the running limit; 780 °C is allowed briefly while starting.',
  },
  { id: 'thrust', label: 'Thrust', kind: 'readout', source: 'thrust', quantity: 'force', min: 0, max: 16000, group: 'output' },
  { id: 'fuelFlow', label: 'Fuel flow', kind: 'readout', source: 'fuelFlow', quantity: 'fuelMassFlow', min: 0, max: 0.47, group: 'output' },
  { id: 'airFlow', label: 'Air flow', kind: 'readout', source: 'airFlow', quantity: 'massFlow', min: 0, max: 25, group: 'output' },

  { id: 'pr', label: 'Compressor pressure ratio', kind: 'readout', source: 'pr', quantity: 'ratio', min: 1, max: 6.5, group: 'gas', note: 'delivery pressure over the pressure at the compressor face' },
  { id: 'surgeMargin', label: 'Surge margin', kind: 'readout', source: 'surgeMargin', quantity: 'percent', min: 0, max: 0.6, group: 'gas', note: 'how much of the pressure rise the compressor can hold at this speed is still in hand; it surges at zero' },
  { id: 'tet', label: 'Turbine entry temperature', kind: 'readout', source: 'tet', quantity: 'temperature', min: 0, max: 1100, group: 'gas', note: 'the hottest point of the cycle and what limits the engine; no instrument can live there, so the jet pipe temperature stands in for it' },
  { id: 'p3', label: 'Compressor delivery', kind: 'readout', source: 'p3', quantity: 'pressure', min: 0, max: 6e5, group: 'gas', note: 'absolute pressure behind the last compressor stage' },
  { id: 'jetVelocity', label: 'Jet velocity', kind: 'readout', source: 'jetVelocity', quantity: 'velocity', min: 0, max: 650, group: 'gas', note: 'speed of the gas leaving the nozzle; thrust is mass flow times what the engine adds to its speed' },
  { id: 'tsfc', label: 'Fuel per thrust, g/(kN·s)', kind: 'readout', source: 'tsfc', quantity: 'none', min: 0, max: 60, group: 'gas', decimals: 1, note: 'grams of fuel burned each second for each kilonewton of thrust: the efficiency of the engine as a thrust maker. It is at its best near full speed.' },

  {
    id: 'oilPressure', label: 'Oil pressure', kind: 'dial', source: 'oilPressure', quantity: 'pressure', min: 0, max: 5e5, size: 'small', group: 'oil', decimals: 1,
    ranges: [{ from: 0, to: 1e5, status: 'critical' }, { from: 1e5, to: 2e5, status: 'warning' }, { from: 2e5, to: 4e5, status: 'good' }, { from: 4e5, to: 5e5, status: 'critical' }],
  },
  { id: 'oilTemp', label: 'Oil temperature', kind: 'dial', source: 'oilTemp', quantity: 'temperature', min: 0, max: 160, size: 'small', group: 'oil', ranges: [{ from: 30, to: 125, status: 'good' }, { from: 125, to: 160, status: 'critical' }], redline: 125 },
  { id: 'oilQty', label: 'Oil quantity', kind: 'readout', source: 'oilQty', quantity: 'volume', min: 0, max: 9, group: 'oil' },

  { id: 'fuelPressure', label: 'Tank pump pressure', kind: 'readout', source: 'fuelPressure', quantity: 'pressure', min: 0, max: 2e5, group: 'fuel' },
  { id: 'fuelQty', label: 'Fuel on board', kind: 'readout', source: 'fuelQty', quantity: 'volume', min: 0, max: 600, group: 'fuel', decimals: 0 },

  { id: 'volts', label: 'Bus voltage', kind: 'readout', source: 'volts', quantity: 'voltage', min: 0, max: 30, group: 'electrical' },
  { id: 'amps', label: 'Battery current', kind: 'readout', source: 'amps', quantity: 'current', min: -800, max: 120, group: 'electrical', note: 'negative while discharging; the starter takes several hundred amperes' },
  { id: 'battery', label: 'Battery charge', kind: 'readout', source: 'battery', quantity: 'percent', min: 0, max: 1, group: 'electrical' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'starter', label: 'STARTER', level: 'info', hint: 'The starter motor is turning the engine.', active: (o) => o.starter > 0.5 },
  { id: 'ignition', label: 'IGNITION', level: 'info', hint: 'The igniter plugs are sparking.', active: (o) => o.igniting > 0.5 },
  { id: 'bleed', label: 'BLEED OPEN', level: 'info', hint: 'The bleed valve is letting air out of the middle of the compressor. It keeps the front stages from stalling at low speed and shuts at 80 %.', active: (o) => o.bleed > 0.5 && o.n > 0.05 },
  { id: 'accel', label: 'ACCEL LIMIT', level: 'info', hint: 'The fuel control is holding the fuel flow back: more would surge the compressor or overheat the turbine.', active: (o) => o.limited > 0.5 && o.running > 0.5 },
  { id: 'surge', label: 'SURGE', level: 'alert', hint: 'The compressor has stalled and the flow through it is breaking down. Reduce the fuel flow at once.', active: (o) => o.surging > 0.25 },
  { id: 'flameout', label: 'FLAME OUT', level: 'alert', hint: 'Fuel is being supplied but nothing is burning.', active: (o, sim) => o.lit < 0.5 && sim.inputs.hpCock > 0.5 && o.n > 0.03 && o.fuelFlow > 0.003 },
  { id: 'egt', label: 'EGT HIGH', level: 'alert', hint: 'The jet pipe temperature is over its limit: the turbine blades are being overheated.', active: (o) => o.egt > (o.running > 0.5 ? EGT_LIMIT + 5 : EGT_START_LIMIT) },
  { id: 'overspeed', label: 'OVERSPEED', level: 'alert', hint: 'Above 103 %. The stress in the discs goes with the square of the speed.', active: (o) => o.n > 1.03 },
  { id: 'oil', label: 'OIL PRESS', level: 'alert', hint: 'Oil pressure is below the minimum. Shut down before the shaft bearings fail.', active: (o) => o.n > 0.25 && o.oilPressure < 1e5 },
  { id: 'fuelPress', label: 'FUEL PRESS', level: 'warn', hint: 'No pressure from the tank pump. The engine can idle without it but will starve at any higher fuel flow.', active: (o, sim) => o.fuelPressure < 0.5e5 && sim.inputs.hpCock > 0.5 },
  { id: 'pooled', label: 'FUEL IN ENGINE', level: 'warn', hint: 'Unburned fuel is lying in the combustion chamber and the jet pipe. Motor the engine with the HP cock shut to blow it out before another start.', active: (o) => o.pooled > 0.03 && o.lit < 0.5 },
  { id: 'gen', label: 'GENERATOR', level: 'warn', hint: 'The battery is not being charged. Switch the generator on.', active: (o) => o.running > 0.5 && o.volts > 1 && o.volts < 26.5 },
  { id: 'fuel', label: 'LOW FUEL', level: 'warn', hint: 'Less than fifty litres left.', active: (o) => o.fuelQty < 50 },
  { id: 'turbine', label: 'TURBINE DAMAGE', level: 'alert', hint: 'The turbine blades have been overheated and have lost their shape. Reset the bench to repair.', active: (o) => o.turbineDamage > 0.03 },
  { id: 'seized', label: 'SEIZED', level: 'alert', hint: 'A bearing has failed and the rotor is locked. Reset the bench.', active: (o) => o.seized > 0.5 },
];

export const faults: FaultSpec[] = [
  { id: 'igniters', label: 'Igniters dead', description: 'Neither igniter plug gives a spark.', symptoms: 'The engine turns and fuel flows, but there is no light-up: the jet pipe temperature stays cold and fuel collects in the engine. Shut the HP cock and motor it dry.' },
  { id: 'weakBattery', label: 'Worn-out battery', description: 'The battery shows a healthy voltage but holds only a fraction of its charge.', symptoms: 'The start begins normally, then the battery gives up just after light-up, at the speeds where the engine most needs the starter’s help. It hangs below idle, slows, and the jet pipe temperature climbs: a hung start. Shut the HP cock.', onGauges: true },
  { id: 'bleedClosed', label: 'Bleed valve stuck shut', description: 'The bleed valve does not open at low speed.', symptoms: 'Fine at full speed. Below 80 % the front compressor stages are near stall: the surge margin is small, and a quick acceleration through 60 % ends in a surge.', onGauges: true },
  { id: 'bleedOpen', label: 'Bleed valve stuck open', description: 'The bleed valve does not shut at 80 %.', symptoms: 'Compressed air is thrown away at high speed: full speed gives about a seventh less thrust, and every kilonewton costs more fuel.', onGauges: true },
  { id: 'fod', label: 'Compressor damage', description: 'A bird or a stone has gone through the compressor and bent its blades.', symptoms: 'Less air flow and pressure for the same speed, a hotter turbine, less thrust, and a compressor that surges when the engine is accelerated.', onGauges: true },
  { id: 'inletIce', label: 'Intake icing', description: 'Ice on the intake lip and the first vanes disturbs the air entering the compressor.', symptoms: 'The compressor meets uneven air: its surge margin shrinks and it can surge at a power it normally holds without trouble.', onGauges: true },
  { id: 'lpPump', label: 'Tank pump failed', description: 'The low-pressure pump in the tank has stopped.', symptoms: 'No tank pump pressure. The engine still idles, but cannot get the fuel to accelerate: it hangs at low speed however far the lever is pushed.', onGauges: true },
  { id: 'oilLeak', label: 'Oil leak', description: 'Oil is being lost rapidly.', symptoms: 'Oil quantity falls, then the pressure collapses. Keep running and a shaft bearing fails and the rotor seizes.', onGauges: true },
];
