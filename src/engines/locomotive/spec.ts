import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import { COOLANT_ALARM, DEAD_CYL, NOTCH_RPM, OVERSPEED_RPM, RATED_POWER, cylName } from './params';

/** The control stand and engine-room panel of the locomotive diesel, as data. */

const COOLANT_LIMIT = COOLANT_ALARM;
const DEAD = DEAD_CYL;

export const controlGroups: ControlGroupSpec[] = [
  { id: 'switches', label: 'Switches', dock: 'main' },
  { id: 'starting', label: 'Engine start', dock: 'main' },
  { id: 'throttle', label: 'Throttle', dock: 'main' },
  { id: 'tuning', label: 'Governor and timing', dock: 'main' },
  { id: 'environment', label: 'Conditions', dock: 'environment' },
];

const d = INPUT_DEFAULTS;

const signed = (v: number, unit: string) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(0)}${unit}`;

export const controls: ControlSpec[] = [
  { id: 'battery', label: 'Battery switch', kind: 'toggle', group: 'switches', default: d.battery, states: ['OPEN', 'CLOSED'], hint: 'The knife switch between the 64 volt batteries and everything else. Open, nothing on the engine has power.' },
  { id: 'fuelPump', label: 'Control and fuel pump', kind: 'toggle', group: 'switches', default: d.fuelPump, states: ['OFF', 'ON'], hint: 'Powers the control circuits and the electric pump that brings fuel from the tank to the injection pumps. Switched off, a running engine starves and stops.' },
  { id: 'engineRun', label: 'Engine run', kind: 'toggle', group: 'switches', default: d.engineRun, states: ['OFF', 'ON'], hint: 'Lets the throttle raise the engine speed. Off, the engine stays at idle whatever the throttle says.' },
  { id: 'genField', label: 'Generator field', kind: 'toggle', group: 'switches', default: d.genField, states: ['OFF', 'ON'], hint: 'Excites the traction alternator. Without a field it gives no current and the engine runs unloaded; switching it off at full power drops the whole load at once.' },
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
    hint: 'Hold at PRIME to run the pre-lubrication pump until the oil pressure shows, then hold at START to crank. Both spring back to OFF.',
  },
  { id: 'stop', label: 'Stop', kind: 'action', group: 'starting', default: 0, hint: 'The stop button: the governor pulls the fuel racks to no fuel and the engine runs down.' },
  { id: 'resetTrips', label: 'Reset trips', kind: 'action', group: 'starting', default: 0, hint: 'Resets the overspeed trip and the low-oil shutdown, both of which stay out until someone comes to the engine and resets them by hand.' },
  {
    id: 'throttle',
    label: 'Throttle',
    kind: 'lever',
    group: 'throttle',
    default: d.throttle,
    min: 0,
    max: 8,
    step: 1,
    color: '#c0392f',
    ends: ['RUN 8', 'IDLE'],
    // two lines, so that it is no wider than the room under the lever
    format: (v) => (v < 0.5 ? `Idle\n${NOTCH_RPM[0]} rpm` : `Notch ${v.toFixed(0)}\n${NOTCH_RPM[Math.round(v)]} rpm`),
    hint: 'Eight notches. Each one asks the governor for a speed and the alternator for a share of the full output; the driver never touches the fuel directly.',
  },
  { id: 'limiter', label: 'Fuel limiter', kind: 'toggle', group: 'tuning', default: d.limiter, states: ['OFF', 'ON'], hint: 'Holds the fuel racks back to what the air in the manifold can burn. Off, the governor gives all the fuel it wants at once: the engine answers faster, and smokes until the turbocharger has caught up.' },
  {
    id: 'timing',
    label: 'Injection timing',
    kind: 'slider',
    group: 'tuning',
    default: d.timing,
    min: -8,
    max: 8,
    step: 1,
    format: (v) => signed(v, '°'),
    hint: 'Moves the start of injection. Earlier, more of the fuel burns near top dead centre: higher peak pressure, better economy, a harder knock. Later, the burning runs into the expansion stroke and the heat goes down the exhaust.',
  },

  { id: 'altitude', label: 'Altitude', kind: 'slider', group: 'environment', default: d.altitude, min: 0, max: 4500, step: 50, quantity: 'altitude', hint: 'Thinner air: the turbocharger spins faster to make up for some of it, the exhaust runs hotter, and the fuel limiter holds the engine back sooner.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -30, max: 45, step: 1, quantity: 'temperature', hint: 'A diesel has nothing but the heat of compression to light its fuel. In a hard frost a cold engine cranks slowly and may not reach that heat at all.' },
  { id: 'warmup', label: 'Thermal speed', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up heating and cooling only. Four tonnes of iron and water take the best part of an hour to warm at idle; 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Engine' },
  { id: 'output', label: '', columns: 3 },
  { id: 'governor', label: 'Governor and fuel' },
  { id: 'air', label: 'Charge air and exhaust' },
  { id: 'pyro', label: 'Exhaust temperature by cylinder' },
  { id: 'temps', label: 'Water and oil' },
  { id: 'oil', label: '', columns: 3 },
  { id: 'fuel', label: 'Fuel' },
  { id: 'electrical', label: 'Electrical' },
];

const BAR = 1e5;
const bankSources = (bank: number) => Array.from({ length: 6 }, (_, k) => `egt${bank * 6 + k + 1}`);
const bankLabels = (bank: number) => Array.from({ length: 6 }, (_, k) => cylName(bank * 6 + k));

export const gauges: GaugeSpec[] = [
  { id: 'rpm', label: 'Engine speed', kind: 'dial', source: 'rpm', quantity: 'rpm', min: 0, max: 1200, size: 'large', group: 'power', ranges: [{ from: 440, to: NOTCH_RPM[8] + 10, status: 'good' }], redline: OVERSPEED_RPM },
  { id: 'boost', label: 'Boost pressure', kind: 'dial', source: 'boost', quantity: 'pressure', min: 0, max: 3 * BAR, size: 'large', group: 'power', decimals: 2 },
  { id: 'power', label: 'Shaft power', kind: 'readout', source: 'power', quantity: 'power', min: 0, max: 1.05 * RATED_POWER, group: 'output', decimals: 0 },
  { id: 'altPower', label: 'Alternator output', kind: 'readout', source: 'altPower', quantity: 'power', min: 0, max: RATED_POWER, group: 'output', decimals: 0 },
  { id: 'speedRef', label: 'Speed asked for', kind: 'readout', source: 'speedRef', quantity: 'rpm', min: 0, max: 1100, group: 'output' },

  { id: 'rack', label: 'Fuel rack', kind: 'readout', source: 'rack', quantity: 'percent', min: 0, max: 1, group: 'governor', note: 'how much fuel each injection gets: the only thing the governor moves' },
  { id: 'rackLimit', label: 'Rack limit', kind: 'readout', source: 'rackLimit', quantity: 'percent', min: 0, max: 1, group: 'governor', note: 'how far the fuel limiter lets the rack go at the present boost' },
  { id: 'lambda', label: 'Air excess (lambda)', kind: 'readout', source: 'lambda', quantity: 'ratio', min: 1, max: 6, group: 'governor', note: 'air in the cylinder over the air the fuel needs; below about 1.4 a diesel smokes', ranges: [{ from: 1, to: 1.4, status: 'warning' }] },
  { id: 'smoke', label: 'Smoke', kind: 'readout', source: 'smoke', quantity: 'percent', min: 0, max: 1, group: 'governor', note: 'opacity of the exhaust at the stack', ranges: [{ from: 0.3, to: 1, status: 'warning' }] },
  { id: 'timing', label: 'Injection starts', kind: 'readout', source: 'timing', quantity: 'angle', min: 0, max: 20, group: 'governor', decimals: 0, note: 'degrees of crank before top dead centre' },
  { id: 'sfc', label: 'Fuel per kWh', kind: 'readout', source: 'sfc', quantity: 'none', min: 180, max: 320, group: 'governor', decimals: 0, note: 'grams of fuel for each kilowatt-hour at the shaft; lower is better' },

  { id: 'turbineInlet', label: 'Turbine inlet', kind: 'dial', source: 'turbineInlet', quantity: 'temperature', min: 0, max: 800, size: 'small', group: 'air', ranges: [{ from: 620, to: 680, status: 'warning' }, { from: 680, to: 800, status: 'critical' }], redline: 680 },
  { id: 'manifoldTemp', label: 'Charge air', kind: 'dial', source: 'manifoldTemp', quantity: 'temperature', min: 0, max: 200, size: 'small', group: 'air', ranges: [{ from: 90, to: 200, status: 'warning' }] },
  { id: 'turboRpm', label: 'Turbocharger', kind: 'readout', source: 'turboRpm', quantity: 'rpm', min: 0, max: 26000, group: 'air' },
  { id: 'airFlow', label: 'Air flow', kind: 'readout', source: 'airFlow', quantity: 'massFlow', min: 0, max: 4.6, group: 'air', decimals: 2 },
  { id: 'compressorTemp', label: 'After the compressor', kind: 'readout', source: 'compressorTemp', quantity: 'temperature', min: 0, max: 220, group: 'air', note: 'before the intercooler takes the heat of compression out again' },
  { id: 'peakPressure', label: 'Peak cylinder pressure', kind: 'readout', source: 'peakPressure', quantity: 'pressure', min: 0, max: 190 * BAR, group: 'air', decimals: 0 },

  { id: 'egtA', label: 'A bank', kind: 'bars', source: bankSources(0), quantity: 'temperature', min: 0, max: 700, group: 'pyro', barLabels: bankLabels(0) },
  { id: 'egtB', label: 'B bank', kind: 'bars', source: bankSources(1), quantity: 'temperature', min: 0, max: 700, group: 'pyro', barLabels: bankLabels(1) },

  {
    id: 'coolant', label: 'Cooling water', kind: 'dial', source: 'coolant', quantity: 'temperature', min: 0, max: 120, size: 'small', group: 'temps',
    ranges: [{ from: 70, to: 92, status: 'good' }, { from: 92, to: COOLANT_LIMIT, status: 'warning' }, { from: COOLANT_LIMIT, to: 120, status: 'critical' }], redline: COOLANT_LIMIT,
  },
  {
    id: 'oilTemp', label: 'Oil temperature', kind: 'dial', source: 'oilTemp', quantity: 'temperature', min: 0, max: 130, size: 'small', group: 'temps',
    ranges: [{ from: 60, to: 100, status: 'good' }, { from: 100, to: 110, status: 'warning' }, { from: 110, to: 130, status: 'critical' }], redline: 110,
  },
  {
    id: 'oilPressure', label: 'Oil pressure', kind: 'dial', source: 'oilPressure', quantity: 'pressure', min: 0, max: 7 * BAR, size: 'small', group: 'oil', decimals: 1,
    ranges: [{ from: 0, to: 0.75 * BAR, status: 'critical' }, { from: 0.75 * BAR, to: 1.9 * BAR, status: 'warning' }, { from: 1.9 * BAR, to: 6.2 * BAR, status: 'good' }],
  },
  { id: 'oilQty', label: 'Oil in the sump', kind: 'readout', source: 'oilQty', quantity: 'volume', min: 0, max: 1000, group: 'oil', decimals: 0 },
  { id: 'fan', label: 'Radiator fans', kind: 'readout', source: 'fan', quantity: 'percent', min: 0, max: 1, group: 'oil' },

  { id: 'fuelFlow', label: 'Fuel flow', kind: 'dial', source: 'fuelFlow', quantity: 'volumeFlow', min: 0, max: 0.18, size: 'small', group: 'fuel', decimals: 0 },
  { id: 'fuelPressure', label: 'Fuel pressure', kind: 'dial', source: 'fuelPressure', quantity: 'pressure', min: 0, max: 4 * BAR, size: 'small', group: 'fuel', decimals: 1, ranges: [{ from: 2.2 * BAR, to: 3.4 * BAR, status: 'good' }] },
  { id: 'fuelQty', label: 'Fuel in the tank', kind: 'readout', source: 'fuelQty', quantity: 'volume', min: 0, max: 2000, group: 'fuel', decimals: 0 },
  { id: 'efficiency', label: 'Efficiency', kind: 'readout', source: 'efficiency', quantity: 'percent', min: 0, max: 0.5, group: 'fuel', note: 'share of the heat in the fuel that reaches the shaft' },

  { id: 'altVolts', label: 'Alternator voltage', kind: 'readout', source: 'altVolts', quantity: 'voltage', min: 0, max: 1100, group: 'electrical', decimals: 0, note: 'rectified, across the resistor grid' },
  { id: 'altAmps', label: 'Alternator current', kind: 'readout', source: 'altAmps', quantity: 'current', min: 0, max: 2600, group: 'electrical' },
  { id: 'regulator', label: 'Load regulator', kind: 'readout', source: 'regulator', quantity: 'percent', min: 0, max: 1, group: 'electrical', note: 'full field at 100 %; it weakens the field when the engine cannot carry the load' },
  { id: 'gridTemp', label: 'Resistor grid', kind: 'readout', source: 'gridTemp', quantity: 'temperature', min: 0, max: 600, group: 'electrical' },
  { id: 'volts', label: 'Battery voltage', kind: 'readout', source: 'volts', quantity: 'voltage', min: 0, max: 80, group: 'electrical' },
  { id: 'amps', label: 'Battery current', kind: 'readout', source: 'amps', quantity: 'current', min: -2000, max: 100, group: 'electrical', note: 'negative while discharging' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'prelube', label: 'PRE-LUBE', level: 'info', hint: 'The electric pump is sending oil to the bearings of the stopped engine.', active: (o) => o.prelube > 0.5 },
  { id: 'starter', label: 'CRANKING', level: 'info', hint: 'The starting motors are turning the engine.', active: (o) => o.starter > 0.5 },
  { id: 'overspeed', label: 'OVERSPEED TRIP', level: 'alert', hint: `The engine passed ${OVERSPEED_RPM} rpm and the trip has shut the fuel off. Reset it by hand.`, active: (o) => o.tripOverspeed > 0.5 },
  { id: 'lowOil', label: 'LOW OIL TRIP', level: 'alert', hint: 'The governor has shut the engine down because the oil pressure was too low for its speed. Find out why before resetting it.', active: (o) => o.tripOil > 0.5 },
  { id: 'hot', label: 'HOT ENGINE', level: 'alert', hint: 'The cooling water is above its limit and the load has been cut back.', active: (o) => o.hot > 0.5 },
  { id: 'limit', label: 'FUEL LIMIT', level: 'good', hint: 'The governor wants more fuel than the fuel limiter allows at the present boost. The rack waits for the turbocharger.', active: (o) => o.limited > 0.5 },
  { id: 'smoke', label: 'SMOKE', level: 'warn', hint: 'Black smoke: fuel is leaving the cylinders unburned for want of air.', active: (o) => o.smoke > 0.3 },
  { id: 'white', label: 'WHITE SMOKE', level: 'info', hint: 'Fuel is leaving as vapour because the cylinders are too cold to light it properly.', active: (o) => o.whiteSmoke > 0.25 },
  { id: 'surge', label: 'SURGE', level: 'warn', hint: 'The compressor is asked for more pressure than it can hold at the air flow going through it, and the flow keeps breaking down.', active: (o) => o.surge > 0.5 },
  { id: 'regulator', label: 'LOAD REDUCED', level: 'warn', hint: 'The load regulator has weakened the alternator field because the engine could not hold its speed.', active: (o) => o.regulator < 0.9 && o.altPower > 20e3 },
  { id: 'fans', label: 'FANS', level: 'info', hint: 'The radiator fans are running.', active: (o) => o.fan > 0.06 },
  { id: 'fuel', label: 'LOW FUEL', level: 'warn', hint: 'Less than a hundred litres left in the tank.', active: (o) => o.fuelQty < 100 },
];

export const faults: FaultSpec[] = [
  { id: 'injector', label: 'Injector stuck shut', description: `The injector of cylinder ${cylName(DEAD)} delivers nothing.`, symptoms: `One bar of the exhaust temperatures falls far below the rest. The governor moves the rack up to make the other eleven do the work, so they run hotter and with less air to spare, and the engine sounds uneven.`, onGauges: true },
  { id: 'turbo', label: 'Fouled turbocharger', description: 'Carbon on the turbine nozzle ring and blades: the turbine gets less out of the same gas.', symptoms: 'Less boost at every notch and a hotter turbine inlet. The fuel limiter holds the rack back, the load regulator weakens the field, and the engine no longer reaches full output.', onGauges: true },
  { id: 'intercooler', label: 'Fouled intercooler', description: 'The intercooler takes hardly any heat out of the charge air.', symptoms: 'The charge air temperature climbs well past 100 °C. Hot air is thin air: less of it in each cylinder at the same boost, hotter exhaust, and a rise in fuel used per kilowatt-hour.', onGauges: true },
  { id: 'fan', label: 'Radiator fans dead', description: 'Neither radiator fan runs.', symptoms: 'Under load the water temperature climbs past its limit; the hot-engine alarm then cuts the load back to a quarter.', onGauges: true },
  { id: 'oilLoss', label: 'Oil loss', description: 'Oil is being lost rapidly from the sump.', symptoms: 'The quantity falls, then the pressure. The governor shuts the engine down on low oil pressure, and will do so again after every restart until the oil is back.', onGauges: true },
  { id: 'rack', label: 'Sticking fuel rack', description: 'The linkage between the governor and the injection pumps is stiff: the racks follow late and in jerks.', symptoms: 'The speed hunts instead of settling. Drop the load suddenly (generator field off at a high notch) and the fuel comes off too late: the engine runs away into its overspeed trip.', onGauges: true },
  { id: 'battery', label: 'Weak batteries', description: 'The batteries are nearly flat.', symptoms: 'The voltage collapses under the starting motors and the engine turns too slowly for the compression to light the fuel, above all when it is cold.' },
];
