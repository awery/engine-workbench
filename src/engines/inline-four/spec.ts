import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import { IDLE_RPM, REDLINE_RPM } from './params';

/** The operator's panel of the turbocharged four on its dynamometer, as data. */

/** torque the brake takes at full lever, N m */
export const BRAKE_MAX = 400;
/** coolant temperature at which the warning comes on, deg C */
export const COOLANT_LIMIT = 118;

export const controlGroups: ControlGroupSpec[] = [
  { id: 'ignition', label: 'Ignition', dock: 'main' },
  { id: 'drive', label: 'Pedals', dock: 'main' },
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
    hint: 'ON powers the control unit, which runs the pump in the tank for two seconds. Hold START to crank; it springs back to ON. In ROAD mode the starter turns only with the clutch pedal down.',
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
    hint: 'The first 60 % of its travel opens the throttle plate; the rest asks the turbocharger for boost. Released, the control unit holds the idle speed by itself.',
  },
  {
    id: 'clutch',
    label: 'Clutch',
    kind: 'lever',
    group: 'drive',
    default: d.clutch,
    min: 0,
    max: 1,
    step: 0.005,
    color: '#5b6470',
    ends: ['PRESSED', 'RELEASED'],
    format: (v) => (v > 0.85 ? 'free' : v < 0.3 ? 'engaged' : `${Math.round(v * 100)} %`),
    hint: 'Pressed, it frees the engine from what it drives. Let it up slowly: it begins to bite a little past half-way, and slipping it is how a car moves off from rest.',
  },
  {
    id: 'brake',
    label: 'Brake',
    kind: 'lever',
    group: 'drive',
    default: d.brake,
    min: 0,
    max: 1,
    step: 0.005,
    color: '#c0392f',
    ends: ['MAX', 'OFF'],
    format: (v, sim, units) => (sim.inputs.dynoMode === 3 ? `${Math.round(v * 100)} %` : units === 'imperial' ? `${Math.round((v * BRAKE_MAX) / 1.35582)} lb·ft` : `${Math.round(v * BRAKE_MAX)} N·m`),
    hint: 'In BRAKE mode, the torque the dynamometer takes from the engine. In ROAD mode, the car\'s own brake pedal.',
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
      { value: 3, label: 'ROAD' },
    ],
    hint: 'FREE: no load. BRAKE: the brake lever sets the load. HOLD: the dynamometer keeps the speed you set. ROAD: it behaves like a 1450 kg car behind a six-speed gearbox, starting at rest.',
  },
  { id: 'holdRpm', label: 'Held speed', kind: 'slider', group: 'dyno', default: d.holdRpm, min: 500, max: 6500, step: 50, quantity: 'rpm', hint: 'The speed the dynamometer keeps in HOLD mode.' },
  {
    id: 'gear',
    label: 'Gear',
    kind: 'selector',
    group: 'dyno',
    default: d.gear,
    options: [
      { value: 0, label: 'N' },
      { value: 1, label: '1' },
      { value: 2, label: '2' },
      { value: 3, label: '3' },
      { value: 4, label: '4' },
      { value: 5, label: '5' },
      { value: 6, label: '6' },
    ],
    hint: 'ROAD mode only. Press the clutch before changing gear, or the gears refuse to mesh.',
  },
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
    hint: 'Added to the spark advance the control unit has chosen. Under boost the engine is already at its knock limit: more advance only brings knock.',
  },
  {
    id: 'boostTrim',
    label: 'Boost trim',
    kind: 'slider',
    group: 'tuning',
    default: d.boostTrim,
    min: -0.6,
    max: 0.4,
    step: 0.05,
    format: (v, _sim, units) => (units === 'imperial' ? signed(v * 14.5038, ' psi', 1) : signed(v, ' bar', 2)),
    hint: 'Added to the charge pressure the control unit asks for at full pedal. More boost is more torque, until knock, the turbocharger\'s limits or the overboost cut at 2.9 bar stop it.',
  },
  {
    id: 'camMode',
    label: 'Intake cam',
    kind: 'selector',
    group: 'tuning',
    default: d.camMode,
    options: [
      { value: 0, label: 'MAP' },
      { value: 1, label: 'RETARD' },
      { value: 2, label: 'ADVANCE' },
    ],
    hint: 'MAP: the control unit moves the intake camshaft with speed and load. RETARD and ADVANCE hold it at either end of its 50° of travel, to see what the phaser is for.',
  },

  { id: 'altitude', label: 'Altitude', kind: 'slider', group: 'environment', default: d.altitude, min: 0, max: 4500, step: 50, quantity: 'altitude', hint: 'Thinner air: the turbocharger spins faster to make up for it, until its own speed limit. A turbocharged engine keeps its power higher than one without.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -25, max: 40, step: 1, quantity: 'temperature', hint: 'Sea-level air temperature. A cold engine needs more fuel and idles faster.' },
  { id: 'warmup', label: 'Thermal speed', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up heating and cooling only, so you need not wait ten minutes for the engine to warm. 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Power' },
  { id: 'output', label: '', columns: 3 },
  { id: 'turbo', label: 'Turbocharger and camshaft' },
  { id: 'mixture', label: 'Mixture and spark' },
  { id: 'drive', label: 'Clutch and road' },
  { id: 'temps', label: 'Temperatures' },
  { id: 'oil', label: 'Oil', columns: 3 },
  { id: 'fuel', label: 'Fuel' },
  { id: 'electrical', label: 'Electrical and cooling' },
];

const BAR = 1e5;

export const gauges: GaugeSpec[] = [
  { id: 'rpm', label: 'Engine speed', kind: 'dial', source: 'rpm', quantity: 'rpm', min: 0, max: 7000, size: 'large', group: 'power', ranges: [{ from: 600, to: REDLINE_RPM, status: 'good' }], redline: REDLINE_RPM },
  {
    id: 'map', label: 'Manifold pressure', kind: 'dial', source: 'map', quantity: 'manifoldPressure', min: 0, max: 300e3, size: 'large', group: 'power', decimals: 0,
    ranges: [{ from: 101e3, to: 240e3, status: 'good' }, { from: 240e3, to: 290e3, status: 'warning' }], redline: 290e3, note: 'absolute: the green arc is boost, the red line the overboost cut',
  },
  { id: 'torque', label: 'Torque', kind: 'readout', source: 'torque', quantity: 'torque', min: -60, max: 450, group: 'output' },
  { id: 'power', label: 'Power', kind: 'readout', source: 'power', quantity: 'power', min: 0, max: 200e3, group: 'output' },
  { id: 'load', label: 'Throttle plate', kind: 'readout', source: 'plate', quantity: 'percent', min: 0, max: 1, group: 'output' },

  { id: 'turboRpm', label: 'Turbocharger speed', kind: 'dial', source: 'turboRpm', quantity: 'rpm', min: 0, max: 220000, size: 'small', group: 'turbo', ranges: [{ from: 0, to: 200000, status: 'good' }, { from: 200000, to: 220000, status: 'warning' }] },
  { id: 'boost', label: 'Charge pressure', kind: 'bars', source: ['boost', 'boostTarget'], quantity: 'manifoldPressure', min: 80e3, max: 260e3, group: 'turbo', barLabels: ['NOW', 'SET'], note: 'ahead of the throttle, and what the control unit wants there' },
  { id: 'wastegate', label: 'Wastegate open', kind: 'readout', source: 'wastegate', quantity: 'percent', min: 0, max: 1, group: 'turbo', note: 'open lets the exhaust bypass the turbine' },
  { id: 'cam', label: 'Intake cam advance', kind: 'readout', source: 'camPhase', quantity: 'angle', min: 0, max: 50, group: 'turbo', decimals: 0 },

  { id: 'lambda', label: 'Lambda', kind: 'bars', source: ['lambda'], quantity: 'ratio', min: 0.7, max: 1.3, group: 'mixture', barLabels: ['λ'], ranges: [{ from: 0.97, to: 1.03, status: 'good' }] },
  { id: 'trim', label: 'Fuel trim', kind: 'readout', source: 'trim', quantity: 'percent', min: -0.25, max: 0.25, group: 'mixture' },
  { id: 'spark', label: 'Spark advance', kind: 'readout', source: 'spark', quantity: 'angle', min: -10, max: 50, group: 'mixture', decimals: 0, note: 'degrees of crank before top dead centre' },
  { id: 'knockRetard', label: 'Knock retard', kind: 'readout', source: 'knockRetard', quantity: 'angle', min: 0, max: 12, group: 'mixture', note: 'advance taken away because the knock sensor heard detonation' },

  { id: 'dynoRpm', label: 'Clutch disc speed', kind: 'readout', source: 'dynoRpm', quantity: 'rpm', min: 0, max: 7000, group: 'drive', note: 'the dynamometer, or the gearbox in ROAD mode' },
  { id: 'clutchTemp', label: 'Clutch temperature', kind: 'readout', source: 'clutchTemp', quantity: 'temperature', min: 0, max: 400, group: 'drive' },
  { id: 'speed', label: 'Road speed', kind: 'readout', source: 'speed', quantity: 'speed', min: 0, max: 70, group: 'drive' },
  { id: 'sprint', label: '0–100 km/h, s', kind: 'readout', source: 'sprint', quantity: 'none', min: 0, max: 30, group: 'drive', decimals: 1, note: 'ROAD mode: timed from rest' },

  {
    id: 'coolant', label: 'Coolant', kind: 'dial', source: 'coolant', quantity: 'temperature', min: 0, max: 140, size: 'small', group: 'temps',
    ranges: [{ from: 80, to: 108, status: 'good' }, { from: 108, to: COOLANT_LIMIT, status: 'warning' }, { from: COOLANT_LIMIT, to: 140, status: 'critical' }], redline: COOLANT_LIMIT,
  },
  {
    id: 'oilTemp', label: 'Oil temperature', kind: 'dial', source: 'oilTemp', quantity: 'temperature', min: 0, max: 170, size: 'small', group: 'temps',
    ranges: [{ from: 70, to: 135, status: 'good' }, { from: 135, to: 150, status: 'warning' }, { from: 150, to: 170, status: 'critical' }], redline: 150,
  },
  { id: 'egt', label: 'Exhaust gas temperature', kind: 'bars', source: ['egt', 'turbineOut'], quantity: 'temperature', min: 0, max: 1050, group: 'temps', barLabels: ['IN', 'OUT'], note: 'ahead of the turbine and behind it: the drop is the work it took' },
  { id: 'chargeTemp', label: 'Charge air', kind: 'bars', source: ['compressorTemp', 'chargeTemp'], quantity: 'temperature', min: 0, max: 160, group: 'temps', barLabels: ['HOT', 'COOL'], note: 'leaving the compressor, and after the intercooler' },

  {
    id: 'oilPressure', label: 'Oil pressure', kind: 'dial', source: 'oilPressure', quantity: 'pressure', min: 0, max: 6 * BAR, size: 'small', group: 'oil', decimals: 1,
    ranges: [{ from: 0, to: 0.7 * BAR, status: 'critical' }, { from: 0.7 * BAR, to: 1.5 * BAR, status: 'warning' }, { from: 1.5 * BAR, to: 5 * BAR, status: 'good' }],
  },
  { id: 'oilQty', label: 'Oil quantity', kind: 'readout', source: 'oilQty', quantity: 'volume', min: 0, max: 4.7, group: 'oil' },
  { id: 'coolantLevel', label: 'Coolant level', kind: 'readout', source: 'coolantLevel', quantity: 'percent', min: 0, max: 1, group: 'oil' },

  { id: 'railPressure', label: 'Rail pressure', kind: 'dial', source: 'railPressure', quantity: 'pressure', min: 0, max: 250 * BAR, size: 'small', group: 'fuel', decimals: 0, ranges: [{ from: 35 * BAR, to: 220 * BAR, status: 'good' }], note: 'the cam-driven pump feeds the injectors in the head' },
  { id: 'fuelFlow', label: 'Fuel flow', kind: 'readout', source: 'fuelFlowL', quantity: 'volumeFlow', min: 0, max: 0.018, group: 'fuel', decimals: 1 },
  { id: 'fuelQty', label: 'Fuel in the tank', kind: 'readout', source: 'fuelQty', quantity: 'volume', min: 0, max: 55, group: 'fuel' },
  { id: 'airFlow', label: 'Air flow', kind: 'readout', source: 'airFlow', quantity: 'gramFlow', min: 0, max: 0.18, group: 'fuel', note: 'what the air-flow meter ahead of the compressor measures' },

  { id: 'volts', label: 'System voltage', kind: 'readout', source: 'volts', quantity: 'voltage', min: 0, max: 16, group: 'electrical' },
  { id: 'amps', label: 'Battery current', kind: 'readout', source: 'amps', quantity: 'current', min: -300, max: 80, group: 'electrical', note: 'negative while discharging' },
  { id: 'fan', label: 'Radiator fan', kind: 'readout', source: 'fan', quantity: 'percent', min: 0, max: 1, group: 'electrical' },
  { id: 'thermostat', label: 'Thermostat', kind: 'readout', source: 'thermostat', quantity: 'percent', min: 0, max: 1, group: 'electrical', note: 'how far it has opened the way to the radiator' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'starter', label: 'STARTER', level: 'info', hint: 'The starter motor is engaged.', active: (o) => o.starter > 0.5 },
  { id: 'mil', label: 'CHECK ENGINE', level: 'warn', hint: 'The control unit has stored a fault code: see the message for which. It stays on until the ignition is switched off.', active: (o) => o.mil > 0.5 },
  { id: 'oil', label: 'OIL PRESS', level: 'alert', hint: 'Oil pressure is too low for a running engine. Switch off before the bearings, and the turbocharger shaft, are damaged.', active: (o) => o.rpm > 400 && o.oilPressure < 0.7 * BAR },
  { id: 'hot', label: 'COOLANT HOT', level: 'alert', hint: 'The coolant is above its limit. Take the load off and let the engine idle; if it boils, the system empties.', active: (o) => o.coolant > COOLANT_LIMIT },
  { id: 'boost', label: 'BOOST', level: 'good', hint: 'The charge pressure is above the atmosphere: the turbocharger is filling the cylinders with more air than they could draw in themselves.', active: (o) => o.map > o.ambient + 10e3 },
  { id: 'overboost', label: 'OVERBOOST', level: 'alert', hint: 'The manifold pressure is far beyond what the control unit allows. It cuts the fuel until the pressure falls back.', active: (o) => o.overboost > 0.5 },
  { id: 'surge', label: 'SURGE', level: 'warn', hint: 'The compressor is asked for more pressure than it can hold at this flow: the air beats back through the wheel in a flutter.', active: (o) => o.surge > 0.4 },
  { id: 'knock', label: 'KNOCK', level: 'alert', hint: 'The knock sensor hears detonation and the control unit is taking spark advance and boost away.', active: (o) => o.knockRetard > 1.5 || o.knock > 0.5 },
  { id: 'limit', label: 'REV LIMIT', level: 'warn', hint: `The control unit is cutting the fuel to keep the engine below ${REDLINE_RPM} rpm.`, active: (o) => o.revLimit > 0.5 },
  { id: 'cut', label: 'FUEL CUT', level: 'good', hint: 'Over-run: the pedal is released and something is still turning the engine, so the injectors are switched off altogether.', active: (o) => o.dfco > 0.5 },
  { id: 'loop', label: 'CLOSED LOOP', level: 'good', hint: 'The oxygen sensor is steering the mixture. Not during warm-up, at full power or on the over-run.', active: (o) => o.closedLoop > 0.5 },
  { id: 'slip', label: 'CLUTCH SLIP', level: 'info', hint: 'The two sides of the clutch are turning at different speeds: it is passing torque by friction, and heating.', active: (o) => o.slipping > 0.5 },
  { id: 'fan', label: 'FAN', level: 'info', hint: 'The electric radiator fan is running.', active: (o) => o.fan > 0.06 },
  { id: 'volts', label: 'BATTERY', level: 'warn', hint: 'The alternator is not charging: the engine is running on the battery alone.', active: (o) => o.ecu > 0.5 && o.rpm > IDLE_RPM - 150 && o.charging < 0.5 },
  { id: 'fuel', label: 'LOW FUEL', level: 'warn', hint: 'Less than six litres left.', active: (o) => o.fuelQty < 6 },
  { id: 'seized', label: 'SEIZED', level: 'alert', hint: 'The engine has seized. Reset the bench.', active: (o) => o.seized > 0.5 },
];

export const faults: FaultSpec[] = [
  { id: 'wastegate', label: 'Wastegate stuck shut', description: 'The wastegate flap has seized in its bore and no longer opens.', symptoms: 'All the exhaust goes through the turbine, so boost comes early and does not stop: under full pedal above about 2500 rpm it climbs past the limit, the control unit cuts the fuel, the pressure falls, and the engine surges on and off against the cut. An overboost code is stored.', onGauges: true },
  { id: 'boostLeak', label: 'Split charge-air hose', description: 'A hose between the intercooler and the throttle has split.', symptoms: 'At idle nothing shows. Under boost the air escapes: the turbocharger spins faster and hotter to make up for it, the boost still falls short, and an underboost code follows. The air was metered on its way in, so the mixture also goes rich.', onGauges: true },
  { id: 'diverter', label: 'Diverter valve failed', description: 'The valve that lets the charge go round again when the throttle shuts stays closed.', symptoms: 'Every time the pedal comes up after boost, the trapped air has nowhere to go but back through the compressor: a rapid flutter, the turbocharger loses its speed, and the next boost comes late.', onGauges: true },
  { id: 'camPhaser', label: 'Cam phaser stuck', description: 'The phaser on the intake camshaft is jammed at its retarded stop.', symptoms: 'The engine still runs, but the intake valves close late at every speed: less torque low down, where an early close traps the charge, and less economy at part load. The control unit sees the camshaft not following and stores a timing code.', onGauges: true },
  { id: 'deadCoil', label: 'Dead ignition coil', description: 'The coil on cylinder 3 gives no spark.', symptoms: 'A shaking idle and a quarter of the torque missing: with four cylinders each one matters. The unburned charge goes down the exhaust, a misfire code for cylinder 3 is stored, and the oxygen sensor, fooled by the extra oxygen, makes the other three run rich.', onGauges: true },
  { id: 'lowOctane', label: 'Low-octane fuel', description: 'The tank holds fuel of too low an octane rating.', symptoms: 'Fine at light load. Under boost the end gas detonates; the knock sensor hears it and the control unit takes away spark advance and boost, which costs much of the torque.', onGauges: true },
  { id: 'clutch', label: 'Worn clutch', description: 'The clutch lining is worn thin and its springs have weakened.', symptoms: 'It holds at light load, then slips as soon as the turbocharger delivers its torque: the engine speed flares up without the load following, and the clutch heats until it smells.', onGauges: true },
  { id: 'thermostat', label: 'Thermostat stuck open', description: 'The thermostat never closes the way to the radiator.', symptoms: 'The coolant runs through the radiator from cold, so the engine takes far longer to warm and in cool air never reaches its working temperature: more fuel than it should, a weak heater in a car, and, after a while, a code for the thermostat.', onGauges: true },
  { id: 'oilLoss', label: 'Oil loss', description: 'Oil is being lost rapidly.', symptoms: 'The quantity falls, then the pressure flickers and collapses. The cam phaser, which needs oil pressure to move, drops back to its stop first; keep running and the bearings fail and the engine seizes.', onGauges: true },
  { id: 'flatBattery', label: 'Flat battery', description: 'The battery is almost discharged.', symptoms: 'The starter solenoid clicks, the voltage collapses and the engine barely turns. Without enough voltage the control unit cannot fire the injectors or the coils either.', onGauges: true },
];
