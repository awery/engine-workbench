import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { DESIGN } from './cycle';
import { INPUT_DEFAULTS } from './inputs';
import { CHILLED, REDLINE } from './sim';

/** The test stand's firing console for the rocket engine, as data. */

/** the deepest the engine can be throttled, as a fraction of rated chamber pressure */
export const THROTTLE_MIN = 0.4;
/** limits shown on the gauges, deg C */
export const GG_LIMIT = REDLINE.ggTemp - 273;
export const WALL_LIMIT = REDLINE.wall - 273;
export const CHILLED_C = CHILLED - 273;

export const controlGroups: ControlGroupSpec[] = [
  { id: 'stand', label: 'Stand', dock: 'main' },
  { id: 'prep', label: 'Preparation', dock: 'main' },
  { id: 'start', label: 'Start sequence', dock: 'main' },
  { id: 'engine', label: 'Throttle', dock: 'main' },
  { id: 'environment', label: 'Conditions', dock: 'environment' },
];

const d = INPUT_DEFAULTS;

export const controls: ControlSpec[] = [
  { id: 'redlines', label: 'Redline cutoffs', kind: 'toggle', group: 'stand', default: d.redlines, states: ['SAFED', 'ARMED'], hint: 'The automatic cutoffs that watch turbopump speed, gas generator temperature, throat wall temperature, vibration, pump suction and chamber pressure, and shut the engine down in the right order if one is passed. Safed, nothing stops the engine but you.' },
  { id: 'press', label: 'Tank pressurisation', kind: 'toggle', group: 'stand', default: d.press, states: ['VENT', 'PRESS'], hint: 'Helium from the bottle bank into the top of both run tanks: 3.5 bar over the oxygen, 3 bar over the kerosene. The pumps need it at their inlets, or the liquid boils as they suck on it.' },
  {
    id: 'service',
    label: 'Service stand',
    kind: 'action',
    group: 'stand',
    default: 0,
    format: (_v, sim) => `${sim.outputs.cartridges ?? 0} of 2 cartridges`,
    hint: 'With the engine stopped and every valve shut: refill the run tanks, recharge the helium bank and fit new igniter cartridges. Each cartridge lights one thing once.',
  },

  { id: 'chill', label: 'LOX chill-down', kind: 'toggle', group: 'prep', default: d.chill, states: ['CLOSED', 'OPEN'], hint: `A bleed that lets liquid oxygen run through the oxygen pump and overboard until its metal is colder than ${CHILLED_C.toFixed(0)} °C. Oxygen meeting a warm pump boils, and a pump full of gas does not pump.` },
  { id: 'purge', label: 'Nitrogen purge', kind: 'toggle', group: 'prep', default: d.purge, states: ['OFF', 'ON'], hint: 'Dry nitrogen blown through the injector and the gas generator manifolds and out of the chamber: it clears out propellant left from a cutoff or a failed start.' },
  { id: 'igniters', label: 'Igniter cartridges', kind: 'toggle', group: 'prep', default: d.igniters, states: ['SAFE', 'ARMED'], hint: 'Switches a slug of igniter fluid into each fuel line, just ahead of the kerosene. The fluid, a mix of two aluminium and boron alkyls, catches fire by itself the moment it meets oxygen, with a green flash.' },

  { id: 'spin', label: 'Spin start', kind: 'toggle', group: 'start', default: d.spin, states: ['OFF', 'ON'], hint: 'Helium at 30 bar blown through the turbine to spin the turbopump up before there is any hot gas to drive it.' },
  { id: 'mov', label: 'Main oxygen valve', kind: 'toggle', group: 'start', default: d.mov, states: ['SHUT', 'OPEN'], hint: 'Opens to a first step for a gentle oxygen lead, and all the way once the chamber has lit. Oxygen goes first, so that the igniter fluid finds it waiting.' },
  { id: 'mfv', label: 'Main fuel valve', kind: 'toggle', group: 'start', default: d.mfv, states: ['SHUT', 'OPEN'], hint: 'The kerosene runs through the cooling channels of the nozzle and the chamber before it reaches the injector, pushing the igniter fluid ahead of it.' },
  { id: 'gglox', label: 'Gas generator oxygen', kind: 'toggle', group: 'start', default: d.gglox, states: ['SHUT', 'OPEN'], hint: 'Oxygen to the gas generator, the small burner that drives the turbine. Opened before its fuel, and shut before it.' },
  { id: 'ggfuel', label: 'Gas generator fuel', kind: 'toggle', group: 'start', default: d.ggfuel, states: ['SHUT', 'OPEN'], hint: 'Kerosene to the gas generator. It runs about three times as much fuel as oxygen: burned that rich, the gas comes out at some 700 °C, which the turbine blades can stand.' },

  {
    id: 'throttle',
    label: 'Throttle',
    kind: 'lever',
    group: 'engine',
    default: d.throttle,
    min: THROTTLE_MIN,
    max: 1,
    step: 0.01,
    color: '#2b2d31',
    ends: ['100 %', '40 %'],
    format: (v) => `${Math.round(v * 100)} % pc`,
    hint: 'The chamber pressure the controller holds, from 40 % to 100 % of rated, by opening and closing the valve that feeds the gas generator. Below about 55 % the injector is too soft and the engine chugs.',
  },
  {
    id: 'mixture',
    label: 'Mixture ratio',
    kind: 'lever',
    group: 'engine',
    default: d.mixture,
    min: 2.0,
    max: 2.5,
    step: 0.01,
    color: '#2f6fb5',
    ends: ['2.5', '2.0'],
    format: (v) => `O/F ${v.toFixed(2)}`,
    hint: 'Kilograms of oxygen to each kilogram of kerosene in the chamber, held by a trim valve in the oxygen line. Richer in fuel burns cooler and sootier; 2.4 gives the most thrust for the propellant.',
  },
  { id: 'cutoff', label: 'Cutoff', kind: 'action', group: 'engine', default: 0, hint: 'Has the controller shut the engine down in order: gas generator oxygen, gas generator fuel, main oxygen, main fuel, then the purge.' },

  { id: 'altitude', label: 'Altitude', kind: 'slider', group: 'environment', default: d.altitude, min: 0, max: 100000, step: 500, quantity: 'altitude', hint: 'Pressure outside the nozzle, as if the stand were carried up through the atmosphere. At 100 km it is a vacuum. The less the outside pressure, the more the nozzle gives, and the wider the plume spreads.' },
  { id: 'loxTemp', label: 'LOX temperature', kind: 'slider', group: 'environment', default: d.loxTemp, min: -205, max: -172, step: 1, quantity: 'temperature', hint: 'Liquid oxygen boils at −183 °C at one atmosphere. Colder, it is denser and further from boiling at the pump inlet; warmer, the pump starts to cavitate.' },
  { id: 'nozzle', label: 'Nozzle', kind: 'toggle', group: 'environment', default: d.nozzle, states: ['SEA LEVEL', 'VACUUM'], hint: `The sea-level bell expands the gas sixteen times in area. The vacuum extension, a radiation-cooled skirt bolted on below it, takes it to ${DESIGN.epsExtension}: some 5 % more thrust in space, but at sea level the flow tears away from its wall. Only changed with the engine stopped.` },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Engine' },
  { id: 'output', label: '', columns: 3 },
  { id: 'turbopump', label: 'Turbopump' },
  { id: 'pumps', label: '', columns: 3 },
  { id: 'chamber', label: 'Chamber and nozzle', columns: 3 },
  { id: 'feed', label: 'Run tanks', columns: 3 },
];

export const gauges: GaugeSpec[] = [
  {
    id: 'pc', label: 'Chamber pressure', kind: 'dial', source: 'pc', quantity: 'pressure', min: 0, max: 120e5, size: 'large', group: 'power', decimals: 1,
    ranges: [{ from: THROTTLE_MIN * DESIGN.pc - 1e5, to: DESIGN.pc + 2e5, status: 'good' }, { from: DESIGN.pc + 2e5, to: 110e5, status: 'warning' }, { from: 110e5, to: 120e5, status: 'critical' }],
    note: `Rated ${(DESIGN.pc / 1e5).toFixed(0)} bar. The thrust follows it almost in proportion.`,
  },
  {
    id: 'n', label: 'Turbopump speed', kind: 'dial', source: 'n', quantity: 'percent', min: 0, max: 1.2, size: 'large', group: 'power', decimals: 1,
    ranges: [{ from: 0.55, to: 1.04, status: 'good' }, { from: 1.04, to: REDLINE.overspeed, status: 'warning' }], redline: REDLINE.overspeed,
    note: '100 % is 30,000 rev/min. The turbine, the oxygen pump and the fuel pump are on one shaft.',
  },
  { id: 'thrust', label: 'Thrust', kind: 'readout', source: 'thrust', quantity: 'force', min: 0, max: 1.1e6, group: 'output', note: 'measured by the load cells between the engine and the stand' },
  { id: 'isp', label: 'Specific impulse, s', kind: 'readout', source: 'isp', quantity: 'none', min: 0, max: 340, group: 'output', decimals: 0, note: 'thrust over the weight of propellant burned each second: the seconds one kilogram of propellant could hold up its own weight' },
  { id: 'mr', label: 'Mixture ratio O/F', kind: 'readout', source: 'mr', quantity: 'ratio', min: 0, max: 4, group: 'output', decimals: 2, note: 'oxygen over kerosene, by mass, in the main chamber' },

  {
    id: 'ggTemp', label: 'Gas generator temperature', kind: 'dial', source: 'ggTemp', quantity: 'temperature', min: 0, max: 1100, size: 'small', group: 'turbopump',
    ranges: [{ from: 600, to: GG_LIMIT - 60, status: 'good' }, { from: GG_LIMIT - 60, to: GG_LIMIT, status: 'warning' }, { from: GG_LIMIT, to: 1100, status: 'critical' }], redline: GG_LIMIT,
    note: 'Gas entering the turbine. It is set by the gas generator’s mixture: more oxygen, hotter gas.',
  },
  {
    id: 'vibration', label: 'Vibration, g', kind: 'dial', source: 'vibration', quantity: 'none', min: 0, max: 30, size: 'small', group: 'turbopump', decimals: 1,
    ranges: [{ from: 0, to: 10, status: 'good' }, { from: 10, to: REDLINE.vibration, status: 'warning' }, { from: REDLINE.vibration, to: 30, status: 'critical' }], redline: REDLINE.vibration,
    note: 'Accelerometers on the turbopump and the injector dome.',
  },
  { id: 'pOutO', label: 'Oxygen pump discharge', kind: 'readout', source: 'pOutO', quantity: 'pressure', min: 0, max: 150e5, group: 'pumps', decimals: 1 },
  { id: 'pOutF', label: 'Fuel pump discharge', kind: 'readout', source: 'pOutF', quantity: 'pressure', min: 0, max: 160e5, group: 'pumps', decimals: 1 },
  { id: 'turbinePower', label: 'Turbine power', kind: 'readout', source: 'turbinePower', quantity: 'power', min: 0, max: 7e6, group: 'pumps', note: 'all of it goes into the two pumps' },
  { id: 'pGG', label: 'Gas generator pressure', kind: 'readout', source: 'pGG', quantity: 'pressure', min: 0, max: 70e5, group: 'pumps', decimals: 1 },
  { id: 'ggFlow', label: 'Gas generator flow', kind: 'readout', source: 'ggFlow', quantity: 'massFlow', min: 0, max: 12, group: 'pumps', decimals: 2, note: 'burned only to drive the turbine, then thrown away: the price of the gas-generator cycle, some 3 % of the propellant' },
  { id: 'npsp', label: 'Oxygen pump suction', kind: 'readout', source: 'npsp', quantity: 'percent', min: 0, max: 3, group: 'pumps', decimals: 0, note: 'pressure at the pump inlet above the boiling pressure of the oxygen, as a share of what the pump needs at this speed; below 100 % it cavitates' },

  {
    id: 'wallTemp', label: 'Throat wall', kind: 'dial', source: 'wallTemp', quantity: 'temperature', min: 0, max: 1100, size: 'small', group: 'chamber',
    ranges: [{ from: 0, to: WALL_LIMIT - 120, status: 'good' }, { from: WALL_LIMIT - 120, to: WALL_LIMIT, status: 'warning' }, { from: WALL_LIMIT, to: 1100, status: 'critical' }], redline: WALL_LIMIT,
    note: 'The hot face of the copper liner at the throat, the hottest metal in the engine: 3,400 °C gas on one side, kerosene in the cooling channels on the other.',
  },
  { id: 'coolantTemp', label: 'Coolant out', kind: 'readout', source: 'coolantTemp', quantity: 'temperature', min: 0, max: 400, group: 'chamber', note: 'kerosene leaving the cooling channels for the injector' },
  { id: 'pe', label: 'Exit pressure', kind: 'readout', source: 'pe', quantity: 'pressure', min: 0, max: 2e5, group: 'chamber', decimals: 2, note: 'of the gas at the nozzle exit; when it is below the outside pressure the nozzle is over-expanded' },
  { id: 'pa', label: 'Outside pressure', kind: 'readout', source: 'pa', quantity: 'pressure', min: 0, max: 1.1e5, group: 'chamber', decimals: 3 },
  { id: 'cf', label: 'Thrust coefficient', kind: 'readout', source: 'cf', quantity: 'ratio', min: 0, max: 2, group: 'chamber', decimals: 3, note: 'thrust over chamber pressure times throat area: what the nozzle adds to the push of the chamber' },
  { id: 'extTemp', label: 'Nozzle skirt', kind: 'readout', source: 'extTemp', quantity: 'temperature', min: 0, max: 1400, group: 'chamber', note: 'the vacuum extension glows to shed its heat' },

  { id: 'tankPO', label: 'LOX tank', kind: 'readout', source: 'tankPO', quantity: 'pressure', min: 0, max: 5e5, group: 'feed', decimals: 2, note: 'absolute pressure in the ullage' },
  { id: 'tankPF', label: 'Fuel tank', kind: 'readout', source: 'tankPF', quantity: 'pressure', min: 0, max: 5e5, group: 'feed', decimals: 2 },
  { id: 'helium', label: 'Helium bank', kind: 'readout', source: 'helium', quantity: 'pressure', min: 0, max: 320e5, group: 'feed', decimals: 0 },
  { id: 'loxQty', label: 'LOX', kind: 'readout', source: 'loxQty', quantity: 'volume', min: 0, max: 23000, group: 'feed', decimals: 0 },
  { id: 'fuelQty', label: 'Kerosene', kind: 'readout', source: 'fuelQty', quantity: 'volume', min: 0, max: 14000, group: 'feed', decimals: 0 },
  { id: 'pumpTemp', label: 'LOX pump metal', kind: 'readout', source: 'pumpTemp', quantity: 'temperature', min: -200, max: 40, group: 'feed', note: `chilled below ${CHILLED_C.toFixed(0)} °C before a start` },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'press', label: 'TANKS PRESS', level: 'info', hint: 'Both run tanks are at their working pressure.', active: (o) => o.tankPO > 3.1e5 && o.tankPF > 2.6e5 },
  { id: 'chilled', label: 'LOX PUMP COLD', level: 'good', hint: `The oxygen pump is colder than ${CHILLED_C.toFixed(0)} °C: liquid oxygen will stay liquid in it.`, active: (o) => o.chilled > 0.5 },
  { id: 'armed', label: 'IGNITERS ARMED', level: 'info', hint: 'Igniter fluid is switched into the fuel lines: the next fuel to reach an injector pushes it in.', active: (o) => o.armed > 0.5 && o.cartridges > 0 },
  { id: 'spin', label: 'SPIN START', level: 'info', hint: 'Helium is spinning the turbine.', active: (o) => o.spin > 0.5 },
  { id: 'purge', label: 'PURGE', level: 'info', hint: 'Nitrogen is blowing through the manifolds and the chamber.', active: (o) => o.purge > 0.5 },
  { id: 'ignition', label: 'IGNITION', level: 'good', hint: 'The green flash of the igniter fluid meeting oxygen.', active: (o) => o.green > 0.25 },
  { id: 'gg', label: 'GG LIT', level: 'good', hint: 'The gas generator is burning and driving the turbine.', active: (o) => o.ggLit > 0.5 },
  { id: 'mainstage', label: 'MAINSTAGE', level: 'good', hint: 'The engine has come up to its chamber pressure, and the controller holds it and the mixture ratio.', active: (o) => o.mainstage > 0.5 },
  { id: 'cutoff', label: 'REDLINE CUTOFF', level: 'alert', hint: 'A redline was passed and the controller shut the engine down. The message log says which.', active: (o) => o.cutoff > 0.5 },
  { id: 'safed', label: 'REDLINES SAFED', level: 'warn', hint: 'The automatic cutoffs are switched off.', active: (_o, sim) => sim.inputs.redlines < 0.5 },
  { id: 'pooled', label: 'PROPELLANT IN CHAMBER', level: 'warn', hint: 'Unburned propellant is lying in the chamber. Lit now, it would go off all at once: purge it out.', active: (o) => o.pooled > 0.5 && o.lit < 0.5 },
  { id: 'cav', label: 'CAVITATION', level: 'alert', hint: 'The oxygen pump is drawing vapour: the pressure at its inlet is too close to the boiling pressure.', active: (o) => o.cavitation > 0.3 && o.n > 0.1 },
  { id: 'chug', label: 'CHUG', level: 'warn', hint: 'Low-frequency combustion instability at deep throttle.', active: (o) => o.chug > 0.3 },
  { id: 'sep', label: 'FLOW SEPARATED', level: 'warn', hint: 'The exhaust has let go of the nozzle wall before the exit: the nozzle is too big for the outside pressure.', active: (o) => o.separated > 0.5 },
  { id: 'wall', label: 'WALL HOT', level: 'alert', hint: 'The throat wall is over its limit: the cooling is not keeping up.', active: (o) => o.wallTemp > WALL_LIMIT && o.lit > 0.5 },
  { id: 'instab', label: 'INSTABILITY', level: 'alert', hint: 'High-frequency combustion instability: a pressure wave is running round the chamber.', active: (o) => o.instability > 0.1 },
  { id: 'overspeed', label: 'OVERSPEED', level: 'alert', hint: `Turbopump above ${(REDLINE.overspeed * 100).toFixed(0)} %.`, active: (o) => o.n > REDLINE.overspeed },
  { id: 'helium', label: 'HELIUM LOW', level: 'warn', hint: 'The helium bank is nearly empty: not enough left for another spin start and a full firing. Service the stand.', active: (o) => o.helium < 80e5 },
  { id: 'spent', label: 'CARTRIDGE SPENT', level: 'warn', hint: 'An igniter cartridge has been used: the stand must be serviced before another start.', active: (o) => o.cartridges < 2 && o.lit < 0.5 && o.ggLit < 0.5 },
  { id: 'burn', label: 'BURN-THROUGH', level: 'alert', hint: 'The chamber wall has melted open.', active: (o) => o.burnThrough > 0.5 },
  { id: 'wreck', label: 'ENGINE DESTROYED', level: 'alert', hint: 'Reset the bench to put a new engine on the stand.', active: (o) => o.wrecked > 0.5 },
];

export const faults: FaultSpec[] = [
  {
    id: 'igniterFluid',
    label: 'Igniter fluid missing',
    description: 'Both igniter cartridges are empty: a seal has let the fluid out.',
    symptoms: 'No green flash. Fuel reaches the chamber and nothing lights; kerosene and oxygen pour through and collect, and a second later the redline cutoff stops the start and purges the chamber. The gas generator would not light either. New cartridges from the same batch leak the same way.',
  },
  {
    id: 'pressurisation',
    label: 'LOX pressurisation failed',
    description: 'The regulator that keeps helium flowing into the oxygen tank during a firing is stuck shut. The pressing before the start comes from another supply and still works.',
    symptoms: 'The tank reaches its pressure as usual, but once the engine is running nothing replaces the oxygen drawn off: the tank pressure sinks, the suction margin of the oxygen pump runs out, and after some ten seconds of full thrust the pump cavitates. Its grip on the liquid goes, the turbopump races, and a redline cuts the engine off. Throttled back, it lasts a little longer.',
    onGauges: true,
  },
  {
    id: 'coolingClog',
    label: 'Cooling channels clogged',
    description: 'Coke from a previous firing has built up in the cooling channels round the throat.',
    symptoms: 'Less fuel goes through the channels and what does takes up heat badly: the throat wall runs hundreds of degrees hotter, and the wall redline stops the engine as it comes up to power. Throttling down does not help much: even at 60 % the wall is over its limit. With the redlines safed, at full thrust the copper melts through within seconds.',
    onGauges: true,
  },
  {
    id: 'bearing',
    label: 'Turbopump bearing failing',
    description: 'The bearing above the turbine is getting too little of the kerosene that cools it.',
    symptoms: 'Vibration climbs steadily with the turbopump running, faster at full speed: the vibration redline cuts off after about twenty seconds of full thrust. Safed, the bearing seizes and the turbopump tears itself apart.',
    onGauges: true,
  },
  {
    id: 'ggValve',
    label: 'Throttle valve stuck',
    description: 'The control valve that sets the gas generator flow does not move.',
    symptoms: 'The engine starts and runs at the power where the valve stuck, but the chamber pressure no longer follows the throttle: the turbopump speed, and with it the thrust, stays put.',
    onGauges: true,
  },
  {
    id: 'injector',
    label: 'Injector elements blocked',
    description: 'Some of the fuel holes in the injector face are plugged with debris.',
    symptoms: 'The rest of the fuel holes carry more each: the fuel injector pressure is higher, the trim valve works harder to hold the mixture, the combustion is a little less complete, so the specific impulse is lower, and the uneven spray runs the throat wall some 90 °C hotter.',
  },
  {
    id: 'instability',
    label: 'Combustion instability',
    description: 'A baffle on the injector face has broken off, leaving the chamber free to ring.',
    symptoms: 'Above about 80 % chamber pressure, sooner or later, a pressure wave starts running round the chamber thousands of times a second: vibration leaps off the scale within milliseconds and the vibration redline shuts the engine down. With the redlines safed the injector face burns through in under a second. Below 80 % the engine runs.',
    onGauges: true,
  },
];
