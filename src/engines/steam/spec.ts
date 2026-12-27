import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import { BOILER_P, SPEED_LIMIT } from './params';
import { FULL_GEAR } from './valvegear';

/** The footplate of the steam locomotive, as data. */

const d = INPUT_DEFAULTS;
const BAR = 1e5;
const pct = (v: number) => `${(v * 100).toFixed(0)} %`;

export const controlGroups: ControlGroupSpec[] = [
  { id: 'driver', label: 'Driver', dock: 'main' },
  { id: 'switches', label: '', dock: 'main' },
  { id: 'air', label: 'Fire', dock: 'main' },
  { id: 'fireman', label: 'Fireman', dock: 'main' },
  { id: 'environment', label: 'Conditions', dock: 'environment' },
];

/** The cut-off scale in words. */
export function cutText(v: number): string {
  if (Math.abs(v) < 0.02) return 'mid gear';
  return `${(Math.abs(v) * 100).toFixed(0)} %\n${v > 0 ? 'forward' : 'reverse'}`;
}

export const controls: ControlSpec[] = [
  {
    id: 'regulator',
    label: 'Regulator',
    kind: 'lever',
    group: 'driver',
    default: d.regulator,
    min: 0,
    max: 1,
    step: 0.01,
    color: '#c0392f',
    ends: ['OPEN', 'SHUT'],
    format: (v) => (v < 0.02 ? 'shut' : pct(v)),
    hint: 'Lets steam out of the boiler to the cylinders. Open it gently to start, before the wheels slip; once running fast, a good driver opens it wide and regulates with the cut-off.',
  },
  {
    id: 'cutoff',
    label: 'Cut-off',
    kind: 'lever',
    group: 'driver',
    default: d.cutoff,
    min: -0.65,
    max: 0.65,
    step: 0.01,
    color: '#3f6fa8',
    ends: ['FORWARD', 'REVERSE'],
    format: cutText,
    hint: 'How far the piston has gone when the valve shuts off its steam. 65 % pulls hardest, for starting; at speed 15 to 25 % lets the steam expand and do its work with a third less of it. Through the middle, the engine is reversed.',
  },
  {
    id: 'brake',
    label: 'Brake',
    kind: 'lever',
    group: 'driver',
    default: d.brake,
    min: 0,
    max: 1,
    step: 0.01,
    color: '#8d6a2f',
    ends: ['ON', 'OFF'],
    format: (v) => (v < 0.02 ? 'off' : pct(v)),
    hint: 'The vacuum brake of engine and train. On the testing plant the rollers do the braking.',
  },
  { id: 'cocks', label: 'Cylinder cocks', kind: 'toggle', group: 'switches', default: d.cocks, states: ['SHUT', 'OPEN'], hint: 'Six small drains under the cylinders. Steam turns to water on cold iron, and water cannot be compressed: leave them open for the first few turns, then shut them.' },
  { id: 'sand', label: 'Sanding', kind: 'toggle', group: 'switches', default: d.sand, states: ['OFF', 'ON'], hint: 'Blows dry sand under the driving wheels. On a wet rail it nearly doubles the grip.' },
  { id: 'whistle', label: 'Whistle', kind: 'action', group: 'switches', default: 0, hint: 'Sound it before moving off.' },
  {
    id: 'damper',
    label: 'Dampers',
    kind: 'lever',
    group: 'air',
    default: d.damper,
    min: 0,
    max: 1,
    step: 0.05,
    color: '#5d6670',
    ends: ['OPEN', 'SHUT'],
    format: (v, sim) => (sim.inputs.fireman > 0.5 && v > 0.02 && sim.outputs.damper < v - 0.1 ? `${pct(v)}\neased to ${pct(sim.outputs.damper)}` : pct(v)),
    hint: 'Doors in the ashpan that let air in under the fire.',
  },
  {
    id: 'blower',
    label: 'Blower',
    kind: 'lever',
    group: 'air',
    default: d.blower,
    min: 0,
    max: 1,
    step: 0.05,
    color: '#5d6670',
    ends: ['OPEN', 'SHUT'],
    format: (v) => (v < 0.02 ? 'shut' : pct(v)),
    hint: 'A ring of steam jets round the blast pipe that draws the fire when there is no exhaust to do it: standing still, and always before shutting the regulator at speed.',
  },
  {
    id: 'door',
    label: 'Fire hole door',
    kind: 'lever',
    group: 'air',
    default: d.door,
    min: 0,
    max: 1,
    step: 0.05,
    color: '#5d6670',
    ends: ['OPEN', 'SHUT'],
    format: (v, sim) => (sim.outputs.door > v + 0.03 ? `${pct(v)}\nat ${pct(sim.outputs.door)}` : pct(v)),
    hint: 'Air over the fire burns the gas that fresh coal gives off, and clears the smoke. Too much of it only cools the firebox.',
  },
  { id: 'fireman', label: 'Fireman', kind: 'toggle', group: 'fireman', default: d.fireman, states: ['MANUAL', 'AUTO'], hint: 'In AUTO the fireman keeps the fire and the water by himself, and eases the dampers when the boiler is full. Blower and dampers are yours. In MANUAL everything is.' },
  { id: 'exhaustInjector', label: 'Exhaust injector', kind: 'toggle', group: 'fireman', default: d.exhaustInjector, states: ['OFF', 'ON'], hint: 'Feeds water into the boiler with the help of exhaust steam, which costs nothing. It works only while the engine is working. In AUTO the fireman sees to it.' },
  { id: 'injector', label: 'Live steam injector', kind: 'toggle', group: 'fireman', default: d.injector, states: ['OFF', 'ON'], hint: 'Feeds water into the boiler with steam from the boiler itself, standing or running. Cold water lowers the pressure. In AUTO the fireman sees to it.' },
  { id: 'clean', label: 'Clean the fire', kind: 'action', group: 'fireman', default: 0, hint: 'Breaks up the clinker and rakes out the ash. Only standing still.' },
  {
    id: 'firing',
    label: 'Firing',
    kind: 'lever',
    group: 'fireman',
    default: d.firing,
    min: 0,
    max: 60,
    step: 1,
    color: '#26292e',
    ends: ['60', '0'],
    format: (v, sim) => (sim.inputs.fireman > 0.5 ? `auto\n${sim.outputs.firing.toFixed(0)} kg/min` : `${v.toFixed(0)} kg/min`),
    hint: 'Coal shovelled on to the fire. A strong man keeps up about 34 kg a minute.',
  },

  { id: 'train', label: 'Train', kind: 'slider', group: 'environment', default: d.train, min: 0, max: 600, step: 20, format: (v) => (v < 1 ? 'light engine' : `${v.toFixed(0)} t`), hint: 'Mass of the train behind the tender. A carriage weighs about 35 tonnes: the Flying Scotsman ran with eleven to fourteen.' },
  { id: 'grade', label: 'Gradient', kind: 'slider', group: 'environment', default: d.grade, min: -10, max: 20, step: 0.5, format: (v) => (Math.abs(v) < 0.1 ? 'level' : `1 in ${(1000 / Math.abs(v)).toFixed(0)} ${v > 0 ? 'up' : 'down'}`), hint: 'The rollers brake harder for a climb, and drive for a descent. The East Coast main line rises at 1 in 200 for miles, and out of King’s Cross at 1 in 105.' },
  { id: 'rail', label: 'Rail', kind: 'slider', group: 'environment', default: d.rail, min: 0.4, max: 1, step: 0.05, format: (v) => (v > 0.9 ? 'dry' : v > 0.7 ? 'damp' : v > 0.5 ? 'wet' : 'greasy'), hint: 'What the wheels have to hold on to. The first drops of rain on a dirty rail are the worst.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -15, max: 35, step: 1, quantity: 'temperature' },
  { id: 'warmup', label: 'Boiler clock', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 40, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'How many times faster than life the fire, the boiler and the coal and water it uses go. A real boiler answers in minutes; from cold it takes a night. 1× is true to life.' },
  { id: 'haste', label: 'Train response', kind: 'slider', group: 'environment', default: d.haste, min: 1, max: 12, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'How many times sooner than in life the train gains and loses speed. The pull it needs to keep running is not changed. 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'run', label: 'Running' },
  { id: 'pull', label: '', columns: 3 },
  { id: 'steam', label: 'Boiler and steam' },
  { id: 'steamMore', label: '', columns: 3 },
  { id: 'fire', label: 'Fire and draught' },
  { id: 'engine', label: 'Cylinders' },
  { id: 'use', label: 'Coal and water', columns: 3 },
];

export const gauges: GaugeSpec[] = [
  { id: 'speed', label: 'Speed', kind: 'dial', source: 'speed', quantity: 'landSpeed', min: 0, max: 50, size: 'large', group: 'run', redline: SPEED_LIMIT },
  {
    id: 'boilerP', label: 'Boiler pressure', kind: 'dial', source: 'boilerP', quantity: 'pressure', min: 0, max: 18 * BAR, size: 'large', group: 'run', decimals: 1,
    ranges: [{ from: 13 * BAR, to: BOILER_P, status: 'good' }, { from: BOILER_P, to: 18 * BAR, status: 'warning' }], redline: BOILER_P,
  },
  { id: 'effort', label: 'Pull at the rim', kind: 'readout', source: 'effort', quantity: 'force', min: 0, max: 160e3, group: 'pull' },
  { id: 'drawbar', label: 'Pull on the train', kind: 'readout', source: 'drawbar', quantity: 'force', min: 0, max: 130e3, group: 'pull' },
  { id: 'power', label: 'Power on the pistons', kind: 'readout', source: 'power', quantity: 'power', min: 0, max: 2.1e6, group: 'pull', decimals: 0 },

  {
    id: 'level', label: 'Water in the glass', kind: 'dial', source: 'level', quantity: 'percent', min: 0, max: 1, size: 'small', group: 'steam',
    ranges: [{ from: 0, to: 0.15, status: 'critical' }, { from: 0.15, to: 0.3, status: 'warning' }, { from: 0.3, to: 0.9, status: 'good' }, { from: 0.9, to: 1, status: 'warning' }],
  },
  { id: 'chestP', label: 'Steam chest pressure', kind: 'dial', source: 'chestP', quantity: 'pressure', min: 0, max: 18 * BAR, size: 'small', group: 'steam', decimals: 1 },
  { id: 'steamTemp', label: 'Superheat', kind: 'readout', source: 'steamTemp', quantity: 'temperature', min: 100, max: 400, group: 'steamMore', note: 'temperature of the steam after it has been through the fire tubes a second time' },
  { id: 'steam', label: 'Steam used', kind: 'readout', source: 'steam', quantity: 'massFlow', min: 0, max: 5, group: 'steamMore', decimals: 2 },
  { id: 'feed', label: 'Feed water', kind: 'readout', source: 'feed', quantity: 'massFlow', min: 0, max: 5, group: 'steamMore', decimals: 2 },

  { id: 'fireTemp', label: 'Firebox', kind: 'dial', source: 'fireTemp', quantity: 'temperature', min: 0, max: 1800, size: 'small', group: 'fire' },
  { id: 'draught', label: 'Smokebox vacuum', kind: 'dial', source: 'draught', quantity: 'none', min: 0, max: 5000, size: 'small', group: 'fire', decimals: 0, note: 'pascals: a hundred of them are a centimetre of water' },
  { id: 'coal', label: 'Coal on the grate', kind: 'readout', source: 'coal', quantity: 'none', min: 0, max: 900, group: 'fire', decimals: 0, note: 'kilograms: a good fire is about 500', ranges: [{ from: 0, to: 120, status: 'warning' }, { from: 820, to: 2000, status: 'warning' }] },
  { id: 'burn', label: 'Coal burned', kind: 'readout', source: 'burn', quantity: 'fuelMassFlow', min: 0, max: 0.7, group: 'fire' },
  { id: 'smokebox', label: 'Smokebox', kind: 'readout', source: 'smokeboxTemp', quantity: 'temperature', min: 0, max: 450, group: 'fire', note: 'what is left of the heat when the gas has been through the tubes' },
  { id: 'smoke', label: 'Smoke', kind: 'readout', source: 'smoke', quantity: 'percent', min: 0, max: 1, group: 'fire', ranges: [{ from: 0.5, to: 1, status: 'warning' }] },

  { id: 'powers', label: 'Power by cylinder', kind: 'bars', source: ['powerR', 'powerM', 'powerL'], quantity: 'power', min: 0, max: 800e3, group: 'engine', barLabels: ['Right', 'Inside', 'Left'] },
  { id: 'exhaustP', label: 'Blast pipe', kind: 'dial', source: 'exhaustP', quantity: 'pressure', min: 0, max: 1 * BAR, size: 'small', group: 'engine', decimals: 2 },
  { id: 'cylWater', label: 'Water in the cylinders', kind: 'readout', source: 'cylWater', quantity: 'volume', min: 0, max: 12, group: 'engine', decimals: 1, ranges: [{ from: 3, to: 100, status: 'warning' }] },
  { id: 'bigEnd', label: 'Inside big end', kind: 'readout', source: 'bigEnd', quantity: 'temperature', min: 0, max: 150, group: 'engine', ranges: [{ from: 95, to: 400, status: 'critical' }] },
  { id: 'slip', label: 'Wheel slip', kind: 'readout', source: 'slip', quantity: 'landSpeed', min: 0, max: 20, group: 'engine', ranges: [{ from: 0.4, to: 100, status: 'warning' }] },
  { id: 'steamPerKwh', label: 'Steam per kWh', kind: 'readout', source: 'steamPerKwh', quantity: 'none', min: 5, max: 20, group: 'engine', decimals: 1, note: 'kilograms of steam for each kilowatt-hour on the pistons; lower is better' },

  { id: 'coalUsed', label: 'Coal, kg', kind: 'readout', source: 'coalUsed', quantity: 'none', min: 0, max: 8000, group: 'use', decimals: 0 },
  { id: 'waterUsed', label: 'Water', kind: 'readout', source: 'waterUsed', quantity: 'volume', min: 0, max: 22700, group: 'use', decimals: 0 },
  { id: 'efficiency', label: 'Efficiency', kind: 'readout', source: 'efficiency', quantity: 'percent', min: 0, max: 0.12, group: 'use', decimals: 1, note: 'share of the heat of the coal that reaches the pistons' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'plug', label: 'PLUG MELTED', level: 'alert', hint: 'The top of the firebox came dry. The fire is out.', active: (o) => o.plug > 0.5 },
  { id: 'lowWater', label: 'LOW WATER', level: 'alert', hint: 'The water is near the bottom of the gauge glass.', active: (o) => o.level < 0.12 && o.plug < 0.5 },
  { id: 'priming', label: 'PRIMING', level: 'alert', hint: 'Water is carried over from the boiler with the steam.', active: (o) => o.priming > 0.25 },
  { id: 'slipping', label: 'SLIPPING', level: 'warn', hint: 'The driving wheels turn faster than the train moves.', active: (o) => o.slipping > 0.5 },
  { id: 'water', label: 'WATER IN CYLINDERS', level: 'warn', hint: 'Steam has turned to water in the cylinders. Open the cylinder cocks.', active: (o) => o.cylWater > 3 },
  { id: 'hot', label: 'BIG END HOT', level: 'alert', hint: 'The bearing of the inside connecting rod is overheating.', active: (o) => o.bigEnd > 95 },
  { id: 'cocks', label: 'COCKS OPEN', level: 'info', hint: 'The cylinder drains blow steam to the air.', active: (o) => o.cocksOpen > 0.5 && o.chestP > 0.3e5 },
  { id: 'pop', label: 'BLOWING OFF', level: 'info', hint: 'The safety valves have lifted at 220 psi.', active: (o) => o.popped > 0 },
  { id: 'smoke', label: 'SMOKE', level: 'warn', hint: 'Gas from the coal leaves the chimney unburned.', active: (o) => o.smoke > 0.6 },
];

export const faults: FaultSpec[] = [
  { id: 'conjugated', label: 'Worn conjugated gear', description: 'The pins of the two levers that work the inside valve have worn, and the play adds up: at speed the inside valve overshoots.', symptoms: 'Nothing at low speed. As the wheels turn faster the inside cylinder does more and more than its share, and its big end runs warm. This was the weakness of the class when maintenance suffered in the war.', onGauges: true },
  { id: 'bigEnd', label: 'Inside big end short of oil', description: 'The oil hole of the inside connecting rod’s bearing is blocked.', symptoms: 'The inside big end grows hotter the faster the engine runs, until the smell gives it away.', onGauges: true },
  { id: 'valveRings', label: 'Broken valve rings, right side', description: 'The rings of the right-hand piston valve have broken: live steam blows straight through to the chimney.', symptoms: 'A steady roar in the chimney between the beats, even standing with the regulator open; more steam and more coal for the same work.', onGauges: true },
  { id: 'airLeak', label: 'Smokebox door drawing air', description: 'The smokebox door is not tight. The blast draws air in through the gap instead of through the fire.', symptoms: 'Little vacuum, a dull fire, and a boiler that will not steam, however hard the engine works.', onGauges: true },
  { id: 'tubes', label: 'Dirty tubes', description: 'Many of the tubes are choked with ash and soot.', symptoms: 'The gas arrives hotter in the smokebox, having had less time and iron to leave its heat in; pressure and superheat are hard to keep.', onGauges: true },
  { id: 'clinker', label: 'Clinkered fire', description: 'Bad coal: its ash has melted and set into sheets of clinker on the grate, which no air gets through.', symptoms: 'Burning falls off although the vacuum is good. Stop and clean the fire.', onGauges: true },
  { id: 'injector', label: 'Live steam injector failed', description: 'The live steam injector blows steam from its overflow and delivers no water.', symptoms: 'With the engine standing there is no way left to put water into the boiler; running, only the exhaust injector.', onGauges: true },
  { id: 'safetyValve', label: 'Safety valve lifting early', description: 'A spring of the safety valves has lost its strength.', symptoms: 'The boiler blows off at 12 bar and cannot be brought to its full pressure.', onGauges: true },
  { id: 'cocksStuck', label: 'Cylinder cocks stuck shut', description: 'The gear of the cylinder cocks has seized with the cocks shut.', symptoms: 'No steam at the front end on starting. Water stays in the cylinders: warm them slowly, with the regulator hardly open.' },
  { id: 'foaming', label: 'Foaming boiler water', description: 'The boiler is due for a wash-out: salts and dirt in the water make it foam.', symptoms: 'Water is carried over with the steam at a level that would normally be safe. Work with the water low in the glass.', onGauges: true },
];

/** Full gear on the driver's scale. */
export const FULL_FORWARD = Math.min(0.65, FULL_GEAR);
