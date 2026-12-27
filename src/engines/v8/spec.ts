import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import { IDLE_RPM, REDLINE_RPM } from './params';

/** The operator's panel of the V8 on its dynamometer, as data. */

/** torque the brake takes at full lever, N m */
export const BRAKE_MAX = 700;
/** coolant temperature at which the warning comes on, deg C */
export const COOLANT_LIMIT = 118;

export const controlGroups: ControlGroupSpec[] = [
  { id: 'ignition', label: 'Ignition', dock: 'main' },
  { id: 'drive', label: 'Pedal and brake', dock: 'main' },
  { id: 'dyno', label: 'Dynamometer', dock: 'main' },
  { id: 'tuning', label: 'Calibration', dock: 'main' },
  { id: 'environment', label: 'Conditions', dock: 'environment' },
];

const d = INPUT_DEFAULTS;

const signed = (v: number, unit: string, decimals = 0) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(decimals)}${unit}`;

export const controls: ControlSpec[] = [
  {
    id: 'ignition',
    label: 'Key',
    kind: 'selector',
    group: 'ignition',
    default: d.ignition,
    options: [
      { value: 0, label: 'OFF' },
      { value: 1, label: 'ON' },
      { value: 2, label: 'START', momentary: true, returnsTo: 1 },
    ],
    hint: 'ON powers the control unit, which runs the fuel pump for two seconds to fill the rail. Hold START to crank; it springs back to ON.',
  },
  {
    id: 'throttle',
    label: 'Accelerator',
    kind: 'lever',
    group: 'drive',
    default: d.throttle,
    min: 0,
    max: 1,
    step: 0.005,
    color: '#2b2d31',
    ends: ['FLOOR', 'RELEASED'],
    quantity: 'percent',
    hint: 'Opens the throttle plate. Released, the control unit holds the idle speed by itself.',
  },
  {
    id: 'brake',
    label: 'Brake load',
    kind: 'lever',
    group: 'drive',
    default: d.brake,
    min: 0,
    max: 1,
    step: 0.005,
    color: '#c0392f',
    ends: ['MAX', 'OFF'],
    format: (v, _sim, units) => (units === 'imperial' ? `${Math.round((v * BRAKE_MAX) / 1.35582)} lb·ft` : `${Math.round(v * BRAKE_MAX)} N·m`),
    hint: 'Torque the dynamometer takes from the engine in BRAKE mode, like a hill that gets steeper. Too much of it at idle stalls the engine.',
  },
  {
    id: 'dynoMode',
    label: 'Mode',
    kind: 'selector',
    group: 'dyno',
    default: d.dynoMode,
    options: [
      { value: 0, label: 'FREE' },
      { value: 1, label: 'BRAKE' },
      { value: 2, label: 'HOLD' },
    ],
    hint: 'FREE: no load, the engine revs as it likes. BRAKE: the lever sets the load. HOLD: the dynamometer keeps the speed you set whatever the pedal does, taking the torque or even driving the engine.',
  },
  { id: 'holdRpm', label: 'Held speed', kind: 'slider', group: 'dyno', default: d.holdRpm, min: 500, max: 6500, step: 50, quantity: 'rpm', hint: 'The speed the dynamometer keeps in HOLD mode. Sweep it with the pedal on the floor to trace the torque curve.' },
  {
    id: 'sparkTrim',
    label: 'Spark trim',
    kind: 'slider',
    group: 'tuning',
    default: d.sparkTrim,
    min: -15,
    max: 15,
    step: 1,
    format: (v) => signed(v, '°'),
    hint: 'Added to the spark advance the control unit has chosen. More advance gains torque up to a point, then the engine knocks; less wastes the heat into the exhaust.',
  },
  {
    id: 'fuelTrim',
    label: 'Fuel trim',
    kind: 'slider',
    group: 'tuning',
    default: d.fuelTrim,
    min: -0.3,
    max: 0.3,
    step: 0.01,
    format: (v) => signed(v * 100, ' %'),
    hint: 'Richer or leaner than the control unit would make it. While this is off zero the oxygen sensors are ignored, so the mixture really changes.',
  },

  { id: 'altitude', label: 'Altitude', kind: 'slider', group: 'environment', default: d.altitude, min: 0, max: 4500, step: 50, quantity: 'altitude', hint: 'Thinner air fills the cylinders less: torque falls roughly in step with the air pressure.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -25, max: 40, step: 1, quantity: 'temperature', hint: 'Sea-level air temperature. A cold engine needs more fuel, idles faster and has thick oil.' },
  { id: 'warmup', label: 'Thermal speed', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up heating and cooling only, so you need not wait ten minutes for the engine to warm. 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Power' },
  { id: 'output', label: '', columns: 3 },
  { id: 'mixture', label: 'Mixture and spark' },
  { id: 'temps', label: 'Temperatures' },
  { id: 'oil', label: 'Oil', columns: 3 },
  { id: 'fuel', label: 'Fuel' },
  { id: 'electrical', label: 'Electrical and cooling' },
];

const BAR = 1e5;

export const gauges: GaugeSpec[] = [
  { id: 'rpm', label: 'Engine speed', kind: 'dial', source: 'rpm', quantity: 'rpm', min: 0, max: 7000, size: 'large', group: 'power', ranges: [{ from: 550, to: REDLINE_RPM, status: 'good' }], redline: REDLINE_RPM },
  { id: 'map', label: 'Manifold pressure', kind: 'dial', source: 'map', quantity: 'manifoldPressure', min: 0, max: 105e3, size: 'large', group: 'power', decimals: 0 },
  { id: 'torque', label: 'Torque', kind: 'readout', source: 'torque', quantity: 'torque', min: -150, max: 650, group: 'output' },
  { id: 'power', label: 'Power', kind: 'readout', source: 'power', quantity: 'power', min: 0, max: 340e3, group: 'output' },
  { id: 'load', label: 'Throttle plate', kind: 'readout', source: 'plate', quantity: 'percent', min: 0, max: 1, group: 'output' },

  { id: 'lambda', label: 'Lambda', kind: 'bars', source: ['lambdaL', 'lambdaR'], quantity: 'ratio', min: 0.7, max: 1.3, group: 'mixture', barLabels: ['L', 'R'], ranges: [{ from: 0.97, to: 1.03, status: 'good' }] },
  { id: 'trim', label: 'Fuel trim', kind: 'bars', source: ['trimL', 'trimR'], quantity: 'percent', min: -0.25, max: 0.25, group: 'mixture', barLabels: ['L', 'R'], ranges: [{ from: -0.1, to: 0.1, status: 'good' }] },
  { id: 'spark', label: 'Spark advance', kind: 'readout', source: 'spark', quantity: 'angle', min: -10, max: 50, group: 'mixture', decimals: 0, note: 'degrees of crank before top dead centre' },
  { id: 'knockRetard', label: 'Knock retard', kind: 'readout', source: 'knockRetard', quantity: 'angle', min: 0, max: 12, group: 'mixture', note: 'advance taken away because the knock sensor heard detonation' },

  {
    id: 'coolant', label: 'Coolant', kind: 'dial', source: 'coolant', quantity: 'temperature', min: 0, max: 140, size: 'small', group: 'temps',
    ranges: [{ from: 80, to: 108, status: 'good' }, { from: 108, to: COOLANT_LIMIT, status: 'warning' }, { from: COOLANT_LIMIT, to: 140, status: 'critical' }], redline: COOLANT_LIMIT,
  },
  {
    id: 'oilTemp', label: 'Oil temperature', kind: 'dial', source: 'oilTemp', quantity: 'temperature', min: 0, max: 170, size: 'small', group: 'temps',
    ranges: [{ from: 70, to: 135, status: 'good' }, { from: 135, to: 150, status: 'warning' }, { from: 150, to: 170, status: 'critical' }], redline: 150,
  },
  { id: 'egt', label: 'Exhaust gas temperature', kind: 'bars', source: ['egtL', 'egtR'], quantity: 'temperature', min: 0, max: 1000, group: 'temps', barLabels: ['L', 'R'] },

  {
    id: 'oilPressure', label: 'Oil pressure', kind: 'dial', source: 'oilPressure', quantity: 'pressure', min: 0, max: 6 * BAR, size: 'small', group: 'oil', decimals: 1,
    ranges: [{ from: 0, to: 0.7 * BAR, status: 'critical' }, { from: 0.7 * BAR, to: 1.5 * BAR, status: 'warning' }, { from: 1.5 * BAR, to: 5 * BAR, status: 'good' }],
  },
  { id: 'oilQty', label: 'Oil quantity', kind: 'readout', source: 'oilQty', quantity: 'volume', min: 0, max: 5.7, group: 'oil' },
  { id: 'coolantLevel', label: 'Coolant level', kind: 'readout', source: 'coolantLevel', quantity: 'percent', min: 0, max: 1, group: 'oil' },

  { id: 'fuelFlow', label: 'Fuel flow', kind: 'dial', source: 'fuelFlowL', quantity: 'volumeFlow', min: 0, max: 0.035, size: 'small', group: 'fuel', decimals: 1 },
  { id: 'fuelPressure', label: 'Rail pressure', kind: 'dial', source: 'fuelPressure', quantity: 'pressure', min: 0, max: 5 * BAR, size: 'small', group: 'fuel', decimals: 1, ranges: [{ from: 3.5 * BAR, to: 4.4 * BAR, status: 'good' }] },
  { id: 'fuelQty', label: 'Fuel in the tank', kind: 'readout', source: 'fuelQty', quantity: 'volume', min: 0, max: 60, group: 'fuel' },
  { id: 'airFlow', label: 'Air flow', kind: 'readout', source: 'airFlow', quantity: 'gramFlow', min: 0, max: 0.34, group: 'fuel', note: 'what the air-flow meter measures; the control unit works the fuel out from it' },

  { id: 'volts', label: 'System voltage', kind: 'readout', source: 'volts', quantity: 'voltage', min: 0, max: 16, group: 'electrical' },
  { id: 'amps', label: 'Battery current', kind: 'readout', source: 'amps', quantity: 'current', min: -400, max: 80, group: 'electrical', note: 'negative while discharging' },
  { id: 'fan', label: 'Radiator fan', kind: 'readout', source: 'fan', quantity: 'percent', min: 0, max: 1, group: 'electrical' },
  { id: 'thermostat', label: 'Thermostat', kind: 'readout', source: 'thermostat', quantity: 'percent', min: 0, max: 1, group: 'electrical', note: 'how far it has opened the way to the radiator' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'starter', label: 'STARTER', level: 'info', hint: 'The starter motor is engaged.', active: (o) => o.starter > 0.5 },
  { id: 'mil', label: 'CHECK ENGINE', level: 'warn', hint: 'The control unit has stored a fault code: see the message for which. It stays on until the ignition is switched off.', active: (o) => o.mil > 0.5 },
  { id: 'oil', label: 'OIL PRESS', level: 'alert', hint: 'Oil pressure is too low for a running engine. Switch off before the bearings are damaged.', active: (o) => o.rpm > 400 && o.oilPressure < 0.7 * BAR },
  { id: 'hot', label: 'COOLANT HOT', level: 'alert', hint: 'The coolant is above its limit. Take the load off and let the engine idle; if it boils, the system empties.', active: (o) => o.coolant > COOLANT_LIMIT },
  { id: 'knock', label: 'KNOCK', level: 'alert', hint: 'The knock sensor hears detonation and the control unit is taking spark advance away.', active: (o) => o.knockRetard > 1.5 || o.knock > 0.5 },
  { id: 'limit', label: 'REV LIMIT', level: 'warn', hint: `The control unit is cutting the fuel to keep the engine below ${REDLINE_RPM} rpm.`, active: (o) => o.revLimit > 0.5 },
  { id: 'cut', label: 'FUEL CUT', level: 'good', hint: 'Over-run: the pedal is released and something is still turning the engine, so the injectors are switched off altogether.', active: (o) => o.dfco > 0.5 },
  { id: 'loop', label: 'CLOSED LOOP', level: 'good', hint: 'The oxygen sensors are steering the mixture. Not during warm-up, at full power or on the over-run.', active: (o) => o.closedLoop > 0.5 },
  { id: 'fan', label: 'FAN', level: 'info', hint: 'The electric radiator fan is running.', active: (o) => o.fan > 0.06 },
  { id: 'volts', label: 'BATTERY', level: 'warn', hint: 'The alternator is not charging: the engine is running on the battery alone.', active: (o) => o.ecu > 0.5 && o.rpm > IDLE_RPM - 150 && o.charging < 0.5 },
  { id: 'fuel', label: 'LOW FUEL', level: 'warn', hint: 'Less than six litres left.', active: (o) => o.fuelQty < 6 },
  { id: 'seized', label: 'SEIZED', level: 'alert', hint: 'The engine has seized. Reset the bench.', active: (o) => o.seized > 0.5 },
];

export const faults: FaultSpec[] = [
  { id: 'deadCoil', label: 'Dead ignition coil', description: 'The coil of cylinder 7 gives no spark.', symptoms: 'A lumpy idle and an eighth of the torque missing. The check-engine light comes on with a misfire code for cylinder 7; the left bank runs cooler, and its oxygen sensor, fooled by the unburned air, makes the other three cylinders of that bank rich.', onGauges: true },
  { id: 'cloggedInjector', label: 'Clogged injector', description: 'The injector of cylinder 4 delivers less than half its fuel.', symptoms: 'Cylinder 4 runs too lean to fire at idle and light load. The right bank trims rich to make up for it and ends with a lean code; near full power the cylinder fires again, weakly.', onGauges: true },
  { id: 'vacuumLeak', label: 'Vacuum leak', description: 'A split hose lets air into the manifold that the air-flow meter never saw.', symptoms: 'At idle the unmeasured air is a large share: the control unit closes the throttle to hold the speed, both fuel trims climb to their limit, and lean codes follow. At full throttle the leak hardly matters.', onGauges: true },
  { id: 'weakPump', label: 'Weak fuel pump', description: 'The pump in the tank can no longer hold the rail pressure at high flow.', symptoms: 'Normal at idle. As the load rises the rail pressure sags, the trims climb, and at full power the engine goes lean, loses its torque and misfires.', onGauges: true },
  { id: 'lowOctane', label: 'Low-octane fuel', description: 'The tank holds fuel of too low an octane rating.', symptoms: 'Fine at light load. At full throttle the end gas detonates; the knock sensor hears it and the control unit takes away up to twelve degrees of advance, which costs torque and heats the exhaust.', onGauges: true },
  { id: 'thermostat', label: 'Thermostat stuck shut', description: 'The thermostat never opens the way to the radiator.', symptoms: 'The engine warms up as usual and then keeps going: the fan runs flat out to no effect, the coolant boils and vents, the head gasket fails, and with the coolant gone the engine seizes.', onGauges: true },
  { id: 'belt', label: 'Broken accessory belt', description: 'The belt that drives the water pump and the alternator has snapped.', symptoms: 'The battery light comes on and the voltage drops as the battery carries the load alone. With no coolant circulating the engine overheats within minutes.', onGauges: true },
  { id: 'oilLoss', label: 'Oil loss', description: 'Oil is being lost rapidly.', symptoms: 'The quantity falls, then the pressure flickers and collapses. Keep running and the bearings fail and the engine seizes.', onGauges: true },
  { id: 'flatBattery', label: 'Flat battery', description: 'The battery is almost discharged.', symptoms: 'The starter solenoid clicks, the voltage collapses and the engine barely turns. Without enough voltage the control unit cannot fire the injectors or the coils either.', onGauges: true },
];
