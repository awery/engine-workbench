import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import { PITCH_MANUAL_MAX, PITCH_MANUAL_MIN } from './params';

/** The operator's panel of the nine-cylinder radial, as data. */

/** the mixture lever's notches, as marked on the quadrant */
const MIXTURE_DETENTS = ['CUT-OFF', 'AUTO LEAN', 'AUTO RICH'];

export const controlGroups: ControlGroupSpec[] = [
  { id: 'electrical', label: 'Switches', dock: 'main' },
  { id: 'ignition', label: 'Ignition and starting', dock: 'main' },
  { id: 'fuel', label: 'Fuel', dock: 'main' },
  { id: 'engine', label: 'Engine controls', dock: 'main' },
  { id: 'ground', label: 'On the ground', dock: 'main' },
  { id: 'environment', label: 'Conditions', dock: 'environment' },
  { id: 'propeller', label: 'Propeller pitch', dock: 'environment' },
];

const d = INPUT_DEFAULTS;
const PSI = 6894.76;
const INHG = 3386.39;

/** Speed the counterweight propeller's governor holds for a lever position. */
export function governedRpm(lever: number): number {
  return 1600 + 700 * lever;
}

export const controls: ControlSpec[] = [
  { id: 'master', label: 'Master', kind: 'toggle', group: 'electrical', default: d.master, states: ['OFF', 'ON'], hint: 'Connects the 24 V battery. Needed for the starter and the booster coil, not for the magnetos.' },
  { id: 'generator', label: 'Generator', kind: 'toggle', group: 'electrical', default: d.generator, states: ['OFF', 'ON'], hint: 'Lets the generator charge the battery. It cuts in at about 1400 rpm.' },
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
    ],
    hint: 'Selects which magnetos fire. Each cylinder has two plugs, one in the front of the head and one in the back: the right magneto fires the front plugs, the left magneto the rear ones.',
  },
  {
    id: 'starter',
    label: 'Starter',
    kind: 'selector',
    group: 'ignition',
    default: d.starter,
    options: [
      { value: 0, label: 'OFF' },
      { value: 1, label: 'START', momentary: true, returnsTo: 0 },
      { value: 2, label: 'START + BOOST', momentary: true, returnsTo: 0 },
    ],
    hint: 'Hold to crank. The booster coil sends a shower of sparks through the left magneto, because at cranking speed the magnetos themselves spark too feebly. Release as soon as the engine fires.',
  },
  { id: 'fuelValve', label: 'Fuel selector', kind: 'toggle', group: 'electrical', default: d.fuelValve, states: ['OFF', 'ON'], hint: 'Opens the line from the tank to the engine.' },
  { id: 'wobble', label: 'Wobble pump', kind: 'action', group: 'fuel', default: 0, hint: 'One stroke of the hand pump beside the seat. It fills the carburettor and gives the primer pressure, up to about 5 psi, before the engine-driven pump takes over.', format: (_v, sim) => `${((sim.outputs.fuelPressure ?? 0) / PSI).toFixed(1)} psi` },
  { id: 'prime', label: 'Primer', kind: 'action', group: 'fuel', default: 0, hint: 'One stroke of the primer: fuel sprayed into the blower case, where the impeller spreads it to all nine cylinders. Needs fuel pressure from the wobble pump.', format: (_v, sim) => `${sim.outputs.primerCount ?? 0} strokes` },
  { id: 'throttle', label: 'Throttle', kind: 'lever', group: 'engine', default: d.throttle, min: 0, max: 1, step: 0.005, color: '#2b2d31', ends: ['OPEN', 'CLOSED'], quantity: 'percent', hint: 'Opens the throttle in the carburettor. Watch the manifold pressure: the supercharger can push it above the outside air pressure.' },
  {
    id: 'prop',
    label: 'Propeller',
    kind: 'lever',
    group: 'engine',
    default: d.prop,
    min: 0,
    max: 1,
    step: 0.005,
    color: '#2a62c4',
    ends: ['INCREASE RPM', 'DECREASE RPM'],
    format: (v) => (v < 0.04 ? 'full coarse' : `${Math.round(governedRpm(v) / 10) * 10} rpm`),
    hint: 'Sets the speed the governor holds. Engine oil pushes the blades to fine pitch; counterweights on the blade roots swing them to coarse when the oil is let out. Fully back holds the blades coarse.',
  },
  {
    id: 'mixture',
    label: 'Mixture',
    kind: 'lever',
    group: 'engine',
    default: d.mixture,
    min: 0,
    max: 2,
    step: 1,
    color: '#c0392f',
    ends: ['RICH', 'CUT-OFF'],
    format: (v) => MIXTURE_DETENTS[Math.round(v)] ?? '',
    hint: 'Three notches. The carburettor corrects the mixture for altitude by itself. AUTO RICH for starting, take-off and climb (it adds fuel above 30 inHg to cool the cylinders); AUTO LEAN only for cruise at 29.7 inHg or less. Idle cut-off stops the engine.',
  },
  { id: 'carbHeat', label: 'Carb heat', kind: 'toggle', group: 'engine', default: d.carbHeat, states: ['COLD', 'HOT'], hint: 'Draws warm air from around the exhaust collector to melt or prevent carburettor ice.' },
  { id: 'cowlFlaps', label: 'Cowl flaps', kind: 'lever', group: 'engine', default: d.cowlFlaps, min: 0, max: 1, step: 0.01, color: '#6b6f76', ends: ['OPEN', 'CLOSED'], quantity: 'percent', hint: 'Open them on the ground and for climb: the cylinders are cooled by air forced between their fins. Close them in cruise.' },
  { id: 'pullThrough', label: 'Pull through', kind: 'action', group: 'ground', default: 0, hint: 'A mechanic pulls a blade down, half a turn at a time, magnetos OFF, in the direction of rotation. Before every start of an engine that has stood: a piston that stops dead has oil above it.', format: (_v, sim) => `${(sim.outputs.handRevs ?? 0).toFixed(1)} turns` },
  { id: 'drainOil', label: 'Drain cylinders', kind: 'action', group: 'ground', default: 0, hint: 'Take a spark plug out of each of the lower cylinders and let the oil that has drained into them run out. The cure for a hydraulic lock.' },
  { id: 'propManual', label: 'Pitch control', kind: 'toggle', group: 'propeller', default: d.propManual, states: ['GOVERNOR', 'MANUAL'], hint: 'Governor: constant speed, the pitch adjusts itself. Manual: you set the blade angle directly, to see what it does.' },
  { id: 'pitchManual', label: 'Blade pitch', kind: 'slider', group: 'propeller', default: d.pitchManual, min: PITCH_MANUAL_MIN, max: PITCH_MANUAL_MAX, step: 0.5, quantity: 'angle', decimals: 1, hint: 'Blade angle at the 42-inch station, used when pitch control is MANUAL. The governor works between 11.5° and 24°.' },

  { id: 'airspeed', label: 'Airspeed', kind: 'slider', group: 'environment', default: d.airspeed, min: 0, max: 75, step: 1, quantity: 'speed', hint: 'Speed of the air arriving at the propeller, as in flight. Zero is a run on the ground, cooled only by the propeller wash.' },
  { id: 'altitude', label: 'Altitude', kind: 'slider', group: 'environment', default: d.altitude, min: 0, max: 5500, step: 50, quantity: 'altitude', hint: 'Pressure altitude. The supercharger keeps the manifold pressure up for a while as the air thins.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -25, max: 40, step: 1, quantity: 'temperature', hint: 'Sea-level air temperature. Cold air is dense: the supercharger can overboost the engine. Cold oil makes starting hard.' },
  { id: 'humidity', label: 'Humidity', kind: 'slider', group: 'environment', default: d.humidity, min: 0, max: 1, step: 0.01, quantity: 'percent', hint: 'Damp air can ice up the carburettor, even well above freezing.' },
  { id: 'standHours', label: 'Stood for', kind: 'slider', group: 'environment', default: d.standHours, min: 0, max: 168, step: 1, format: (v) => (v < 48 ? `${v.toFixed(0)} h` : `${(v / 24).toFixed(1)} days`), hint: 'How long the engine has stood since it last ran. Oil seeps past the rings into the cylinders that hang below the crankcase.' },
  { id: 'warmup', label: 'Thermal speed', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up heating and cooling only, so you need not wait ten minutes for the oil to warm. 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Power' },
  { id: 'output', label: '', columns: 3 },
  { id: 'temps', label: 'Cylinders', columns: 1 },
  { id: 'oil', label: 'Oil', columns: 3 },
  { id: 'fuel', label: 'Fuel' },
  { id: 'propeller', label: 'Propeller' },
  { id: 'electrical', label: 'Electrical and air' },
];

const CYL = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const each = (key: string) => CYL.map((c) => `${key}${c}`);

export const gauges: GaugeSpec[] = [
  { id: 'rpm', label: 'Engine speed', kind: 'dial', source: 'rpm', quantity: 'rpm', min: 0, max: 3000, size: 'large', group: 'power', ranges: [{ from: 500, to: 2200, status: 'good' }, { from: 2200, to: 2300, status: 'warning' }], redline: 2300 },
  {
    id: 'map', label: 'Manifold pressure', kind: 'dial', source: 'map', quantity: 'manifoldPressure', min: 10 * INHG, max: 50 * INHG, size: 'large', group: 'power', decimals: 1,
    ranges: [{ from: 10 * INHG, to: 33.5 * INHG, status: 'good' }, { from: 33.5 * INHG, to: 36.5 * INHG, status: 'warning' }], redline: 36.5 * INHG,
  },
  { id: 'thrust', label: 'Thrust', kind: 'readout', source: 'thrust', quantity: 'force', min: 0, max: 12000, group: 'output' },
  { id: 'power', label: 'Shaft power', kind: 'readout', source: 'power', quantity: 'power', min: 0, max: 380e3, group: 'output' },
  { id: 'torque', label: 'Torque', kind: 'readout', source: 'torque', quantity: 'torque', min: 0, max: 1800, group: 'output' },
  { id: 'blowerPower', label: 'Blower absorbs', kind: 'readout', source: 'blowerPower', quantity: 'power', min: 0, max: 20e3, group: 'output' },
  { id: 'blowerRatio', label: 'Blower pressure ratio', kind: 'readout', source: 'blowerRatio', quantity: 'ratio', min: 1, max: 1.4, group: 'output', decimals: 2 },
  { id: 'chargeTemp', label: 'Charge temperature', kind: 'readout', source: 'chargeTemp', quantity: 'temperature', min: -30, max: 90, group: 'output', note: 'after the impeller, which heats what it compresses' },

  {
    id: 'cht', label: 'Cylinder head temperature', kind: 'bars', source: each('cht'), quantity: 'temperature', min: 0, max: 300, group: 'temps', barLabels: CYL,
    ranges: [{ from: 100, to: 232, status: 'good' }, { from: 232, to: 260, status: 'warning' }, { from: 260, to: 300, status: 'critical' }], redline: 260,
  },
  { id: 'egt', label: 'Exhaust gas temperature', kind: 'bars', source: each('egt'), quantity: 'temperature', min: 200, max: 900, group: 'temps', barLabels: CYL },
  { id: 'oilCyl', label: 'Oil lying in the cylinders', kind: 'bars', source: each('oil'), quantity: 'smallVolume', min: 0, max: 0.5, group: 'temps', barLabels: CYL, ranges: [{ from: 0.18, to: 0.36, status: 'warning' }, { from: 0.36, to: 0.5, status: 'critical' }] },

  {
    id: 'oilPressure', label: 'Oil pressure', kind: 'dial', source: 'oilPressure', quantity: 'pressure', min: 0, max: 120 * PSI, size: 'small', group: 'oil', decimals: 1,
    ranges: [{ from: 0, to: 40 * PSI, status: 'critical' }, { from: 40 * PSI, to: 70 * PSI, status: 'warning' }, { from: 70 * PSI, to: 95 * PSI, status: 'good' }, { from: 95 * PSI, to: 120 * PSI, status: 'critical' }],
  },
  {
    id: 'oilTemp', label: 'Oil temperature', kind: 'dial', source: 'oilTemp', quantity: 'temperature', min: 0, max: 120, size: 'small', group: 'oil',
    ranges: [{ from: 40, to: 85, status: 'good' }, { from: 85, to: 120, status: 'critical' }], redline: 85,
  },
  { id: 'oilQty', label: 'Oil quantity', kind: 'readout', source: 'oilQty', quantity: 'volume', min: 0, max: 22, group: 'oil' },

  { id: 'fuelFlow', label: 'Fuel flow', kind: 'dial', source: 'fuelFlow', quantity: 'fuelFlow', min: 0, max: 0.045, size: 'small', group: 'fuel', decimals: 1 },
  { id: 'fuelPressure', label: 'Fuel pressure', kind: 'dial', source: 'fuelPressure', quantity: 'pressure', min: 0, max: 8 * PSI, size: 'small', group: 'fuel', decimals: 2, ranges: [{ from: 0, to: 3 * PSI, status: 'warning' }, { from: 3 * PSI, to: 6 * PSI, status: 'good' }, { from: 6 * PSI, to: 8 * PSI, status: 'warning' }] },
  { id: 'fuelQty', label: 'Fuel on board', kind: 'readout', source: 'fuelQty', quantity: 'volume', min: 0, max: 200, group: 'fuel' },
  { id: 'afr', label: 'Air to fuel ratio', kind: 'readout', source: 'afr', quantity: 'ratio', min: 8, max: 20, group: 'fuel', decimals: 1, note: '15 : 1 burns completely; AUTO RICH runs near 12 : 1 at take-off' },

  { id: 'pitch', label: 'Blade pitch', kind: 'readout', source: 'pitch', quantity: 'angle', min: 0, max: 40, group: 'propeller', note: 'at the 42-inch station; 11.5° fine stop, 24° coarse stop' },
  { id: 'bladeAlpha', label: 'Blade angle of attack', kind: 'readout', source: 'bladeAlpha', quantity: 'angle', min: -10, max: 30, group: 'propeller', note: 'at three-quarter radius; the blade stalls above about 13°' },
  { id: 'slipstream', label: 'Slipstream speed', kind: 'readout', source: 'slipstream', quantity: 'speed', min: 0, max: 90, group: 'propeller' },
  { id: 'propEff', label: 'Propeller efficiency', kind: 'readout', source: 'propEff', quantity: 'percent', min: 0, max: 1, group: 'propeller', note: 'thrust power over shaft power; zero when standing still' },

  { id: 'volts', label: 'Bus voltage', kind: 'readout', source: 'volts', quantity: 'voltage', min: 0, max: 30, group: 'electrical' },
  { id: 'amps', label: 'Battery current', kind: 'readout', source: 'amps', quantity: 'current', min: -600, max: 80, group: 'electrical', note: 'negative while discharging' },
  { id: 'battery', label: 'Battery charge', kind: 'readout', source: 'battery', quantity: 'percent', min: 0, max: 1, group: 'electrical' },
  { id: 'carbTemp', label: 'Carburettor air', kind: 'readout', source: 'carbTemp', quantity: 'temperature', min: -30, max: 60, group: 'electrical', note: 'ice can form in the throat below freezing in damp air' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'starter', label: 'STARTER', level: 'info', hint: 'The starter is engaged.', active: (o) => o.starter > 0.5 },
  { id: 'booster', label: 'BOOSTER', level: 'info', hint: 'The booster coil is sparking through the left magneto.', active: (o) => o.booster > 0.5 },
  { id: 'lock', label: 'HYDRAULIC LOCK', level: 'alert', hint: 'A piston has come up against oil in its cylinder and cannot rise. Do not force the engine: drain the lower cylinders.', active: (o) => o.locked > 0.5 },
  { id: 'rod', label: 'ROD BENT', level: 'alert', hint: 'A connecting rod has buckled against a cylinder full of oil. The engine must come off for repair: reset the bench.', active: (o) => o.rodBent > 0.5 },
  { id: 'oil', label: 'OIL PRESS', level: 'alert', hint: 'Oil pressure is below the minimum for a running engine. Shut down before the master rod bearing fails.', active: (o) => o.rpm > 400 && o.oilPressure < 40 * PSI },
  { id: 'cht', label: 'CHT HIGH', level: 'alert', hint: 'A cylinder head is above 260 °C. Open the cowl flaps, reduce power, use AUTO RICH.', active: (o) => o.chtMax > 260 },
  { id: 'knock', label: 'DETONATION', level: 'alert', hint: 'The charge is exploding instead of burning. Reduce manifold pressure and select AUTO RICH at once.', active: (o) => o.knock > 0.25 },
  { id: 'overboost', label: 'OVERBOOST', level: 'alert', hint: 'Manifold pressure above the 36.5 inHg take-off limit. Throttle back.', active: (o) => o.map > 37 * INHG && o.rpm > 1000 },
  { id: 'overspeed', label: 'OVERSPEED', level: 'alert', hint: 'Above the 2300 rpm limit.', active: (o) => o.rpm > 2350 },
  { id: 'ice', label: 'CARB ICE', level: 'warn', hint: 'Ice is narrowing the carburettor throat. Apply carburettor heat.', active: (o) => o.carbIce > 0.12 },
  { id: 'flood', label: 'FLOODED', level: 'warn', hint: 'Liquid fuel is lying in the blower case. Clear it: mixture cut-off, throttle open, turn the engine over.', active: (o) => o.film > 0.012 && o.running < 0.5 },
  { id: 'gen', label: 'GENERATOR', level: 'warn', hint: 'The generator is not charging. Switch it on; it cuts in above 1400 rpm.', active: (o) => o.rpm > 1500 && o.generator < 0.5 },
  { id: 'fuel', label: 'LOW FUEL', level: 'warn', hint: 'Less than 20 litres left.', active: (o) => o.fuelQty < 20 },
  { id: 'seized', label: 'SEIZED', level: 'alert', hint: 'The engine has seized. Reset the bench.', active: (o) => o.seized > 0.5 },
];

export const faults: FaultSpec[] = [
  { id: 'hydraulicLock', label: 'Oil in cylinder 5', description: 'Oil has drained past the rings of the bottom cylinder and filled the room above its piston.', symptoms: 'Pulled through by hand, the propeller stops dead after less than a turn. Cranked on the starter, the engine stops as the piston meets the oil; driven hard enough, the link rod bends. Draining the lower cylinders clears it.' },
  { id: 'magLeft', label: 'Left magneto dead', description: 'The left magneto gives no spark.', symptoms: 'No start: the booster coil fires through the left magneto. Once running on R it is fine, with a normal drop, and it dies if you select L.' },
  { id: 'magRight', label: 'Right magneto dead', description: 'The right magneto gives no spark.', symptoms: 'Starts normally. On BOTH it runs on the rear plugs alone: a little less power, hotter exhaust. It dies if you select R during the magneto check.' },
  { id: 'hotMag', label: 'Live magneto', description: 'The earth lead of the right magneto is broken: the switch can no longer ground it.', symptoms: 'Everything seems normal until the dead-cut check: with the switch OFF the engine keeps firing. A propeller turned by hand could start the engine.' },
  { id: 'fouledPlug', label: 'Fouled spark plug', description: 'The rear plug of cylinder 5, one of the two lowest, is shorted out by oil and lead: the one the left magneto fires.', symptoms: 'Fine on BOTH. On L, cylinder 5 stops firing: a rough engine, a large rpm drop and a cold EGT 5.' },
  { id: 'pushRod', label: 'Bent push rod', description: 'The intake push rod of cylinder 3 is bent and no longer opens the valve.', symptoms: 'Cylinder 3 gets no charge: rough running at every power, low power, a cold EGT 3 and CHT 3.', onGauges: true },
  { id: 'carbIce', label: 'Carburettor icing', description: 'Conditions in which ice forms quickly in the carburettor throat.', symptoms: 'Manifold pressure sags, then rpm, and the engine eventually stops. Carb heat makes it rougher for a moment as the ice melts, then power returns.', onGauges: true },
  { id: 'lowOctane', label: 'Low-octane fuel', description: 'The tank holds fuel of a far lower grade than 80/87.', symptoms: 'Fine at low power. At take-off power the end gas detonates: knock, a climbing CHT, and damage if you persist. Less boost and AUTO RICH help.', onGauges: true },
  { id: 'oilLeak', label: 'Oil leak', description: 'Oil is being lost rapidly.', symptoms: 'Oil quantity falls, then the pressure flickers and collapses. Keep running and the master rod bearing fails and the engine seizes.', onGauges: true },
  { id: 'flatBattery', label: 'Flat battery', description: 'The battery is almost discharged.', symptoms: 'The starter barely turns the engine and the booster coil gets too little voltage to spark.', onGauges: true },
];
