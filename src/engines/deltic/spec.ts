import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import { COOLANT_ALARM, CRACK_CYL, DEAD_CYL, IDLE_RPM, LINE_SPEED, OVERSPEED_RPM, PER_BANK, RATED_POWER, RATED_RPM, cylName, handleRpm } from './params';

/** The driver's desk and engine-room panel of the Deltic, as data. */

export const controlGroups: ControlGroupSpec[] = [
  { id: 'switches', label: 'Switches', dock: 'main' },
  { id: 'starting', label: 'Engine start', dock: 'main' },
  { id: 'power', label: 'Power', dock: 'main' },
  { id: 'load', label: 'Load', dock: 'main' },
  { id: 'train', label: 'Train', dock: 'environment' },
  { id: 'environment', label: 'Conditions', dock: 'environment' },
];

const d = INPUT_DEFAULTS;

export const controls: ControlSpec[] = [
  { id: 'battery', label: 'Battery switch', kind: 'toggle', group: 'switches', default: d.battery, states: ['OPEN', 'CLOSED'], hint: 'Connects the 96 volt batteries. Open, nothing on the engine has power.' },
  { id: 'fuelPump', label: 'Control and fuel pump', kind: 'toggle', group: 'switches', default: d.fuelPump, states: ['OFF', 'ON'], hint: 'Powers the control circuits and the electric pump that brings fuel from the tank to the eighteen injection pumps. Switched off, a running engine starves and stops.' },
  { id: 'genField', label: 'Generator field', kind: 'toggle', group: 'switches', default: d.genField, states: ['OFF', 'ON'], hint: 'Excites the main generator. Without a field it gives no current and the engine runs unloaded; switching it off at full power drops the whole load at once.' },
  {
    id: 'start',
    label: 'Start switch',
    kind: 'selector',
    group: 'starting',
    default: d.start,
    options: [
      { value: 1, label: 'PRIME', momentary: true, returnsTo: 0 },
      { value: 0, label: 'OFF' },
      { value: 2, label: 'START', momentary: true, returnsTo: 0 },
    ],
    hint: 'Hold at PRIME to run the oil priming pump until the pressure shows, then hold at START: the batteries drive the main generator as a motor, and it turns the engine. Both spring back to OFF.',
  },
  { id: 'stop', label: 'Stop', kind: 'action', group: 'starting', default: 0, hint: 'The stop button: the governor pulls the fuel racks to no fuel and the engine runs down.' },
  { id: 'resetTrips', label: 'Reset trips', kind: 'action', group: 'starting', default: 0, hint: 'Resets the overspeed trip and the shutdowns for low oil pressure and low water. They stay out until someone comes to the engine and resets them by hand.' },
  {
    id: 'handle',
    label: 'Power handle',
    kind: 'lever',
    group: 'power',
    default: d.handle,
    min: 0,
    max: 100,
    step: 1,
    color: '#c79a2b',
    ends: ['FULL', 'IDLE'],
    // two lines, so that it is no wider than the room under the lever
    format: (v) => `${v < 0.5 ? 'Idle' : `${v.toFixed(0)} %`}\n${Math.round(handleRpm(v / 100) / 10) * 10} rpm`,
    hint: 'It has no notches: the governor holds any speed from 600 to 1500 rpm, and the generator takes a load to match.',
  },
  {
    id: 'load',
    label: 'Generator feeds',
    kind: 'selector',
    group: 'load',
    default: d.load,
    options: [
      { value: 0, label: 'LOAD BANK' },
      { value: 1, label: 'TRAIN' },
    ],
    hint: 'A bank of resistors takes whatever it is given. The motors of a train do not: at a stand they take a large current at a low voltage, and at speed the other way round. Going back to the load bank sets the train aside.',
  },
  {
    id: 'brake',
    label: 'Train brake',
    kind: 'slider',
    group: 'load',
    default: d.brake,
    min: 0,
    max: 1,
    step: 0.05,
    format: (v) => (v < 0.02 ? 'off' : v > 0.98 ? 'full' : `${Math.round(v * 100)} %`),
    hint: 'Brakes the whole train. It also takes the field off the generator, so that nobody pulls against the brakes.',
  },

  { id: 'coaches', label: 'Coaches', kind: 'slider', group: 'train', default: d.coaches, min: 0, max: 14, step: 1, format: (v) => (v < 0.5 ? 'none' : v.toFixed(0)), hint: 'Of 37 tonnes each, behind a locomotive of 101 tonnes with two engines like this one. Eight made a fast train, thirteen a heavy one.' },
  { id: 'gradient', label: 'Gradient', kind: 'slider', group: 'train', default: d.gradient, min: -10, max: 10, step: 1, format: (v) => (Math.abs(v) < 0.5 ? 'level' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(0)} ‰`), hint: 'Metres up for each thousand metres of line. The long climb to Stoke summit on the East Coast main line is 5 to 6 ‰.' },
  { id: 'haste', label: 'Train clock', kind: 'slider', group: 'train', default: d.haste, min: 1, max: 20, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'How much faster than the engine the train lives. A run up to a hundred miles an hour takes some eight minutes; at 1× it takes as long here.' },

  { id: 'altitude', label: 'Altitude', kind: 'slider', group: 'environment', default: d.altitude, min: 0, max: 3000, step: 50, quantity: 'altitude', hint: 'Thinner air. The blower is geared to the engine and cannot turn faster to make up for it, so the air in the cylinders falls with the air outside.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -30, max: 40, step: 1, quantity: 'temperature', hint: 'In the cold the oil is thick: the engine cranks slowly and takes longer to light its fuel.' },
  { id: 'warmup', label: 'Thermal speed', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up heating and cooling, the oil that gathers in the exhaust, and the loss of water through a crack. 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Engine' },
  { id: 'output', label: '', columns: 3 },
  { id: 'governor', label: 'Governor and fuel' },
  { id: 'air', label: 'Scavenge air and exhaust' },
  { id: 'pyro', label: 'Exhaust temperature by cylinder' },
  { id: 'temps', label: 'Water and oil' },
  { id: 'oil', label: '', columns: 3 },
  { id: 'fuel', label: 'Fuel' },
  { id: 'electrical', label: 'Main generator' },
  { id: 'train', label: 'Train' },
  { id: 'battery', label: 'Batteries' },
];

const BAR = 1e5;
const bankSources = (bank: number) => Array.from({ length: PER_BANK }, (_, k) => `egt${bank * PER_BANK + k + 1}`);
const bankLabels = (bank: number) => Array.from({ length: PER_BANK }, (_, k) => cylName(bank * PER_BANK + k));

export const gauges: GaugeSpec[] = [
  { id: 'rpm', label: 'Engine speed', kind: 'dial', source: 'rpm', quantity: 'rpm', min: 0, max: 1800, size: 'large', group: 'power', ranges: [{ from: IDLE_RPM - 15, to: RATED_RPM + 15, status: 'good' }], redline: OVERSPEED_RPM },
  { id: 'boost', label: 'Scavenge pressure', kind: 'dial', source: 'boost', quantity: 'pressure', min: 0, max: 0.4 * BAR, size: 'large', group: 'power', decimals: 2 },
  { id: 'power', label: 'Shaft power', kind: 'readout', source: 'power', quantity: 'power', min: 0, max: 1.05 * RATED_POWER, group: 'output', decimals: 0 },
  { id: 'genPower', label: 'Generator output', kind: 'readout', source: 'genPower', quantity: 'power', min: 0, max: RATED_POWER, group: 'output', decimals: 0 },
  { id: 'speedRef', label: 'Speed asked for', kind: 'readout', source: 'speedRef', quantity: 'rpm', min: 0, max: 1500, group: 'output' },

  { id: 'rack', label: 'Fuel rack', kind: 'readout', source: 'rack', quantity: 'percent', min: 0, max: 1, group: 'governor', note: 'how much fuel each injection gets: the only thing the governor moves' },
  { id: 'lambda', label: 'Air excess (lambda)', kind: 'readout', source: 'lambda', quantity: 'ratio', min: 1, max: 8, group: 'governor', note: 'air in the cylinder over the air the fuel needs; below about 1.4 a diesel smokes', ranges: [{ from: 1, to: 1.4, status: 'warning' }] },
  { id: 'smoke', label: 'Black smoke', kind: 'readout', source: 'smoke', quantity: 'percent', min: 0, max: 1, group: 'governor', note: 'fuel that found no air', ranges: [{ from: 0.3, to: 1, status: 'warning' }] },
  { id: 'blueSmoke', label: 'Blue smoke', kind: 'readout', source: 'blueSmoke', quantity: 'percent', min: 0, max: 1, group: 'governor', note: 'lubricating oil boiling off in the hot exhaust', ranges: [{ from: 0.4, to: 1, status: 'warning' }] },
  { id: 'sfc', label: 'Fuel per kWh', kind: 'readout', source: 'sfc', quantity: 'none', min: 200, max: 360, group: 'governor', decimals: 0, note: 'grams of fuel for each kilowatt-hour at the shaft; lower is better' },
  { id: 'peakPressure', label: 'Peak cylinder pressure', kind: 'readout', source: 'peakPressure', quantity: 'pressure', min: 0, max: 110 * BAR, group: 'governor', decimals: 0 },

  { id: 'exhaustTemp', label: 'Exhaust', kind: 'dial', source: 'exhaustTemp', quantity: 'temperature', min: 0, max: 600, size: 'small', group: 'air', ranges: [{ from: 430, to: 500, status: 'warning' }, { from: 500, to: 600, status: 'critical' }], redline: 500 },
  { id: 'drumOil', label: 'Oil in the collector drum', kind: 'dial', source: 'drumOil', quantity: 'volume', min: 0, max: 12, size: 'small', group: 'air', decimals: 1, ranges: [{ from: 3, to: 5, status: 'warning' }, { from: 5, to: 12, status: 'critical' }], redline: 5 },
  { id: 'blowerRpm', label: 'Blower', kind: 'readout', source: 'blowerRpm', quantity: 'rpm', min: 0, max: 9000, group: 'air', note: 'geared up 5.72 times from the crankshafts' },
  { id: 'airFlow', label: 'Air flow', kind: 'readout', source: 'airFlow', quantity: 'massFlow', min: 0, max: 4, group: 'air', decimals: 2 },
  { id: 'trapped', label: 'Pressure when the ports close', kind: 'readout', source: 'trapped', quantity: 'pressure', min: 0, max: 0.5 * BAR, group: 'air', decimals: 2, note: 'above the air outside: the exhaust has shut first, and the blower has filled the cylinder' },
  { id: 'exhaustPressure', label: 'Exhaust pressure', kind: 'readout', source: 'exhaustPressure', quantity: 'pressure', min: 0, max: 0.1 * BAR, group: 'air', decimals: 3 },

  { id: 'egtA', label: 'A bank', kind: 'bars', source: bankSources(0), quantity: 'temperature', min: 0, max: 500, group: 'pyro', barLabels: bankLabels(0) },
  { id: 'egtB', label: 'B bank', kind: 'bars', source: bankSources(1), quantity: 'temperature', min: 0, max: 500, group: 'pyro', barLabels: bankLabels(1) },
  { id: 'egtC', label: 'C bank', kind: 'bars', source: bankSources(2), quantity: 'temperature', min: 0, max: 500, group: 'pyro', barLabels: bankLabels(2) },

  {
    id: 'coolant', label: 'Cooling water', kind: 'dial', source: 'coolant', quantity: 'temperature', min: 0, max: 120, size: 'small', group: 'temps',
    ranges: [{ from: 60, to: 85, status: 'good' }, { from: 85, to: COOLANT_ALARM, status: 'warning' }, { from: COOLANT_ALARM, to: 120, status: 'critical' }], redline: COOLANT_ALARM,
  },
  {
    id: 'oilTemp', label: 'Oil temperature', kind: 'dial', source: 'oilTemp', quantity: 'temperature', min: 0, max: 130, size: 'small', group: 'temps',
    ranges: [{ from: 50, to: 98, status: 'good' }, { from: 98, to: 108, status: 'warning' }, { from: 108, to: 130, status: 'critical' }], redline: 108,
  },
  {
    id: 'oilPressure', label: 'Oil pressure', kind: 'dial', source: 'oilPressure', quantity: 'pressure', min: 0, max: 6 * BAR, size: 'small', group: 'oil', decimals: 1,
    ranges: [{ from: 0, to: 0.8 * BAR, status: 'critical' }, { from: 0.8 * BAR, to: 1.7 * BAR, status: 'warning' }, { from: 1.7 * BAR, to: 5.3 * BAR, status: 'good' }],
  },
  { id: 'water', label: 'Water in the header tank', kind: 'readout', source: 'water', quantity: 'volume', min: 0, max: 100, group: 'oil', decimals: 0, ranges: [{ from: 0, to: 50, status: 'warning' }] },
  { id: 'fan', label: 'Radiator fan', kind: 'readout', source: 'fan', quantity: 'percent', min: 0, max: 1, group: 'oil', note: 'driven by a shaft from the phasing gears' },

  { id: 'fuelFlow', label: 'Fuel flow', kind: 'dial', source: 'fuelFlow', quantity: 'volumeFlow', min: 0, max: 0.11, size: 'small', group: 'fuel', decimals: 0 },
  { id: 'fuelPressure', label: 'Fuel pressure', kind: 'dial', source: 'fuelPressure', quantity: 'pressure', min: 0, max: 4 * BAR, size: 'small', group: 'fuel', decimals: 1, ranges: [{ from: 1.9 * BAR, to: 3.1 * BAR, status: 'good' }] },
  { id: 'fuelQty', label: 'Fuel in the tank', kind: 'readout', source: 'fuelQty', quantity: 'volume', min: 0, max: 750, group: 'fuel', decimals: 0 },
  { id: 'efficiency', label: 'Efficiency', kind: 'readout', source: 'efficiency', quantity: 'percent', min: 0, max: 0.5, group: 'fuel', note: 'share of the heat in the fuel that reaches the shaft' },

  { id: 'genVolts', label: 'Voltage', kind: 'readout', source: 'genVolts', quantity: 'voltage', min: 0, max: 750, group: 'electrical', decimals: 0 },
  { id: 'genAmps', label: 'Current', kind: 'readout', source: 'genAmps', quantity: 'current', min: 0, max: 2500, group: 'electrical', note: 'the generator stands 1650 A without a time limit' },
  { id: 'regulator', label: 'Load regulator', kind: 'readout', source: 'regulator', quantity: 'percent', min: 0, max: 1, group: 'electrical', note: 'full field at 100 %; it weakens the field when the engine cannot carry the load' },
  { id: 'gridTemp', label: 'Load bank', kind: 'readout', source: 'gridTemp', quantity: 'temperature', min: 0, max: 600, group: 'electrical' },

  { id: 'trainSpeed', label: 'Train speed', kind: 'dial', source: 'trainSpeed', quantity: 'landSpeed', min: 0, max: 50, size: 'small', group: 'train', ranges: [{ from: LINE_SPEED * 1.03, to: 50, status: 'warning' }] },
  { id: 'pull', label: 'Tractive effort', kind: 'dial', source: 'pull', quantity: 'force', min: 0, max: 240e3, size: 'small', group: 'train', decimals: 0 },
  { id: 'distance', label: 'Distance run', kind: 'readout', source: 'distanceKm', quantity: 'none', min: 0, max: 100, group: 'train', decimals: 1, note: 'kilometres' },
  { id: 'motorTemp', label: 'Traction motors', kind: 'readout', source: 'motorTemp', quantity: 'temperature', min: 0, max: 180, group: 'train', ranges: [{ from: 150, to: 180, status: 'warning' }] },

  { id: 'volts', label: 'Battery voltage', kind: 'readout', source: 'volts', quantity: 'voltage', min: 0, max: 120, group: 'battery' },
  { id: 'amps', label: 'Battery current', kind: 'readout', source: 'amps', quantity: 'current', min: -1800, max: 100, group: 'battery', note: 'negative while discharging' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'prelube', label: 'PRIMING', level: 'info', hint: 'The electric pump is sending oil to the bearings of the stopped engine.', active: (o) => o.prelube > 0.5 },
  { id: 'starter', label: 'CRANKING', level: 'info', hint: 'The main generator is turning the engine, fed by the batteries.', active: (o) => o.starter > 0.5 },
  { id: 'overspeed', label: 'OVERSPEED TRIP', level: 'alert', hint: `The engine passed ${OVERSPEED_RPM} rpm and the trip has shut the fuel off. Reset it by hand.`, active: (o) => o.tripOverspeed > 0.5 },
  { id: 'lowOil', label: 'LOW OIL TRIP', level: 'alert', hint: 'The engine has been shut down because the oil pressure was too low for its speed. Find out why before resetting it.', active: (o) => o.tripOil > 0.5 },
  { id: 'lowWater', label: 'LOW WATER TRIP', level: 'alert', hint: 'The engine has been shut down because the header tank was nearly empty.', active: (o) => o.tripWater > 0.5 },
  { id: 'hot', label: 'HOT ENGINE', level: 'alert', hint: 'The cooling water is above its limit and the load has been cut back.', active: (o) => o.hot > 0.5 },
  { id: 'fire', label: 'STACK FIRE', level: 'alert', hint: 'The oil in the exhaust collector drum is burning, and flames stand out of the stack.', active: (o) => o.stackFire > 0.05 },
  { id: 'drum', label: 'OIL IN EXHAUST', level: 'warn', hint: 'Litres of lubricating oil lie in the exhaust collector drum. They will leave as smoke when the engine is opened up, or burn.', active: (o) => o.drumOil > 3 },
  { id: 'blue', label: 'BLUE SMOKE', level: 'info', hint: 'Lubricating oil is boiling off in the exhaust.', active: (o) => o.blueSmoke > 0.3 },
  { id: 'smoke', label: 'SMOKE', level: 'warn', hint: 'Black smoke: fuel is leaving the cylinders unburned for want of air.', active: (o) => o.smoke > 0.3 },
  { id: 'steam', label: 'WHITE SMOKE', level: 'info', hint: 'Steam, or fuel that never lit.', active: (o) => o.whiteSmoke > 0.25 },
  { id: 'regulator', label: 'LOAD REDUCED', level: 'warn', hint: 'The load regulator has weakened the field of the generator because the engine could not hold its speed.', active: (o) => o.regulator < 0.9 && o.genPower > 15e3 },
  { id: 'fuel', label: 'LOW FUEL', level: 'warn', hint: 'Less than a hundred litres left in the tank.', active: (o) => o.fuelQty < 100 },
];

export const faults: FaultSpec[] = [
  { id: 'injector', label: 'Injector stuck shut', description: `The injector of cylinder ${cylName(DEAD_CYL)} delivers nothing.`, symptoms: 'One bar of the exhaust temperatures falls far below the rest, and a beat once a turn appears in the drone. The engine hardly notices: seventeen others share the work.', onGauges: true },
  { id: 'liner', label: 'Cracked liner', description: `The liner of cylinder ${cylName(CRACK_CYL)} has cracked, and cooling water gets into the cylinder. It was the trouble that kept the workshops busiest.`, symptoms: 'White steam from the stack, and the water in the header tank falls. Before it runs out the low-water trip stops the engine.', onGauges: true },
  { id: 'blower', label: 'Blower drive sheared', description: 'The two thin shafts that drive the blower have broken. They are made to twist, so that the wheel is spared the jerks of the crankshafts.', symptoms: 'The scavenge pressure is gone. Nothing clears the burned gas out of the cylinders any more: thick black smoke, the speed collapses, and the engine stops.', onGauges: true },
  { id: 'drains', label: 'Drum drains blocked', description: 'The drains of the exhaust collector drum are choked with carbon.', symptoms: 'The oil that gets into the exhaust while the engine idles stays there. Opened up after a long idle, it leaves in a great blue cloud, and with some six litres or more in the drum it catches fire.' },
  { id: 'fan', label: 'Fan drive shaft broken', description: 'The shaft from the phasing gears to the radiator fan has come apart.', symptoms: 'The fan stands still. Under load the water temperature climbs past its limit and the load is cut back; only idling keeps the engine from boiling.', onGauges: true },
  { id: 'pumps', label: 'Pump drive shaft sheared', description: 'One thin shaft from the lower crankshaft drives both oil pumps and both water pumps. It has broken.', symptoms: 'The oil pressure falls to nothing within a second, and the low-oil trip stops the engine.', onGauges: true },
  { id: 'governor', label: 'Sticking governor', description: 'The servo piston of the governor is stiff: the fuel racks follow late and in jerks.', symptoms: 'The speed hunts instead of settling. This engine has no flywheel: drop the load suddenly (generator field off at full power) and it runs away into its overspeed trip in less than a second.', onGauges: true },
  { id: 'battery', label: 'Weak batteries', description: 'The batteries are nearly flat.', symptoms: 'The voltage collapses when the generator is asked to turn the engine, and the crankshafts hardly move.' },
];
