import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import { IDLE_RPM, LIMIT_RPM, REDLINE_RPM } from './params';
import { DYNO_BRAKE_MAX, OIL_CAPACITY } from './sim';

/** The operator's panel of the rotary engine on its dynamometer, as data. */

/** coolant and oil temperature at which the warnings come on, deg C */
export const COOLANT_LIMIT = 112;
export const OIL_LIMIT = 130;

export const controlGroups: ControlGroupSpec[] = [
  { id: 'ignition', label: 'Ignition', dock: 'main' },
  { id: 'drive', label: 'Pedal', dock: 'main' },
  { id: 'dyno', label: 'Dynamometer', dock: 'main' },
  { id: 'workshop', label: 'Workshop', dock: 'main' },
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
    hint: 'ON powers the control unit and runs the fuel pump for a moment. Hold START to crank; it springs back to ON.',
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
    hint: 'Released, the control unit holds the idle speed. On the floor while cranking, it cuts the fuel: that is how a flooded engine is cleared.',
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
    hint: 'FREE: no load. BRAKE: the brake lever sets the load. HOLD: the dynamometer keeps the speed you set.',
  },
  {
    id: 'brake',
    label: 'Brake',
    kind: 'lever',
    group: 'dyno',
    default: d.brake,
    min: 0,
    max: 1,
    step: 0.005,
    color: '#c0392f',
    ends: ['MAX', 'OFF'],
    format: (v, _sim, units) => (units === 'imperial' ? `${Math.round((v * DYNO_BRAKE_MAX) / 1.35582)} lb·ft` : `${Math.round(v * DYNO_BRAKE_MAX)} N·m`),
    hint: 'In BRAKE mode, the torque the dynamometer takes from the engine.',
  },
  { id: 'holdRpm', label: 'Held speed', kind: 'slider', group: 'dyno', default: d.holdRpm, min: 1000, max: 7000, step: 50, quantity: 'rpm', hint: 'The speed the dynamometer keeps in HOLD mode.' },
  {
    id: 'crankTest',
    label: 'Compression test',
    kind: 'toggle',
    group: 'workshop',
    default: d.crankTest,
    states: ['OFF', 'TEST'],
    hint: 'Unplugs the coils and the injectors, so that the engine turns without firing. Crank it for a few seconds with the pedal on the floor and read the six pressures.',
  },
  {
    id: 'oilShot',
    label: 'Oil in the plug holes',
    kind: 'action',
    group: 'workshop',
    default: 0,
    hint: 'A spoonful of oil into each housing. It closes the gaps at worn or washed seals for the next ten seconds of cranking or so: if the compression comes up with it, the seals are to blame.',
  },
  {
    id: 'plugs',
    label: 'Spark plugs',
    kind: 'selector',
    group: 'tuning',
    default: d.plugs,
    options: [
      { value: 0, label: 'BOTH' },
      { value: 1, label: 'LEADING' },
      { value: 2, label: 'TRAILING' },
    ],
    hint: 'Each rotor has two plugs. Switch one of them off to see what it contributes.',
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
    hint: 'Added to the spark advance the control unit has chosen. More advance under boost brings detonation, and detonation breaks apex seals.',
  },
  {
    id: 'boostTrim',
    label: 'Boost trim',
    kind: 'slider',
    group: 'tuning',
    default: d.boostTrim,
    min: -0.4,
    max: 0.3,
    step: 0.05,
    format: (v, _sim, units) => (units === 'imperial' ? signed(v * 14.5038, ' psi', 1) : signed(v, ' bar', 2)),
    hint: 'Added to the charge pressure the control unit asks for at full pedal.',
  },

  { id: 'altitude', label: 'Altitude', kind: 'slider', group: 'environment', default: d.altitude, min: 0, max: 4500, step: 50, quantity: 'altitude', hint: 'Thinner air: the turbocharger spins faster to make up for some of it.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -25, max: 40, step: 1, quantity: 'temperature', hint: 'Sea-level air temperature. The colder the engine, the more fuel it needs to start, and the more easily it floods.' },
  { id: 'warmup', label: 'Thermal speed', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up heating, cooling and wear, so you need not wait ten minutes for the engine to warm. 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Power' },
  { id: 'output', label: '', columns: 3 },
  { id: 'turbo', label: 'Turbocharger' },
  { id: 'mixture', label: 'Mixture and spark' },
  { id: 'rotors', label: 'Rotors and seals' },
  { id: 'temps', label: 'Temperatures' },
  { id: 'oil', label: 'Oil and coolant', columns: 3 },
  { id: 'fuel', label: 'Fuel' },
  { id: 'electrical', label: 'Electrical and cooling' },
];

const BAR = 1e5;

export const gauges: GaugeSpec[] = [
  {
    id: 'rpm', label: 'Shaft speed', kind: 'dial', source: 'rpm', quantity: 'rpm', min: 0, max: 8000, size: 'large', group: 'power',
    ranges: [{ from: 650, to: REDLINE_RPM, status: 'good' }, { from: REDLINE_RPM, to: 8000, status: 'critical' }], redline: REDLINE_RPM, note: 'the rotors turn at a third of it',
  },
  {
    id: 'map', label: 'Manifold pressure', kind: 'dial', source: 'map', quantity: 'manifoldPressure', min: 0, max: 220e3, size: 'large', group: 'power', decimals: 0,
    ranges: [{ from: 101e3, to: 168e3, status: 'good' }, { from: 168e3, to: 195e3, status: 'warning' }], redline: 195e3, note: 'absolute: the green arc is boost',
  },
  { id: 'torque', label: 'Torque', kind: 'readout', source: 'torque', quantity: 'torque', min: -60, max: 320, group: 'output' },
  { id: 'power', label: 'Power', kind: 'readout', source: 'power', quantity: 'power', min: 0, max: 170e3, group: 'output' },
  { id: 'plate', label: 'Throttle plate', kind: 'readout', source: 'plate', quantity: 'percent', min: 0, max: 1, group: 'output' },

  { id: 'turboRpm', label: 'Turbocharger speed', kind: 'dial', source: 'turboRpm', quantity: 'rpm', min: 0, max: 160000, size: 'small', group: 'turbo', ranges: [{ from: 0, to: 135000, status: 'good' }, { from: 135000, to: 160000, status: 'warning' }] },
  { id: 'boost', label: 'Charge pressure', kind: 'bars', source: ['boost', 'boostTarget'], quantity: 'manifoldPressure', min: 80e3, max: 200e3, group: 'turbo', barLabels: ['NOW', 'SET'], note: 'ahead of the throttle, and what the control unit wants there' },
  { id: 'wastegate', label: 'Wastegate open', kind: 'readout', source: 'wastegate', quantity: 'percent', min: 0, max: 1, group: 'turbo', note: 'open lets the exhaust bypass the turbine' },
  { id: 'exhaustPressure', label: 'Exhaust manifold', kind: 'readout', source: 'exhaustPressure', quantity: 'manifoldPressure', min: 80e3, max: 300e3, group: 'turbo', note: 'absolute pressure ahead of the turbine' },

  { id: 'lambda', label: 'Lambda', kind: 'bars', source: ['lambda'], quantity: 'ratio', min: 0.7, max: 1.3, group: 'mixture', barLabels: ['λ'], ranges: [{ from: 0.97, to: 1.03, status: 'good' }], note: 'run rich under boost, to keep the seals and the turbine cool' },
  { id: 'spark', label: 'Leading spark', kind: 'readout', source: 'spark', quantity: 'angle', min: -10, max: 45, group: 'mixture', decimals: 0, note: 'degrees of shaft before top dead centre' },
  { id: 'sparkTrailing', label: 'Trailing spark', kind: 'readout', source: 'sparkTrailing', quantity: 'angle', min: -25, max: 35, group: 'mixture', decimals: 0, note: 'fires after the leading one; negative is after top dead centre' },
  { id: 'knockRetard', label: 'Knock retard', kind: 'readout', source: 'knockRetard', quantity: 'angle', min: 0, max: 14, group: 'mixture', note: 'advance taken away because the knock sensor heard detonation' },

  { id: 'compression', label: 'Compression, last test', kind: 'bars', source: ['compBest', 'compWeakest'], quantity: 'pressure', min: 0, max: 10 * BAR, group: 'rotors', decimals: 1, barLabels: ['BEST', 'LEAST'], ranges: [{ from: 6 * BAR, to: 9 * BAR, status: 'good' }], note: 'measured while the engine is cranked with the pedal on the floor' },
  { id: 'film', label: 'Oil film on the seals', kind: 'readout', source: 'film', quantity: 'percent', min: 0, max: 1, group: 'rotors', note: 'washed off by raw petrol, lost when the metering pump fails' },
  { id: 'wear', label: 'Seal wear', kind: 'readout', source: 'wear', quantity: 'percent', min: 0, max: 1, group: 'rotors', note: 'of the most worn of the six apex seals' },
  { id: 'wet', label: 'Raw petrol in the housings', kind: 'readout', source: 'wet', quantity: 'percent', min: 0, max: 2, group: 'rotors', note: '100 % is enough to keep the engine from starting' },
  { id: 'rotorRpm', label: 'Rotor speed', kind: 'readout', source: 'rotorRpm', quantity: 'rpm', min: 0, max: 2700, group: 'rotors' },

  {
    id: 'coolant', label: 'Coolant', kind: 'dial', source: 'coolant', quantity: 'temperature', min: 0, max: 140, size: 'small', group: 'temps',
    ranges: [{ from: 75, to: 104, status: 'good' }, { from: 104, to: COOLANT_LIMIT, status: 'warning' }, { from: COOLANT_LIMIT, to: 140, status: 'critical' }], redline: COOLANT_LIMIT,
  },
  {
    id: 'oilTemp', label: 'Oil temperature', kind: 'dial', source: 'oilTemp', quantity: 'temperature', min: 0, max: 170, size: 'small', group: 'temps',
    ranges: [{ from: 60, to: 115, status: 'good' }, { from: 115, to: OIL_LIMIT, status: 'warning' }, { from: OIL_LIMIT, to: 170, status: 'critical' }], redline: OIL_LIMIT, note: 'the oil cools the rotors',
  },
  { id: 'housing', label: 'Rotor housing', kind: 'bars', source: ['housingHot', 'housingCold'], quantity: 'temperature', min: 0, max: 260, group: 'temps', barLabels: ['PLUG', 'INTAKE'], note: 'the side the fire always passes, and the side that only sees fresh air' },
  { id: 'egt', label: 'Exhaust gas temperature', kind: 'bars', source: ['egt', 'turbineOut'], quantity: 'temperature', min: 0, max: 1150, group: 'temps', barLabels: ['IN', 'OUT'], note: 'ahead of the turbine and behind it' },
  { id: 'chargeTemp', label: 'Charge air', kind: 'bars', source: ['compressorTemp', 'chargeTemp'], quantity: 'temperature', min: 0, max: 160, group: 'temps', barLabels: ['HOT', 'COOL'], note: 'leaving the compressor, and in the manifold' },

  {
    id: 'oilPressure', label: 'Oil pressure', kind: 'dial', source: 'oilPressure', quantity: 'pressure', min: 0, max: 7 * BAR, size: 'small', group: 'oil', decimals: 1,
    ranges: [{ from: 0, to: 0.7 * BAR, status: 'critical' }, { from: 0.7 * BAR, to: 1.5 * BAR, status: 'warning' }, { from: 1.5 * BAR, to: 6 * BAR, status: 'good' }],
  },
  { id: 'oilQty', label: 'Oil quantity', kind: 'readout', source: 'oilQty', quantity: 'volume', min: 0, max: OIL_CAPACITY, group: 'oil', decimals: 2 },
  { id: 'coolantLevel', label: 'Coolant level', kind: 'readout', source: 'coolantLevel', quantity: 'percent', min: 0, max: 1, group: 'oil' },

  { id: 'fuelFlow', label: 'Fuel flow', kind: 'readout', source: 'fuelFlowL', quantity: 'volumeFlow', min: 0, max: 0.022, group: 'fuel', decimals: 1 },
  { id: 'fuelPressure', label: 'Fuel pressure', kind: 'readout', source: 'fuelPressure', quantity: 'pressure', min: 0, max: 5 * BAR, group: 'fuel', decimals: 1 },
  { id: 'fuelQty', label: 'Fuel in the tank', kind: 'readout', source: 'fuelQty', quantity: 'volume', min: 0, max: 60, group: 'fuel' },
  { id: 'airFlow', label: 'Air flow', kind: 'readout', source: 'airFlow', quantity: 'gramFlow', min: 0, max: 0.18, group: 'fuel', note: 'what the air-flow meter ahead of the compressor measures' },

  { id: 'volts', label: 'System voltage', kind: 'readout', source: 'volts', quantity: 'voltage', min: 0, max: 16, group: 'electrical' },
  { id: 'amps', label: 'Battery current', kind: 'readout', source: 'amps', quantity: 'current', min: -300, max: 80, group: 'electrical', note: 'negative while discharging' },
  { id: 'fan', label: 'Radiator fan', kind: 'readout', source: 'fan', quantity: 'percent', min: 0, max: 1, group: 'electrical' },
  { id: 'thermostat', label: 'Thermostat', kind: 'readout', source: 'thermostat', quantity: 'percent', min: 0, max: 1, group: 'electrical', note: 'how far it has opened the way to the radiator' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'starter', label: 'STARTER', level: 'info', hint: 'The starter motor is engaged.', active: (o) => o.starter > 0.5 },
  { id: 'clear', label: 'FUEL CUT, PEDAL', level: 'info', hint: 'Cranking with the pedal on the floor: no fuel is injected, and the rotors sweep out what lies in the housings.', active: (o) => o.clearFlood > 0.5 },
  { id: 'flooded', label: 'FLOODED', level: 'warn', hint: 'Raw petrol lies in a housing. It wets the plugs and washes the oil off the apex seals.', active: (o) => o.flooded > 0.5 },
  { id: 'mil', label: 'CHECK ENGINE', level: 'warn', hint: 'The control unit has stored a fault code: see the message for which. It stays on until the ignition is switched off.', active: (o) => o.mil > 0.5 },
  { id: 'oil', label: 'OIL PRESS', level: 'alert', hint: 'Oil pressure is too low for a running engine. Switch off: the oil carries the bearings and cools the rotors.', active: (o) => o.rpm > 400 && o.oilPressure < 0.7 * BAR },
  { id: 'oilHot', label: 'OIL HOT', level: 'alert', hint: 'The oil is above its limit. It no longer cools the rotors, and it thins out in the bearings.', active: (o) => o.oilTemp > OIL_LIMIT },
  { id: 'oilLevel', label: 'OIL LEVEL', level: 'warn', hint: 'The oil is running low. This engine burns some of it by design.', active: (o) => o.oilQty < 2.6 },
  { id: 'hot', label: 'COOLANT HOT', level: 'alert', hint: 'The coolant is above its limit. Overheating warps the housings, and the coolant seals between them let go.', active: (o) => o.coolant > COOLANT_LIMIT },
  { id: 'seals', label: 'SEALS DRY', level: 'alert', hint: 'The apex seals are running without oil, and wear fast.', active: (o) => o.film < 0.4 && o.running > 0.5 },
  { id: 'boost', label: 'BOOST', level: 'good', hint: 'The charge pressure is above the atmosphere.', active: (o) => o.map > o.ambient + 8e3 },
  { id: 'overboost', label: 'OVERBOOST', level: 'alert', hint: 'The charge pressure is far beyond what the control unit allows. It cuts the fuel until the pressure falls back.', active: (o) => o.overboost > 0.5 },
  { id: 'knock', label: 'KNOCK', level: 'alert', hint: 'The charge is detonating. A rotary engine does not stand it for long: the apex seals break.', active: (o) => o.knockRetard > 1.5 || o.knock > 0.5 },
  { id: 'buzzer', label: 'OVER-REV', level: 'warn', hint: 'The buzzer in the dashboard. The engine is so smooth that the driver would not notice how fast it turns.', active: (o) => o.buzzer > 0.5 },
  { id: 'limit', label: 'REV LIMIT', level: 'warn', hint: `The control unit is cutting the fuel to keep the engine below ${LIMIT_RPM} rpm.`, active: (o) => o.revLimit > 0.5 },
  { id: 'cut', label: 'FUEL CUT', level: 'good', hint: 'Over-run: the pedal is released and the engine is slowing down, so the injectors are switched off.', active: (o) => o.dfco > 0.5 },
  { id: 'loop', label: 'CLOSED LOOP', level: 'good', hint: 'The oxygen sensor is steering the mixture. Not during warm-up or at high load.', active: (o) => o.closedLoop > 0.5 },
  { id: 'fan', label: 'FAN', level: 'info', hint: 'The electric radiator fan is running.', active: (o) => o.fan > 0.06 },
  { id: 'volts', label: 'BATTERY', level: 'warn', hint: 'The alternator is not charging: the engine is running on the battery alone.', active: (o) => o.ecu > 0.5 && o.rpm > IDLE_RPM - 150 && o.charging < 0.5 },
  { id: 'fuel', label: 'LOW FUEL', level: 'warn', hint: 'Less than six litres left.', active: (o) => o.fuelQty < 6 },
  { id: 'seized', label: 'SEIZED', level: 'alert', hint: 'The engine has seized. Reset the bench.', active: (o) => o.seized > 0.5 },
];

export const faults: FaultSpec[] = [
  { id: 'apexSeal', label: 'Worn apex seal', description: 'The seal at one corner of the front rotor has worn down.', symptoms: 'Two of the three faces of the front rotor lose compression, because one seal closes them both. The idle becomes uneven, starting takes longer, and some power is missing. A compression test shows it: two low, one good.', onGauges: true },
  { id: 'flooded', label: 'Flooded engine', description: 'The engine was started cold and switched off again straight away. The petrol for the cold start still lies in the housings.', symptoms: 'It cranks with a smooth whirr instead of a beat, and does not fire: the plugs are wet, and the petrol has washed the oil off the seals, so most of the compression is gone. Clear it with the pedal on the floor and the starter turning.', onGauges: true },
  { id: 'oilMetering', label: 'Oil metering pump failed', description: 'The small pump that feeds oil to the apex seals has stopped.', symptoms: 'Nothing at first; even the blue haze from the exhaust is gone. After some minutes at speed the seals run dry, wear, and lose compression for good.', onGauges: true },
  { id: 'coolantSeal', label: 'Coolant seal leaking', description: 'The rubber ring that keeps the coolant out of the front chambers has hardened and leaks.', symptoms: 'White smoke at every start after standing, a rough idle until it clears, and a coolant level that keeps falling with no puddle to show for it.', onGauges: true },
  { id: 'leadingPlug', label: 'Dead leading plug', description: 'The leading spark plug of the rear rotor does not fire.', symptoms: 'The engine still runs on the trailing plug, but that one only reaches the lagging part of the charge: the rear rotor burns late, gives less torque, and sends hotter gas down the exhaust.' },
  { id: 'wastegate', label: 'Wastegate stuck shut', description: 'The wastegate flap has seized and no longer opens.', symptoms: 'The boost climbs past its limit at full pedal, and the control unit cuts the fuel until it falls back: the engine surges on and off against the cut. An overboost code is stored.', onGauges: true },
  { id: 'boostLeak', label: 'Split charge-air hose', description: 'A hose between the intercooler and the throttle has split.', symptoms: 'Under boost the air escapes: the turbocharger spins faster to make up for it, the boost falls short, and an underboost code follows. The air was metered on its way in, so the mixture also goes rich.', onGauges: true },
  { id: 'lowOctane', label: 'Low-octane fuel', description: 'The tank holds fuel of too low an octane rating.', symptoms: 'Fine at light load. Under boost the charge detonates; the control unit takes away spark advance and boost, which costs much of the torque. Force it with more advance or more boost, and an apex seal breaks.', onGauges: true },
  { id: 'oilCooler', label: 'Oil cooler blocked', description: 'Hardly any oil gets through the oil cooler.', symptoms: 'The coolant looks normal while the oil temperature climbs under load: the oil carries off some two fifths of the heat. It thins, its pressure falls, and in the end a bearing seizes.', onGauges: true },
  { id: 'flatBattery', label: 'Flat battery', description: 'The battery is almost discharged.', symptoms: 'The solenoid clicks, the lamps grow dim, and the engine does not turn. There is no quick way round it: at the crawl a push gives it, the compression of a rotary leaks away past the seals.', onGauges: true },
];
