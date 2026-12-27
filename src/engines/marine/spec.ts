import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import { BARRED, DEAD_CYL, FIRE_CYL, JACKET_ALARM, LEAK_CYL, LEVER_STOP, N_CYL, OVERSPEED_RPM, RATED_POWER, RATED_RPM, SLOWDOWN_RPM, TELEGRAPH } from './params';

/** The engine control room console of the marine diesel, as data. */

export const controlGroups: ControlGroupSpec[] = [
  { id: 'auxiliaries', label: 'Pumps', dock: 'main' },
  { id: 'fuelair', label: 'Fuel and blowers', dock: 'main' },
  { id: 'air', label: 'Starting air', dock: 'main' },
  { id: 'manoeuvre', label: 'Manoeuvring', dock: 'main' },
  { id: 'tuning', label: 'Governor and safety', dock: 'main' },
  { id: 'environment', label: 'Conditions', dock: 'environment' },
];

const d = INPUT_DEFAULTS;

const signed = (v: number, unit: string) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(0)}${unit}`;

/** The telegraph order nearest to a speed setting. */
function orderName(rpm: number): string {
  let best = TELEGRAPH[0];
  for (const t of TELEGRAPH) if (Math.abs(t.rpm - rpm) < Math.abs(best.rpm - rpm)) best = t;
  return best.label;
}

export const controls: ControlSpec[] = [
  { id: 'oilPump', label: 'Lubricating oil pump', kind: 'toggle', group: 'auxiliaries', default: d.oilPump, states: ['OFF', 'ON'], hint: 'An electric pump, not driven by the engine: it feeds the main bearings, the crossheads and the inside of the pistons, which the oil also cools. It must run before the engine turns and for a while after it stops.' },
  { id: 'waterPump', label: 'Jacket water pump', kind: 'toggle', group: 'auxiliaries', default: d.waterPump, states: ['OFF', 'ON'], hint: 'Circulates fresh water round the cylinder liners and through the covers. Its heat goes to the sea through a cooler.' },
  { id: 'preheat', label: 'Jacket preheater', kind: 'toggle', group: 'auxiliaries', default: d.preheat, states: ['OFF', 'ON'], hint: 'Warms the jacket water of the stopped engine to about 60 °C. An engine this size is never started cold if it can be helped: the liners wear and the thick iron cracks.' },
  { id: 'fuelPump', label: 'Fuel pumps', kind: 'toggle', group: 'fuelair', default: d.fuelPump, states: ['OFF', 'ON'], hint: 'The supply and circulating pumps that keep fuel at 8 bar in front of the six injection pumps.' },
  {
    id: 'blowers',
    label: 'Auxiliary blowers',
    kind: 'selector',
    group: 'fuelair',
    default: d.blowers,
    options: [
      { value: 0, label: 'OFF' },
      { value: 1, label: 'AUTO' },
      { value: 2, label: 'ON' },
    ],
    hint: 'Two electric fans that blow air into the scavenge receiver when the turbocharger cannot: at starting and at low power. On AUTO they start with the engine and stop by themselves once the scavenge pressure passes about 0.65 bar.',
  },

  { id: 'turningGear', label: 'Turning gear', kind: 'toggle', group: 'air', default: d.turningGear, states: ['OUT', 'ENGAGED'], hint: 'A small electric motor geared to the flywheel, used to turn the engine slowly for maintenance. While it is engaged the starting air is blocked.' },
  { id: 'airValve', label: 'Main starting air valve', kind: 'toggle', group: 'air', default: d.airValve, states: ['SHUT', 'OPEN'], hint: 'The stop valve between the 30 bar air bottles and the engine. Shut whenever nobody means to start it.' },
  {
    id: 'start',
    label: 'Start',
    kind: 'selector',
    group: 'air',
    default: d.start,
    options: [
      { value: 0, label: 'OFF' },
      { value: 1, label: 'START', momentary: true, returnsTo: 0 },
    ],
    hint: 'Hold to let compressed air into the cylinders, each in its turn on the way down. The air shuts off by itself once the engine turns fast enough to fire. Held while the engine still turns the other way, the same air brakes it.',
  },

  {
    id: 'direction',
    label: 'Direction',
    kind: 'selector',
    group: 'manoeuvre',
    default: d.direction,
    options: [
      { value: 0, label: 'AHEAD' },
      { value: 1, label: 'ASTERN' },
    ],
    hint: 'There is no reverse gear: to go astern the engine itself runs backwards. This handle turns the fuel cams on the camshaft and sets the starting air distributor over for the other direction, which takes a few seconds.',
  },
  {
    id: 'lever',
    label: 'Speed',
    kind: 'lever',
    group: 'manoeuvre',
    default: d.lever,
    min: 0,
    max: 130,
    step: 1,
    color: '#c0392f',
    ends: ['SEA SPEED', 'STOP'],
    // two lines, so that the longest order is no wider than the room under the lever
    format: (v) => (v < LEVER_STOP ? 'Stop\nno fuel' : `${orderName(v)}\n${v.toFixed(0)} rpm`),
    hint: `Sets the speed the governor holds, in the direction the handle above is set to. Below ${LEVER_STOP} rpm is STOP: no fuel. Dead slow is ${TELEGRAPH[0].rpm} rpm, sea speed ${RATED_RPM}.`,
  },
  { id: 'limiters', label: 'Fuel limiters', kind: 'toggle', group: 'tuning', default: d.limiters, states: ['OFF', 'ON'], hint: 'Two limits on the fuel index: one by engine speed, so that the shaft is never asked for more torque than it may carry, and one by scavenge pressure, so that no more fuel goes in than the air can burn. Off, the governor gives whatever it wants.' },
  {
    id: 'timing',
    label: 'Injection timing',
    kind: 'slider',
    group: 'tuning',
    default: d.timing,
    min: -5,
    max: 5,
    step: 1,
    format: (v) => signed(v, '°'),
    hint: 'Moves the start of injection. Earlier, the fuel burns nearer top dead centre: higher peak pressure and less fuel per kilowatt-hour, up to what the engine is built to stand. Later, the reverse.',
  },
  { id: 'resetTrips', label: 'Reset shut-down', kind: 'action', group: 'tuning', default: 0, hint: 'Resets the overspeed and lubricating oil shut-downs. Only possible with the speed lever at STOP.' },

  { id: 'oat', label: 'Engine room air', kind: 'slider', group: 'environment', default: d.oat, min: 0, max: 50, step: 1, quantity: 'temperature', hint: 'The turbocharger breathes engine room air. Hot air is thin air.' },
  { id: 'sea', label: 'Sea water temperature', kind: 'slider', group: 'environment', default: d.sea, min: 0, max: 32, step: 1, quantity: 'temperature', hint: 'Everything on board is cooled by the sea in the end. In tropical water the scavenge air comes out of its cooler warmer, less of it fits in the cylinders and the exhaust runs hotter.' },
  { id: 'hull', label: 'Hull resistance', kind: 'slider', group: 'environment', default: d.hull, min: 0.7, max: 1.5, step: 0.05, format: (v) => `${(v * 100).toFixed(0)} %`, hint: '100 % is the loaded ship with a clean hull in calm water. Less: in ballast. More: a fouled hull or a head wind. The propeller cannot change its pitch, so a heavier ship makes every revolution harder to turn.' },
  { id: 'seaState', label: 'Sea state', kind: 'slider', group: 'environment', default: d.seaState, min: 0, max: 1, step: 0.1, format: (v) => (v < 0.05 ? 'Calm' : v < 0.45 ? 'Moderate' : v < 0.8 ? 'Rough' : 'Very rough'), hint: 'In a seaway the stern lifts and the propeller comes part of the way out of the water on every wave: its load falls away and the engine races.' },
  { id: 'moored', label: 'Moored to the quay', kind: 'toggle', group: 'environment', default: d.moored, states: ['NO', 'YES'], hint: 'The ship cannot move, as on a dock trial. The propeller churns standing water, which takes far more torque than water already flowing past.' },
  { id: 'shipRate', label: 'Ship response', kind: 'slider', group: 'environment', default: d.shipRate, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up how fast the ship gathers and loses way. Forty-five thousand tonnes take a quarter of an hour to reach sea speed; 1× is true to life.' },
  { id: 'warmup', label: 'Thermal speed', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up heating and cooling only. A real engine of this size takes hours to warm through; 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Engine' },
  { id: 'output', label: '', columns: 3 },
  { id: 'governor', label: 'Governor and fuel' },
  { id: 'air', label: 'Scavenge air and exhaust' },
  { id: 'pyro', label: 'By cylinder' },
  { id: 'ship', label: 'Propeller and ship' },
  { id: 'startair', label: 'Starting air' },
  { id: 'temps', label: 'Water and oil' },
  { id: 'pumps', label: '', columns: 3 },
];

const BAR = 1e5;
const units = Array.from({ length: N_CYL }, (_, k) => `${k + 1}`);

export const gauges: GaugeSpec[] = [
  { id: 'rpm', label: 'Shaft speed', kind: 'dial', source: 'rpm', quantity: 'rpm', min: -150, max: 150, size: 'large', group: 'power', note: 'ahead to the right, astern to the left', redline: OVERSPEED_RPM },
  { id: 'scavPressure', label: 'Scavenge air', kind: 'dial', source: 'scavPressure', quantity: 'pressure', min: 0, max: 3.5 * BAR, size: 'large', group: 'power', decimals: 2 },
  { id: 'power', label: 'Shaft power', kind: 'readout', source: 'power', quantity: 'power', min: 0, max: 1.1 * RATED_POWER, group: 'output', decimals: 0 },
  { id: 'knots', label: 'Ship speed, knots', kind: 'readout', source: 'knots', quantity: 'none', min: -8, max: 16, group: 'output', decimals: 1 },
  { id: 'speedSet', label: 'Speed asked for', kind: 'readout', source: 'speedSet', quantity: 'rpm', min: -132, max: 132, group: 'output' },

  { id: 'index', label: 'Fuel index', kind: 'readout', source: 'index', quantity: 'percent', min: 0, max: 1, group: 'governor', note: 'how much fuel each injection gets: the only thing the governor moves' },
  { id: 'indexLimit', label: 'Index limit', kind: 'readout', source: 'indexLimit', quantity: 'percent', min: 0, max: 1, group: 'governor', note: 'the most the limiters allow at the present speed and scavenge pressure' },
  { id: 'lambda', label: 'Air excess (lambda)', kind: 'readout', source: 'lambda', quantity: 'ratio', min: 1, max: 6, group: 'governor', note: 'air trapped in the cylinder over the air the fuel needs', ranges: [{ from: 1, to: 1.3, status: 'warning' }] },
  { id: 'smoke', label: 'Smoke', kind: 'readout', source: 'smoke', quantity: 'percent', min: 0, max: 1, group: 'governor', note: 'opacity of the exhaust at the funnel', ranges: [{ from: 0.3, to: 1, status: 'warning' }] },
  { id: 'fuelMass', label: 'Fuel', kind: 'readout', source: 'fuelMass', quantity: 'fuelMassFlow', min: 0, max: 0.5, group: 'governor', decimals: 0 },
  { id: 'sfc', label: 'Fuel per kWh', kind: 'readout', source: 'sfc', quantity: 'none', min: 160, max: 260, group: 'governor', decimals: 0, note: 'grams of fuel for each kilowatt-hour at the shaft; lower is better' },

  { id: 'turbineInlet', label: 'Turbine inlet', kind: 'dial', source: 'turbineInlet', quantity: 'temperature', min: 0, max: 600, size: 'small', group: 'air', ranges: [{ from: 470, to: 520, status: 'warning' }, { from: 520, to: 600, status: 'critical' }], redline: 520 },
  { id: 'scavTemp', label: 'Scavenge air', kind: 'dial', source: 'scavTemp', quantity: 'temperature', min: 0, max: 100, size: 'small', group: 'air', ranges: [{ from: 60, to: 100, status: 'warning' }] },
  { id: 'turboRpm', label: 'Turbocharger', kind: 'readout', source: 'turboRpm', quantity: 'rpm', min: 0, max: 15000, group: 'air' },
  { id: 'airFlow', label: 'Air flow', kind: 'readout', source: 'airFlow', quantity: 'massFlow', min: 0, max: 24, group: 'air', decimals: 1 },
  { id: 'scavDrop', label: 'Scavenge over exhaust', kind: 'readout', source: 'scavDrop', quantity: 'pressure', min: -0.1 * BAR, max: 0.4 * BAR, group: 'air', decimals: 2, note: 'the pressure difference that drives fresh air through the cylinders; it must stay positive' },
  { id: 'mip', label: 'Mean indicated pressure', kind: 'readout', source: 'mip', quantity: 'pressure', min: 0, max: 22 * BAR, group: 'air', decimals: 1, note: 'the steady pressure that would do the same work on the piston over one stroke' },
  { id: 'compressionPressure', label: 'Compression pressure', kind: 'readout', source: 'compressionPressure', quantity: 'pressure', min: 0, max: 170 * BAR, group: 'air', decimals: 0 },
  { id: 'peakPressure', label: 'Peak pressure', kind: 'readout', source: 'peakPressure', quantity: 'pressure', min: 0, max: 210 * BAR, group: 'air', decimals: 0, ranges: [{ from: 195 * BAR, to: 210 * BAR, status: 'warning' }] },

  { id: 'egt', label: 'Exhaust temperature', kind: 'bars', source: units.map((u) => `egt${u}`), quantity: 'temperature', min: 0, max: 550, group: 'pyro', barLabels: units },
  { id: 'pmax', label: 'Peak pressure', kind: 'bars', source: units.map((u) => `pmax${u}`), quantity: 'pressure', min: 0, max: 210 * BAR, group: 'pyro', barLabels: units, decimals: 0 },

  { id: 'thrust', label: 'Propeller thrust, kN', kind: 'readout', source: 'thrustKN', quantity: 'none', min: -700, max: 1150, group: 'ship', decimals: 0, note: 'negative when it pulls the ship astern' },
  { id: 'torque', label: 'Shaft torque', kind: 'readout', source: 'torque', quantity: 'torque', min: -8e5, max: 8e5, group: 'ship', decimals: 0 },
  { id: 'slip', label: 'Propeller slip', kind: 'readout', source: 'slip', quantity: 'percent', min: 0, max: 1, group: 'ship', note: 'how far the ship falls short of the distance the screw would advance in a solid' },
  { id: 'immersion', label: 'Propeller in the water', kind: 'readout', source: 'immersion', quantity: 'percent', min: 0, max: 1, group: 'ship' },

  {
    id: 'startAir', label: 'Air bottles', kind: 'dial', source: 'startAir', quantity: 'pressure', min: 0, max: 32 * BAR, size: 'small', group: 'startair', decimals: 1,
    ranges: [{ from: 0, to: 12 * BAR, status: 'critical' }, { from: 12 * BAR, to: 20 * BAR, status: 'warning' }, { from: 20 * BAR, to: 30 * BAR, status: 'good' }],
  },
  { id: 'fuelPressure', label: 'Fuel pressure', kind: 'dial', source: 'fuelPressure', quantity: 'pressure', min: 0, max: 10 * BAR, size: 'small', group: 'startair', decimals: 1, ranges: [{ from: 7 * BAR, to: 9 * BAR, status: 'good' }] },

  {
    id: 'coolant', label: 'Jacket water', kind: 'dial', source: 'coolant', quantity: 'temperature', min: 0, max: 120, size: 'small', group: 'temps',
    ranges: [{ from: 55, to: 88, status: 'good' }, { from: 88, to: JACKET_ALARM, status: 'warning' }, { from: JACKET_ALARM, to: 120, status: 'critical' }], redline: JACKET_ALARM,
  },
  { id: 'oilTemp', label: 'Lubricating oil', kind: 'dial', source: 'oilTemp', quantity: 'temperature', min: 0, max: 80, size: 'small', group: 'temps', ranges: [{ from: 38, to: 55, status: 'good' }, { from: 55, to: 80, status: 'warning' }] },
  { id: 'oilPressure', label: 'Oil pressure', kind: 'readout', source: 'oilPressure', quantity: 'pressure', min: 0, max: 3.5 * BAR, group: 'pumps', decimals: 1, ranges: [{ from: 0, to: 1.2 * BAR, status: 'critical' }] },
  { id: 'waterPressure', label: 'Jacket water pressure', kind: 'readout', source: 'waterPressure', quantity: 'pressure', min: 0, max: 4.5 * BAR, group: 'pumps', decimals: 1 },
  { id: 'scavBoxTemp', label: `Scavenge box, unit ${FIRE_CYL + 1}`, kind: 'readout', source: 'scavBoxTemp', quantity: 'temperature', min: 0, max: 400, group: 'pumps', ranges: [{ from: 120, to: 400, status: 'critical' }] },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'turningGear', label: 'TURNING GEAR IN', level: 'warn', hint: 'The turning gear is engaged: the engine cannot be started.', active: (o) => o.turningGear > 0.5 },
  { id: 'airOn', label: 'STARTING AIR', level: 'info', hint: 'Compressed air is being let into the cylinders.', active: (o) => o.airOn > 0.5 },
  { id: 'astern', label: 'ASTERN', level: 'info', hint: 'The fuel pumps and the air distributor are set for running astern.', active: (o) => o.astern > 0.5 && o.reversing < 0.5 },
  { id: 'reversing', label: 'REVERSING', level: 'info', hint: 'The reversing gear is moving over. Neither fuel nor starting air is given until it is home.', active: (o) => o.reversing > 0.5 },
  { id: 'wrongWay', label: 'WRONG WAY', level: 'warn', hint: 'The shaft is turning against the direction the engine is set for, driven by the water on the propeller. No fuel is given; starting air will brake it.', active: (o) => o.wrongWay > 0.5 },
  { id: 'blowers', label: 'BLOWERS', level: 'info', hint: 'The auxiliary blowers are running.', active: (o) => o.blowers > 0.2 },
  { id: 'limitTorque', label: 'TORQUE LIMIT', level: 'good', hint: 'The governor wants more fuel than the shaft may carry at this speed. The engine waits for the ship to gather way.', active: (o) => o.limited === 1 },
  { id: 'limitAir', label: 'SCAVENGE LIMIT', level: 'good', hint: 'The governor wants more fuel than the air in the cylinders can burn. The index waits for the turbocharger.', active: (o) => o.limited === 2 },
  { id: 'barred', label: 'BARRED RANGE', level: 'info', hint: `A speed between ${BARRED.from} and ${BARRED.to} rpm was asked for. The shafting twists in resonance there, so the governor holds the engine just below.`, active: (o) => o.barred > 0.5 },
  { id: 'slowdown', label: 'SLOW DOWN', level: 'alert', hint: `The safety system has brought the engine down to ${SLOWDOWN_RPM} rpm, for hot jacket water or a scavenge fire, until the cause has gone.`, active: (o) => o.slowdown > 0.5 },
  { id: 'overspeed', label: 'OVERSPEED', level: 'alert', hint: `The shaft passed ${OVERSPEED_RPM} rpm and the fuel is shut off. Lever to STOP, then reset.`, active: (o) => o.tripOverspeed > 0.5 },
  { id: 'lowOil', label: 'OIL SHUT-DOWN', level: 'alert', hint: 'The engine turned without lubricating oil pressure and was shut down. Lever to STOP, start the pump, then reset.', active: (o) => o.tripOil > 0.5 },
  { id: 'fire', label: 'SCAVENGE FIRE', level: 'alert', hint: 'The air space round the bottom of a liner is far hotter than the air going into it: the oily deposits in it are burning.', active: (o) => o.fire > 0.5 },
  { id: 'smoke', label: 'SMOKE', level: 'warn', hint: 'Black smoke at the funnel: fuel is leaving the cylinders unburned for want of air.', active: (o) => o.smoke > 0.3 },
  { id: 'heater', label: 'PREHEATING', level: 'info', hint: 'The preheater is warming the jacket water.', active: (o) => o.heater > 0.5 },
  { id: 'lowAir', label: 'LOW START AIR', level: 'warn', hint: 'Less than 12 bar in the starting air bottles: only a few starts left until the compressors have refilled them.', active: (o) => o.startAir < 12e5 },
];

export const faults: FaultSpec[] = [
  { id: 'exhaustValve', label: 'Leaking exhaust valve', description: `The exhaust valve of unit ${LEAK_CYL + 1} no longer seals: its seat is burned.`, symptoms: `Gas blows past it during compression and combustion. On the cylinder display the compression and peak pressures of unit ${LEAK_CYL + 1} are well below the others, and its exhaust is the hottest of the six.`, onGauges: true },
  { id: 'fuelPump', label: 'Fuel pump cut out', description: `The injection pump of unit ${DEAD_CYL + 1} delivers nothing.`, symptoms: `The exhaust temperature of unit ${DEAD_CYL + 1} falls to that of the scavenge air. Five units cannot hold sea speed: the turbine gets cold air from one cylinder in six, the scavenge pressure falls, and the limiter holds the fuel back. The engine settles some twenty revolutions lower, with hotter exhaust on the units that fire.`, onGauges: true },
  { id: 'scavFire', label: 'Scavenge fire', description: `The oily sludge in the scavenge box of unit ${FIRE_CYL + 1} catches fire.`, symptoms: `The scavenge box temperature of that unit climbs past 300 °C and its exhaust runs far hotter than the rest, because the cylinder is being filled with hot, thin air. The safety system slows the engine down. The fire lasts until the fault is cleared.`, onGauges: true },
  { id: 'airLeak', label: 'Starting air leak', description: 'A starting air pipe leaks faster than the compressors can make up.', symptoms: 'The bottle pressure falls steadily. Below about seven bar there is not enough to turn the engine over fast enough to fire: a ship that cannot start its engine cannot go astern either.', onGauges: true },
  { id: 'blowers', label: 'Auxiliary blowers failed', description: 'Neither auxiliary blower runs.', symptoms: 'At sea speed nothing changes: the turbocharger does all the work. At low speed the scavenge pressure falls to that of the exhaust and hardly any fresh air reaches the cylinders: the air excess falls and the exhaust heats up turn by turn until, after a few minutes, the engine smokes and stalls. From rest it will not pull away at all.', onGauges: true },
  { id: 'waterPump', label: 'Jacket water pump failed', description: 'The jacket cooling water stops circulating.', symptoms: `The water round the liners heats up within minutes. At ${JACKET_ALARM} °C the safety system slows the engine down to ${SLOWDOWN_RPM} rpm.`, onGauges: true },
  { id: 'turbo', label: 'Fouled turbocharger', description: 'Deposits on the turbine nozzle ring and blades: the turbine gets less out of the same gas.', symptoms: 'Lower scavenge pressure at every speed, less air excess and a turbine inlet some sixty degrees hotter. Compression and peak pressures fall with the scavenge pressure. Short of air, the limiter holds the fuel back: sea speed is only just held, and working up to it from dead slow takes far longer.', onGauges: true },
];
