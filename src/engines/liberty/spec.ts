import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import { BOILER_P, BURNERS, PSI, RATED_POWER, TELEGRAPH } from './params';

/** The starting platform of the Liberty ship's engine, as data. */

const d = INPUT_DEFAULTS;
const BAR = 1e5;
const pct = (v: number) => `${(v * 100).toFixed(0)} %`;
const shut = (v: number) => (v < 0.015 ? 'shut' : pct(v));

export const controlGroups: ControlGroupSpec[] = [
  { id: 'bridge', label: 'Bridge', dock: 'main' },
  { id: 'steam', label: 'Steam', dock: 'main' },
  { id: 'direction', label: 'Reversing', dock: 'main' },
  { id: 'links', label: 'Linking up', dock: 'main' },
  { id: 'switches', label: 'Water', dock: 'main' },
  { id: 'crew', label: 'Crew', dock: 'main' },
  { id: 'environment', label: 'Conditions', dock: 'environment' },
];

/** An order of the telegraph in words. */
export function orderText(v: number): string {
  const t = TELEGRAPH[Math.max(0, Math.min(TELEGRAPH.length - 1, Math.round(v)))];
  if (t.rpm === 0) return 'Stop';
  return `${t.label}${t.rpm < 0 ? ' astern' : t.label === 'Sea speed' ? '' : ' ahead'}\n${Math.abs(t.rpm)} rpm`;
}
const gearText = (v: number): string => (Math.abs(v) < 0.05 ? 'middle' : `${Math.abs(v) > 0.985 ? 'full' : pct(Math.abs(v))}\n${v > 0 ? 'ahead' : 'astern'}`);
const linkText = (v: number): string => (v < 0.02 ? 'full travel' : v > 0.98 ? 'linked up' : `in ${pct(v)}`);
const link = (id: string, label: string, text: string): ControlSpec => ({
  id,
  label,
  kind: 'lever',
  group: 'links',
  default: d[id],
  min: 0,
  max: 1,
  step: 0.05,
  color: '#8d6a2f',
  ends: ['IN', 'OUT'],
  format: linkText,
  hint: text,
});

export const controls: ControlSpec[] = [
  {
    id: 'telegraph',
    label: 'Telegraph',
    kind: 'lever',
    group: 'bridge',
    default: d.telegraph,
    min: 0,
    max: TELEGRAPH.length - 1,
    step: 1,
    color: '#c9a23b',
    ends: ['AHEAD', 'ASTERN'],
    format: orderText,
    hint: 'What the bridge asks for. It moves nothing but a pointer and a bell: the engineer has to do it by hand, with the gear and the throttle.',
  },

  { id: 'stopValve', label: 'Main stop valve', kind: 'toggle', group: 'steam', default: d.stopValve, states: ['SHUT', 'OPEN'], hint: 'Between the boilers and the engine. Nothing gets steam before it is open.' },
  {
    id: 'throttle',
    label: 'Throttle',
    kind: 'lever',
    group: 'steam',
    default: d.throttle,
    min: 0,
    max: 1,
    step: 0.01,
    color: '#c0392f',
    ends: ['OPEN', 'SHUT'],
    format: shut,
    hint: 'Steam to the high pressure cylinder. With no governor on this engine, the hand on this wheel is all that keeps it from racing in a heavy sea.',
  },
  {
    id: 'bypass',
    label: 'Bypass',
    kind: 'lever',
    group: 'steam',
    default: d.bypass,
    min: 0,
    max: 1,
    step: 0.01,
    color: '#a8553a',
    ends: ['OPEN', 'SHUT'],
    format: shut,
    hint: 'Live steam straight to the medium and low pressure chests: a little to warm them through, more to help the engine off a dead point. Shut it once the engine runs.',
  },

  {
    id: 'gear',
    label: 'Reversing gear',
    kind: 'lever',
    group: 'direction',
    default: d.gear,
    min: -1,
    max: 1,
    step: 0.05,
    color: '#3f6fa8',
    ends: ['AHEAD', 'ASTERN'],
    format: gearText,
    hint: 'Shifts the links under the valve rods, with a small steam engine of its own. In the middle the valves hardly move and the engine stands. Shut the throttle before going across.',
  },
  { id: 'turning', label: 'Turning gear', kind: 'toggle', group: 'direction', default: d.turning, states: ['OUT', 'IN'], hint: 'A little steam engine with a worm, put into the big toothed wheel at the after end: it turns the shaft once in ten minutes, faster here, to warm the engine evenly. Take it out before giving steam.' },

  link('linkHP', 'HP link', 'Pulls the link of the HP valve towards the middle: the valve travels less and shuts sooner, and the steam has longer to expand. The first cylinder decides how much steam the whole engine takes.'),
  link('linkMP', 'MP link', 'An earlier cut-off here takes less steam out of the MP receiver. The pressure in it rises until as much goes out as comes in: the medium pressure cylinder does more of the work, and the high pressure one less.'),
  link('linkLP', 'LP link', 'The same for the LP receiver: pulled in, the low pressure cylinder works harder and the medium pressure one less. The three screws are how an engineer shares out the work.'),

  { id: 'drains', label: 'Drains', kind: 'toggle', group: 'switches', default: d.drains, states: ['SHUT', 'OPEN'], hint: 'Cocks at the bottom of the cylinders and chests. Steam turns to water on cold iron and cannot be squeezed: open while warming through and for the first turns, then shut, as they let air into the condenser.' },
  { id: 'circ', label: 'Circulating pump', kind: 'toggle', group: 'switches', default: d.circ, states: ['OFF', 'ON'], hint: 'Sends the sea through the tubes of the condenser. It has its own small steam engine. Without it there is no vacuum, and soon more pressure behind the last piston than in front.' },
  { id: 'service', label: 'Cooling water', kind: 'toggle', group: 'switches', default: d.service, states: ['OFF', 'ON'], hint: 'Sea water to the guides of the crossheads and to the bearings.' },

  { id: 'oilers', label: 'Oilers', kind: 'toggle', group: 'crew', default: d.oilers, states: ['ON CALL', 'ON WATCH'], hint: 'On watch they go round by themselves, with a can in one hand and the other on the big ends as they fly past, to feel whether they run warm. On call they go only when you send them.' },
  { id: 'oilRound', label: 'Oil round', kind: 'action', group: 'crew', default: 0, hint: 'Send the oilers round now. A round lasts about a quarter of an hour of the engine’s time.' },
  { id: 'fireman', label: 'Fireman', kind: 'toggle', group: 'crew', default: d.fireman, states: ['MANUAL', 'AUTO'], hint: 'In AUTO the fireman lights and shuts off burners to hold the pressure. In MANUAL the burners are yours; the feed water still looks after itself.' },
  {
    id: 'burners',
    label: 'Oil burners',
    kind: 'lever',
    group: 'crew',
    default: d.burners,
    min: 0,
    max: BURNERS,
    step: 1,
    color: '#26292e',
    ends: [`${BURNERS}`, '0'],
    format: (v, sim) => (sim.inputs.fireman > 0.5 ? `auto\n${(sim.outputs.lit ?? 0).toFixed(1)} lit` : `${v.toFixed(0)} lit`),
    hint: 'Burners lit under the two boilers, with the fireman in MANUAL.',
  },

  { id: 'sea', label: 'Sea temperature', kind: 'slider', group: 'environment', default: d.sea, min: 0, max: 32, step: 1, quantity: 'temperature', hint: 'The colder the sea, the deeper the vacuum.' },
  { id: 'seaState', label: 'Sea', kind: 'slider', group: 'environment', default: d.seaState, min: 0, max: 1, step: 0.05, format: (v) => (v < 0.05 ? 'calm' : v < 0.35 ? 'moderate' : v < 0.7 ? 'rough' : 'very high'), hint: 'In a head sea the stern lifts the propeller half out of the water, and with nothing to hold it the engine races.' },
  { id: 'hull', label: 'Resistance', kind: 'slider', group: 'environment', default: d.hull, min: 0.5, max: 2, step: 0.05, format: (v) => (Math.abs(v - 1) < 0.03 ? 'loaded, clean' : v < 1 ? `${pct(v)}: in ballast` : `${pct(v)}: foul bottom`), hint: 'How hard the ship is to push at a given speed, compared with a loaded one fresh from the dock.' },
  { id: 'moored', label: 'Ship', kind: 'toggle', group: 'environment', default: d.moored, states: ['UNDER WAY', 'MOORED'], hint: 'Moored, the ship stays where it is and the propeller only stirs the harbour. A new engine was tried out like this for hours.' },
  { id: 'oat', label: 'Engine room', kind: 'slider', group: 'environment', default: d.oat, min: 5, max: 50, step: 1, quantity: 'temperature' },
  { id: 'warmup', label: 'Heat clock', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 40, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'How many times faster than life iron warms, bearings run hot and oil is used up; pressure and vacuum follow at about a third of that. A real engine was warmed through for hours. 1× is true to life.' },
  { id: 'shipRate', label: 'Ship response', kind: 'slider', group: 'environment', default: d.shipRate, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'How many times sooner than in life the ship gathers and loses way. The push it needs is not changed. 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'run', label: 'Running' },
  { id: 'runMore', label: '', columns: 3 },
  { id: 'board', label: 'Gauge board' },
  { id: 'work', label: 'Cylinders' },
  { id: 'cond', label: 'Condenser' },
  { id: 'bearings', label: 'Bearings, by hand' },
  { id: 'use', label: 'Boilers and oil', columns: 3 },
];

export const gauges: GaugeSpec[] = [
  {
    id: 'rpm', label: 'Revolutions', kind: 'dial', source: 'rpmAbs', quantity: 'rpm', min: 0, max: 120, size: 'large', group: 'run', decimals: 0, redline: 98,
    ranges: [{ from: 60, to: 80, status: 'good' }, { from: 80, to: 98, status: 'warning' }],
  },
  { id: 'power', label: 'Indicated power', kind: 'dial', source: 'power', quantity: 'power', min: 0, max: 2.5e6, size: 'large', group: 'run', decimals: 0, ranges: [{ from: 0.85 * RATED_POWER, to: 1.06 * RATED_POWER, status: 'good' }] },
  { id: 'knots', label: 'Ship speed, knots', kind: 'readout', source: 'knots', quantity: 'none', min: -8, max: 13, group: 'runMore', decimals: 1 },
  { id: 'thrust', label: 'Thrust, kN', kind: 'readout', source: 'thrustKN', quantity: 'none', min: 0, max: 350, group: 'runMore', decimals: 0 },
  { id: 'shaftPower', label: 'To the propeller', kind: 'readout', source: 'shaftPower', quantity: 'power', min: 0, max: 2e6, group: 'runMore', decimals: 0 },

  {
    id: 'boilerP', label: 'Boilers', kind: 'dial', source: 'boilerP', quantity: 'pressure', min: 0, max: 20 * BAR, size: 'small', group: 'board', decimals: 1, redline: BOILER_P + 5 * PSI,
    ranges: [{ from: 13 * BAR, to: BOILER_P + 5 * PSI, status: 'good' }],
  },
  { id: 'chestP', label: 'HP chest', kind: 'dial', source: 'chestP', quantity: 'pressure', min: 0, max: 20 * BAR, size: 'small', group: 'board', decimals: 1 },
  { id: 'receiver1', label: 'MP receiver', kind: 'dial', source: 'receiver1', quantity: 'pressure', min: 0, max: 10 * BAR, size: 'small', group: 'board', decimals: 1 },
  { id: 'receiver2', label: 'LP receiver', kind: 'dial', source: 'receiver2', quantity: 'pressure', min: -1 * BAR, max: 3 * BAR, size: 'small', group: 'board', decimals: 2, note: 'below zero: a vacuum, even before the last cylinder' },

  { id: 'powers', label: 'Power by cylinder', kind: 'bars', source: ['powerHP', 'powerMP', 'powerLP'], quantity: 'power', min: 0, max: 900e3, group: 'work', barLabels: ['HP', 'MP', 'LP'] },
  { id: 'walls', label: 'Iron of the cylinders', kind: 'bars', source: ['wallHP', 'wallMP', 'wallLP'], quantity: 'temperature', min: 0, max: 220, group: 'work', barLabels: ['HP', 'MP', 'LP'] },
  { id: 'water', label: 'Water in the cylinders, kg', kind: 'readout', source: 'water', quantity: 'none', min: 0, max: 20, group: 'work', decimals: 1, ranges: [{ from: 5, to: 200, status: 'warning' }] },
  { id: 'steamPerKwh', label: 'Steam per kWh', kind: 'readout', source: 'steamPerKwh', quantity: 'none', min: 4, max: 14, group: 'work', decimals: 1, note: 'kilograms for each kilowatt-hour on the pistons; the locomotive needs about half as much again' },

  { id: 'vacuum', label: 'Vacuum', kind: 'dial', source: 'vacuum', quantity: 'manifoldPressure', min: 0, max: 101.3e3, size: 'small', group: 'cond', decimals: 1, ranges: [{ from: 82e3, to: 101.3e3, status: 'good' }] },
  { id: 'seaOut', label: 'Sea water leaving', kind: 'dial', source: 'seaOut', quantity: 'temperature', min: 0, max: 80, size: 'small', group: 'cond' },
  { id: 'hotwell', label: 'Feed water', kind: 'readout', source: 'hotwell', quantity: 'temperature', min: 0, max: 100, group: 'cond', note: 'what the air pump lifts out of the condenser' },
  { id: 'salt', label: 'Salt in the boilers', kind: 'readout', source: 'salt', quantity: 'percent', min: 0, max: 1, group: 'cond', note: 'of what they can stand', ranges: [{ from: 0.3, to: 0.7, status: 'warning' }, { from: 0.7, to: 5, status: 'critical' }] },

  { id: 'pins', label: 'Crank pins', kind: 'bars', source: ['pinHP', 'pinMP', 'pinLP'], quantity: 'temperature', min: 0, max: 120, group: 'bearings', barLabels: ['HP', 'MP', 'LP'], ranges: [{ from: 78, to: 400, status: 'critical' }] },
  { id: 'mains', label: 'Shaft and guides', kind: 'bars', source: ['mains', 'guides'], quantity: 'temperature', min: 0, max: 120, group: 'bearings', barLabels: ['Shaft', 'Guides'], ranges: [{ from: 78, to: 400, status: 'critical' }] },

  { id: 'steam', label: 'Steam used', kind: 'readout', source: 'steam', quantity: 'massFlow', min: 0, max: 5, group: 'use', decimals: 2 },
  { id: 'oil', label: 'Fuel oil', kind: 'readout', source: 'oil', quantity: 'fuelMassFlow', min: 0, max: 0.4, group: 'use' },
  { id: 'efficiency', label: 'Efficiency', kind: 'readout', source: 'efficiency', quantity: 'percent', min: 0, max: 0.2, group: 'use', decimals: 1, note: 'share of the heat of the oil that reaches the pistons' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'broken', label: 'BROKEN', level: 'alert', hint: 'A cover, a bearing or a rod has given way. Reset to begin again.', active: (o) => o.damage >= 1 },
  { id: 'racing', label: 'RACING', level: 'alert', hint: 'The engine turns faster than it should ever go. Shut the throttle.', active: (o) => o.rpmAbs > 98 },
  { id: 'priming', label: 'PRIMING', level: 'alert', hint: 'Water comes over from the boilers with the steam.', active: (o) => o.priming > 0.25 },
  { id: 'hot', label: 'HOT BEARING', level: 'alert', hint: 'One of the bearings is too warm to keep a hand on.', active: (o) => Math.max(o.pinHP, o.pinMP, o.pinLP, o.mains, o.guides) > 78 },
  { id: 'order', label: 'ORDER WAITING', level: 'warn', hint: 'The engine does not do what the telegraph asks.', active: (o) => o.unanswered > 12 },
  { id: 'vacuum', label: 'LOW VACUUM', level: 'warn', hint: 'Less than 20 inches of mercury with the engine at work.', active: (o) => o.running > 0.5 && o.vacuum < 67.7e3 },
  { id: 'steam', label: 'LOW STEAM', level: 'warn', hint: 'The boilers cannot keep up.', active: (o) => o.boilerP < 11 * BAR },
  { id: 'astern', label: 'ASTERN', level: 'info', hint: 'The shaft turns astern.', active: (o) => o.rpm < -2 },
  { id: 'worm', label: 'TURNING GEAR IN', level: 'info', hint: 'The worm of the turning engine is in the wheel. Take it out before giving steam.', active: (_, sim) => sim.inputs.turning > 0.5 },
  { id: 'drains', label: 'DRAINS OPEN', level: 'info', hint: 'The cylinder drains are open.', active: (o, sim) => sim.inputs.drains > 0.5 && o.steam > 0.05 },
  { id: 'pop', label: 'BLOWING OFF', level: 'info', hint: 'The safety valves of the boilers have lifted.', active: (o) => o.popped > 0 },
];

export const faults: FaultSpec[] = [
  { id: 'airLeak', label: 'Air leaking in', description: 'The packing round the low pressure piston rod has worn, and air is drawn in past it.', symptoms: 'The vacuum falls and the condenser stays warm, although plenty of cold sea water goes through. The low pressure cylinder loses most.', onGauges: true },
  { id: 'airPump', label: 'Air pump valves broken', description: 'The valves on the bucket of the air pump have cracked, and it no longer draws.', symptoms: 'Slowly less vacuum: air that nobody takes away gathers round the tubes and keeps the steam off them.', onGauges: true },
  { id: 'weed', label: 'Weed over the sea inlet', description: 'The grating of the sea inlet is choked, and little water comes through.', symptoms: 'The sea water leaves far too hot and the vacuum falls: the condenser cannot get rid of its heat.', onGauges: true },
  { id: 'condLeak', label: 'Leaking condenser tube', description: 'A tube has corroded through. The vacuum draws the sea into the feed water.', symptoms: 'Nothing at first. Then salt in the boilers, foam, and water carried over with the steam into the cylinders.', onGauges: true },
  { id: 'hpRings', label: 'Broken HP piston rings', description: 'The rings of the high pressure piston have broken and the steam blows past it.', symptoms: 'The high pressure cylinder does less, and as the steam still arrives in the receiver the other two do more. More steam goes for the same work.', onGauges: true },
  { id: 'mpValve', label: 'MP valve off its face', description: 'The medium pressure slide valve is scored, and steam slips under it straight to the next receiver.', symptoms: 'A lower pressure in the MP receiver and a higher one in the LP receiver; the medium pressure cylinder falls behind.', onGauges: true },
  { id: 'eccentric', label: 'MP eccentric slipped', description: 'The key of the medium pressure eccentrics has sheared and they have moved on the shaft: the valve comes late for everything.', symptoms: 'The MP diagram leans over with rounded corners, the engine runs uneven, and the MP cylinder loses a good part of its work.', onGauges: true },
  { id: 'dryPin', label: 'MP crank pin short of oil', description: 'The oil pipe on the medium pressure connecting rod is stopped up.', symptoms: 'The MP crank pin runs hot, however often the oilers go round. Slow down before the white metal melts.', onGauges: true },
  { id: 'burners', label: 'Water in the fuel oil', description: 'Sea water has got into the fuel tank, and the burners splutter.', symptoms: 'Boiler pressure falls although every burner is lit, and the engine with it.', onGauges: true },
];
