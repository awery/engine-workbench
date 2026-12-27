import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import { PITCH_MANUAL_MAX, PITCH_MANUAL_MIN } from './params';

/** The operator's panel of the flat-four, as data. */

export const controlGroups: ControlGroupSpec[] = [
  { id: 'electrical', label: 'Electrical', dock: 'main' },
  { id: 'ignition', label: 'Ignition', dock: 'main' },
  { id: 'fuel', label: 'Fuel', dock: 'main' },
  { id: 'engine', label: 'Engine controls', dock: 'main' },
  { id: 'propeller', label: 'Propeller pitch', dock: 'main' },
  { id: 'environment', label: 'Conditions', dock: 'environment' },
];

const d = INPUT_DEFAULTS;

export const controls: ControlSpec[] = [
  { id: 'master', label: 'Master', kind: 'toggle', group: 'electrical', default: d.master, states: ['OFF', 'ON'], hint: 'Connects the battery. Needed for the starter and the boost pump, but not for the ignition.' },
  { id: 'alternator', label: 'Alternator', kind: 'toggle', group: 'electrical', default: d.alternator, states: ['OFF', 'ON'], hint: 'Lets the alternator charge the battery once the engine runs.' },
  { id: 'fuelPump', label: 'Boost pump', kind: 'toggle', group: 'electrical', default: d.fuelPump, states: ['OFF', 'ON'], hint: 'Electric fuel pump. Fills the carburettor before starting.' },
  {
    id: 'ignition',
    label: 'Magnetos',
    kind: 'selector',
    group: 'ignition',
    default: d.ignition,
    options: [
      { value: 0, label: 'OFF' },
      { value: 1, label: 'R' },
      { value: 2, label: 'L' },
      { value: 3, label: 'BOTH' },
      { value: 4, label: 'START', momentary: true, returnsTo: 3 },
    ],
    hint: 'Selects which magnetos fire. Hold START to crank the engine; it springs back to BOTH.',
  },
  { id: 'fuelValve', label: 'Fuel valve', kind: 'toggle', group: 'fuel', default: d.fuelValve, states: ['OFF', 'ON'], hint: 'Fuel selector between the tank and the engine.' },
  { id: 'prime', label: 'Primer', kind: 'action', group: 'fuel', default: 0, hint: 'One stroke of the hand primer: a squirt of fuel straight into the intake ports.', format: (_v, sim) => `${sim.outputs.primerCount ?? 0} strokes` },
  { id: 'throttle', label: 'Throttle', kind: 'lever', group: 'engine', default: d.throttle, min: 0, max: 1, step: 0.005, color: '#2b2d31', ends: ['OPEN', 'IDLE'], quantity: 'percent', hint: 'Opens the throttle plate: more air, and with it more fuel.' },
  { id: 'prop', label: 'Propeller', kind: 'lever', group: 'engine', default: d.prop, min: 0, max: 1, step: 0.005, color: '#2a62c4', ends: ['HIGH RPM', 'LOW RPM'], format: (v) => `${Math.round((1400 + 1300 * v) / 10) * 10} rpm`, hint: 'Sets the speed the governor holds by changing blade pitch. Forward is fine pitch and high rpm.' },
  { id: 'mixture', label: 'Mixture', kind: 'lever', group: 'engine', default: d.mixture, min: 0, max: 1, step: 0.005, color: '#c0392f', ends: ['RICH', 'CUT-OFF'], quantity: 'percent', hint: 'Trims the fuel flow. Fully back cuts the fuel off, which is how the engine is stopped.' },
  { id: 'carbHeat', label: 'Carb heat', kind: 'toggle', group: 'engine', default: d.carbHeat, states: ['COLD', 'HOT'], hint: 'Feeds the carburettor with air heated by the exhaust to melt or prevent ice.' },
  { id: 'propManual', label: 'Pitch control', kind: 'toggle', group: 'propeller', default: d.propManual, states: ['GOVERNOR', 'MANUAL'], hint: 'Governor: constant speed, pitch adjusts itself. Manual: you set the blade angle directly and see what it does to thrust.' },
  { id: 'pitchManual', label: 'Blade pitch', kind: 'slider', group: 'propeller', default: d.pitchManual, min: PITCH_MANUAL_MIN, max: PITCH_MANUAL_MAX, step: 0.5, quantity: 'angle', decimals: 1, hint: 'Blade angle at three-quarter radius, used when pitch control is MANUAL.' },

  { id: 'airspeed', label: 'Airspeed', kind: 'slider', group: 'environment', default: d.airspeed, min: 0, max: 80, step: 1, quantity: 'speed', hint: 'Speed of the air arriving at the propeller, as in flight. Zero is a static run on the ground.' },
  { id: 'altitude', label: 'Altitude', kind: 'slider', group: 'environment', default: d.altitude, min: 0, max: 4500, step: 50, quantity: 'altitude', hint: 'Pressure altitude. Thinner air means less power and a richer mixture unless you lean.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -25, max: 40, step: 1, quantity: 'temperature', hint: 'Sea-level air temperature. Cold makes starting harder; hot costs power and cooling.' },
  { id: 'humidity', label: 'Humidity', kind: 'slider', group: 'environment', default: d.humidity, min: 0, max: 1, step: 0.01, quantity: 'percent', hint: 'Damp air can ice up the carburettor at low power, even well above freezing.' },
  { id: 'warmup', label: 'Thermal speed', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up heating and cooling only, so you need not wait ten minutes for the oil to warm. 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Power' },
  { id: 'output', label: '', columns: 3 },
  { id: 'temps', label: 'Temperatures' },
  { id: 'oil', label: 'Oil', columns: 3 },
  { id: 'fuel', label: 'Fuel' },
  { id: 'propeller', label: 'Propeller' },
  { id: 'electrical', label: 'Electrical and air' },
];

const PSI = 6894.76;

export const gauges: GaugeSpec[] = [
  { id: 'rpm', label: 'Engine speed', kind: 'dial', source: 'rpm', quantity: 'rpm', min: 0, max: 3200, size: 'large', group: 'power', ranges: [{ from: 500, to: 2700, status: 'good' }], redline: 2700 },
  { id: 'map', label: 'Manifold pressure', kind: 'dial', source: 'map', quantity: 'manifoldPressure', min: 30e3, max: 105e3, size: 'large', group: 'power', decimals: 1 },
  { id: 'thrust', label: 'Thrust', kind: 'readout', source: 'thrust', quantity: 'force', min: 0, max: 4500, group: 'output' },
  { id: 'power', label: 'Shaft power', kind: 'readout', source: 'power', quantity: 'power', min: 0, max: 140e3, group: 'output' },
  { id: 'torque', label: 'Torque', kind: 'readout', source: 'torque', quantity: 'torque', min: 0, max: 500, group: 'output' },

  {
    id: 'cht', label: 'Cylinder head temperature', kind: 'bars', source: ['cht1', 'cht2', 'cht3', 'cht4'], quantity: 'temperature', min: 0, max: 280, group: 'temps', barLabels: ['1', '2', '3', '4'],
    ranges: [{ from: 65, to: 225, status: 'good' }, { from: 225, to: 260, status: 'warning' }, { from: 260, to: 280, status: 'critical' }], redline: 260,
  },
  { id: 'egt', label: 'Exhaust gas temperature', kind: 'bars', source: ['egt1', 'egt2', 'egt3', 'egt4'], quantity: 'temperature', min: 300, max: 900, group: 'temps', barLabels: ['1', '2', '3', '4'] },

  {
    id: 'oilPressure', label: 'Oil pressure', kind: 'dial', source: 'oilPressure', quantity: 'pressure', min: 0, max: 115 * PSI, size: 'small', group: 'oil', decimals: 1,
    ranges: [{ from: 0, to: 25 * PSI, status: 'critical' }, { from: 25 * PSI, to: 60 * PSI, status: 'warning' }, { from: 60 * PSI, to: 95 * PSI, status: 'good' }, { from: 95 * PSI, to: 115 * PSI, status: 'critical' }],
  },
  {
    id: 'oilTemp', label: 'Oil temperature', kind: 'dial', source: 'oilTemp', quantity: 'temperature', min: 0, max: 140, size: 'small', group: 'oil',
    ranges: [{ from: 40, to: 118, status: 'good' }, { from: 118, to: 140, status: 'critical' }], redline: 118,
  },
  { id: 'oilQty', label: 'Oil quantity', kind: 'readout', source: 'oilQty', quantity: 'volume', min: 0, max: 7.5, group: 'oil' },

  { id: 'fuelFlow', label: 'Fuel flow', kind: 'dial', source: 'fuelFlow', quantity: 'fuelFlow', min: 0, max: 0.0132, size: 'small', group: 'fuel', decimals: 1 },
  { id: 'fuelPressure', label: 'Fuel pressure', kind: 'dial', source: 'fuelPressure', quantity: 'pressure', min: 0, max: 8 * PSI, size: 'small', group: 'fuel', decimals: 2, ranges: [{ from: 0.5 * PSI, to: 8 * PSI, status: 'good' }] },
  { id: 'fuelQty', label: 'Fuel on board', kind: 'readout', source: 'fuelQty', quantity: 'volume', min: 0, max: 40, group: 'fuel' },
  { id: 'afr', label: 'Air to fuel ratio', kind: 'readout', source: 'afr', quantity: 'ratio', min: 8, max: 20, group: 'fuel', decimals: 1, note: '15 : 1 burns completely; best power is near 12.5 : 1' },

  { id: 'pitch', label: 'Blade pitch', kind: 'readout', source: 'pitch', quantity: 'angle', min: 0, max: 45, group: 'propeller' },
  { id: 'bladeAlpha', label: 'Blade angle of attack', kind: 'readout', source: 'bladeAlpha', quantity: 'angle', min: -10, max: 30, group: 'propeller', note: 'at three-quarter radius; the blade stalls above about 13°' },
  { id: 'slipstream', label: 'Slipstream speed', kind: 'readout', source: 'slipstream', quantity: 'speed', min: 0, max: 80, group: 'propeller' },
  { id: 'propEff', label: 'Propeller efficiency', kind: 'readout', source: 'propEff', quantity: 'percent', min: 0, max: 1, group: 'propeller', note: 'thrust power over shaft power; zero when standing still' },

  { id: 'volts', label: 'Bus voltage', kind: 'readout', source: 'volts', quantity: 'voltage', min: 0, max: 16, group: 'electrical' },
  { id: 'amps', label: 'Battery current', kind: 'readout', source: 'amps', quantity: 'current', min: -400, max: 60, group: 'electrical', note: 'negative while discharging' },
  { id: 'battery', label: 'Battery charge', kind: 'readout', source: 'battery', quantity: 'percent', min: 0, max: 1, group: 'electrical' },
  { id: 'carbTemp', label: 'Carburettor throat', kind: 'readout', source: 'carbTemp', quantity: 'temperature', min: -30, max: 60, group: 'electrical', note: 'ice can form below freezing in damp air' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'starter', label: 'STARTER', level: 'info', hint: 'The starter motor is engaged.', active: (o) => o.starter > 0.5 },
  { id: 'oil', label: 'OIL PRESS', level: 'alert', hint: 'Oil pressure is below the minimum for a running engine. Shut down before the bearings are damaged.', active: (o) => o.rpm > 400 && o.oilPressure < 25 * PSI },
  { id: 'cht', label: 'CHT HIGH', level: 'alert', hint: 'A cylinder head is too hot. Reduce power, richen the mixture, increase airflow.', active: (o) => o.chtMax > 245 },
  { id: 'knock', label: 'DETONATION', level: 'alert', hint: 'The charge is exploding instead of burning smoothly. Reduce power and richen the mixture at once.', active: (o) => o.knock > 0.25 },
  { id: 'overspeed', label: 'OVERSPEED', level: 'alert', hint: 'Above the 2700 rpm limit. Coarsen the pitch or close the throttle.', active: (o) => o.rpm > 2760 },
  { id: 'ice', label: 'CARB ICE', level: 'warn', hint: 'Ice is narrowing the carburettor throat. Apply carburettor heat.', active: (o) => o.carbIce > 0.12 },
  { id: 'stall', label: 'BLADE STALL', level: 'warn', hint: 'The blades meet the air at too steep an angle and have stalled: lots of torque, little thrust.', active: (o) => o.bladeStall > 0.5 && o.rpm > 300 },
  { id: 'flood', label: 'FLOODED', level: 'warn', hint: 'Liquid fuel is lying in the intake. Use the flooded-start procedure.', active: (o) => o.film > 0.0045 && o.running < 0.5 },
  { id: 'volts', label: 'LOW VOLTS', level: 'warn', hint: 'The battery is not being charged. Check the alternator switch.', active: (o) => o.rpm > 1000 && o.volts > 1 && o.volts < 12.9 },
  { id: 'fuel', label: 'LOW FUEL', level: 'warn', hint: 'Less than five litres left.', active: (o) => o.fuelQty < 5 },
  { id: 'seized', label: 'SEIZED', level: 'alert', hint: 'The engine has seized. Reset the bench.', active: (o) => o.seized > 0.5 },
];

export const faults: FaultSpec[] = [
  { id: 'magLeft', label: 'Left magneto dead', description: 'The left magneto gives no spark.', symptoms: 'No start, because only the left magneto has the impulse coupling used for starting. Running: a normal magneto drop on BOTH, and the engine dies if you select L.' },
  { id: 'magRight', label: 'Right magneto dead', description: 'The right magneto gives no spark.', symptoms: 'Starts normally. On BOTH the engine loses a little power and EGT rises; it dies if you select R during the run-up check.' },
  { id: 'fouledPlug', label: 'Fouled spark plug', description: 'The bottom plug of cylinder 3 is shorted out by lead and carbon deposits.', symptoms: 'Fine on BOTH. On the magneto that fires this plug, cylinder 3 stops firing: rough running, a large rpm drop, and EGT 3 falls away.' },
  { id: 'carbIce', label: 'Carburettor icing', description: 'Conditions in which ice forms quickly in the carburettor throat.', symptoms: 'Manifold pressure and rpm sag over about half a minute and the engine eventually dies. Carb heat first makes it run rougher as the ice melts, then power returns.', onGauges: true },
  { id: 'oilLeak', label: 'Oil leak', description: 'Oil is being lost rapidly.', symptoms: 'Oil quantity falls, then pressure flickers and collapses. Keep running and the bearings fail and the engine seizes.', onGauges: true },
  { id: 'airFilter', label: 'Clogged air filter', description: 'The intake filter is almost blocked.', symptoms: 'Low manifold pressure and power at full throttle, and a very rich mixture. Carb heat bypasses the filter and restores most of the power.', onGauges: true },
  { id: 'stuckValve', label: 'Stuck exhaust valve', description: 'The exhaust valve of cylinder 2 does not close fully.', symptoms: 'Cylinder 2 has no compression: rough running, vibration, low power, a cool EGT 2 and popping back through the exhaust.', onGauges: true },
  { id: 'fuelLine', label: 'Blocked fuel line', description: 'No fuel reaches the carburettor.', symptoms: 'Fuel pressure falls to zero. The engine runs on for a short while on the fuel in the float chamber, then dies. The primer is dry too.', onGauges: true },
  { id: 'lowOctane', label: 'Low-octane fuel', description: 'The tank holds fuel of far too low an octane rating.', symptoms: 'Fine at low power. At high power the end gas detonates: a rattling knock, rising CHT, and engine damage if you persist. A richer mixture and less throttle help.', onGauges: true },
  { id: 'flatBattery', label: 'Flat battery', description: 'The battery is almost discharged.', symptoms: 'The starter solenoid clicks, the voltage collapses and the engine barely turns. The ignition would work, if only the engine could be turned.', onGauges: true },
];
