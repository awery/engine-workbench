import { clamp01 } from '../../core/mathx';
import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { formatValue } from '../../core/units';
import { INPUT_DEFAULTS } from './inputs';

/** The operator's panel of the turboprop, as data, and the limits it is flown to. */

/** gas generator speeds as fractions of 100 % */
export const NG_LOW_IDLE = 0.52;
export const NG_HIGH_IDLE = 0.65;
/** what the power lever asks for at its forward stop */
export const NG_MAX = 1.015;
/** the gas generator's red line */
export const NG_LIMIT = 1.02;
/** what the power lever asks for at full reverse */
export const NG_REVERSE = 0.86;
/** gas generator speed for admitting fuel during a start, and for switching the starter off */
export const NG_LIGHT_UP = 0.13;
export const NG_STARTER_OFF = 0.5;

/** interturbine temperature limits, deg C */
export const ITT_LIMIT = 805;
export const ITT_START_LIMIT = 1000;
/** most torque the reduction gearbox may carry, N m at the propeller shaft (750 kW at 2000 rpm) */
export const TORQUE_LIMIT = 3600;

/** propeller speeds, rev/min */
export const NP_MAX = 2000;
export const NP_MIN = 1600;
/** the overspeed governor's setting, as a fraction of NP_MAX */
export const NP_OVERSPEED = 1.06;

/** blade angles at 75 % of the radius, deg */
export const PITCH = {
  /** edge-on to the airflow */
  feather: 86,
  /** the low-pitch stop in flight: the finest the governor may go with the power lever at or above idle */
  flightIdle: 12,
  /** about zero thrust */
  groundFine: -4,
  /** full reverse */
  reverse: -14,
};

/** the propeller lever below this is in the feather detent */
export const FEATHER_DETENT = 0.08;
/** the share of the power lever's travel below idle that is the beta range; the rest is reverse */
export const BETA_SPAN = 0.35;

export interface LeverSchedule {
  /** gas generator speed the fuel control is asked for */
  ng: number;
  /** blade angle the beta valve holds, or null in the forward range where the governor has the blades */
  beta: number | null;
  /** 0 in the forward and beta ranges, 0..1 through reverse */
  reverse: number;
}

/** Idle speed set by the condition lever. */
export const idleNg = (condition: number): number => (condition > 1.5 ? NG_HIGH_IDLE : NG_LOW_IDLE);

/**
 * What the power lever asks of the engine. Forward of idle it sets a gas
 * generator speed and leaves the blades to the governor. Behind idle, in the
 * beta range, it sets the blade angle itself; further back, in reverse, it
 * also raises the gas generator speed to give power to push against.
 */
export function leverSchedule(power: number, condition: number): LeverSchedule {
  const idle = idleNg(condition);
  if (power >= 0) return { ng: idle + (NG_MAX - idle) * clamp01(power), beta: null, reverse: 0 };
  const back = Math.min(1, -power);
  if (back <= BETA_SPAN) return { ng: idle, beta: PITCH.flightIdle + (PITCH.groundFine - PITCH.flightIdle) * (back / BETA_SPAN), reverse: 0 };
  const rev = (back - BETA_SPAN) / (1 - BETA_SPAN);
  return { ng: idle + (NG_REVERSE - idle) * rev, beta: PITCH.groundFine + (PITCH.reverse - PITCH.groundFine) * rev, reverse: rev };
}

/** Propeller speed the governor is set to by the lever, rev/min; 0 in the feather detent. */
export const governorRpm = (lever: number): number => (lever < FEATHER_DETENT ? 0 : NP_MIN + (NP_MAX - NP_MIN) * clamp01((lever - FEATHER_DETENT) / (1 - FEATHER_DETENT)));

export const controlGroups: ControlGroupSpec[] = [
  { id: 'electrical', label: 'Electrical', dock: 'main' },
  { id: 'starting', label: 'Start and ice', dock: 'main' },
  { id: 'engine', label: 'Engine', dock: 'main' },
  { id: 'environment', label: 'Conditions', dock: 'environment' },
];

const d = INPUT_DEFAULTS;

export const controls: ControlSpec[] = [
  { id: 'master', label: 'Master', kind: 'toggle', group: 'electrical', default: d.master, states: ['OFF', 'ON'], hint: 'Connects the battery: it feeds the starter-generator, the igniters and the boost pump.' },
  { id: 'generator', label: 'Generator', kind: 'toggle', group: 'electrical', default: d.generator, states: ['OFF', 'ON'], hint: 'Once the engine runs and the starter is off, the same machine becomes the generator that recharges the battery.' },
  { id: 'boostPump', label: 'Boost pump', kind: 'toggle', group: 'electrical', default: d.boostPump, states: ['OFF', 'ON'], hint: 'Electric pump in the tank. It feeds the engine-driven pump, which on its own cannot draw fuel up at high flows or in thin air.' },
  {
    id: 'starter',
    label: 'Starter',
    kind: 'selector',
    group: 'starting',
    default: d.starter,
    options: [
      { value: 0, label: 'OFF' },
      { value: 1, label: 'MOTOR' },
      { value: 2, label: 'START' },
    ],
    hint: 'START turns the gas generator and fires the igniters; switch it OFF yourself at 50 %. MOTOR turns it without ignition, to blow out fuel or to cool a hot engine. The propeller is not on this shaft: the starter never has to turn it.',
  },
  { id: 'ignition', label: 'Ignition', kind: 'toggle', group: 'starting', default: d.ignition, states: ['AUTO', 'ON'], hint: 'AUTO: the igniters spark only while starting. ON: all the time, as a guard against a flame-out in ice, heavy rain or turbulence, and to relight in flight.' },
  { id: 'separator', label: 'Inertial separator', kind: 'toggle', group: 'starting', default: d.separator, states: ['NORMAL', 'BYPASS'], hint: 'BYPASS lowers a vane in the intake: the air must turn sharply to reach the engine, and ice, water and grit, too heavy to turn, are thrown out of the back. It costs a little power and raises the temperature.' },
  {
    id: 'power',
    label: 'Power lever',
    kind: 'lever',
    group: 'engine',
    default: d.power,
    min: -1,
    max: 1,
    step: 0.005,
    color: '#2b2d31',
    ends: ['MAX', 'REV'],
    format: (v, sim) => {
      if (v > 0.004) return `${Math.round(leverSchedule(v, sim.inputs.condition).ng * 100)} % Ng`;
      if (v >= -0.004) return 'IDLE';
      const s = leverSchedule(v, sim.inputs.condition);
      if (s.reverse <= 0) return `BETA ${s.beta!.toFixed(0)}°`;
      return `REV ${Math.round(s.reverse * 100)} %`;
    },
    hint: 'Forward of idle it asks the fuel control for a gas generator speed; the propeller governor turns that into torque at a steady propeller speed. Behind idle, on the ground, it takes the blades from the governor: first the beta range, where it sets the blade angle down to zero thrust, then reverse.',
  },
  {
    id: 'propLever',
    label: 'Propeller',
    kind: 'lever',
    group: 'engine',
    default: d.propLever,
    min: 0,
    max: 1,
    step: 0.005,
    color: '#2c56a6',
    ends: ['MAX', 'FTHR'],
    format: (v, _sim, u) => (v < FEATHER_DETENT ? 'FEATHER' : formatValue(governorRpm(v), 'rpm', u)),
    hint: 'Sets the propeller speed the governor holds, from 1600 to 2000 rpm, by changing the blade angle. Pulled into the feather detent it lets the oil out of the hub, and springs and counterweights turn the blades edge-on to the air.',
  },
  {
    id: 'condition',
    label: 'Condition',
    kind: 'lever',
    group: 'engine',
    default: d.condition,
    min: 0,
    max: 2,
    step: 1,
    color: '#a82a22',
    ends: ['HIGH', 'CUT'],
    format: (v) => (v < 0.5 ? 'CUT-OFF' : v < 1.5 ? 'LOW IDLE' : 'HIGH IDLE'),
    hint: 'CUT-OFF shuts the fuel off at the fuel control: that is how the engine is started and stopped. LOW IDLE and HIGH IDLE set the slowest the gas generator may run, 52 % or 65 %.',
  },

  { id: 'airspeed', label: 'Airspeed', kind: 'slider', group: 'environment', default: d.airspeed, min: 0, max: 140, step: 2, quantity: 'speed', hint: 'True airspeed, as in flight. The propeller has to move air that already arrives fast, so it needs a coarser blade angle; a windmilling propeller is driven by it.' },
  { id: 'altitude', label: 'Altitude', kind: 'slider', group: 'environment', default: d.altitude, min: 0, max: 9000, step: 100, quantity: 'altitude', hint: 'Pressure altitude. Less dense air: less power for the same temperature, and the engine runs out of temperature before it runs out of torque.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -30, max: 45, step: 1, quantity: 'temperature', hint: 'Sea-level air temperature. On a cold day the gearbox torque limit is reached first; on a hot day the turbine temperature limit.' },
  { id: 'warmup', label: 'Thermal speed', kind: 'slider', group: 'environment', default: d.warmup, min: 1, max: 30, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'Speeds up the heating and cooling of the heavy metal parts and the oil. 1× is true to life.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'power', label: 'Engine' },
  { id: 'speeds', label: '' },
  { id: 'output', label: '', columns: 3 },
  { id: 'prop', label: 'Propeller', columns: 3 },
  { id: 'gas', label: 'Gas generator' },
  { id: 'oil', label: 'Oil', columns: 3 },
  { id: 'fuel', label: 'Fuel' },
  { id: 'electrical', label: 'Electrical' },
];

export const gauges: GaugeSpec[] = [
  {
    id: 'torque', label: 'Torque', kind: 'dial', source: 'torque', quantity: 'torque', min: 0, max: 4500, size: 'large', group: 'power',
    ranges: [{ from: 0, to: TORQUE_LIMIT, status: 'good' }, { from: TORQUE_LIMIT, to: 4500, status: 'critical' }], redline: TORQUE_LIMIT,
    note: 'Measured in the reduction gearbox: the twist on the propeller shaft. The red line is what the gears may carry, not what the engine can give.',
  },
  {
    id: 'itt', label: 'Interturbine temperature', kind: 'dial', source: 'itt', quantity: 'temperature', min: 0, max: 1100, size: 'large', group: 'power',
    ranges: [{ from: 400, to: ITT_LIMIT, status: 'good' }, { from: ITT_LIMIT, to: ITT_START_LIMIT, status: 'warning' }, { from: ITT_START_LIMIT, to: 1100, status: 'critical' }], redline: ITT_LIMIT,
    note: 'Measured between the two turbines, where probes can survive. 805 °C is the running limit; up to 1000 °C is allowed for a few seconds during a start.',
  },
  { id: 'ng', label: 'Gas generator, Ng', kind: 'dial', source: 'n', quantity: 'percent', min: 0, max: 1.1, size: 'small', group: 'speeds', decimals: 1, ranges: [{ from: NG_LOW_IDLE - 0.01, to: NG_MAX, status: 'good' }, { from: NG_LIMIT, to: 1.1, status: 'critical' }], redline: NG_LIMIT, note: '100 % is 37,500 rev/min' },
  { id: 'np', label: 'Propeller, Np', kind: 'dial', source: 'propRpm', quantity: 'rpm', min: 0, max: 2400, size: 'small', group: 'speeds', ranges: [{ from: NP_MIN, to: NP_MAX + 20, status: 'good' }, { from: NP_MAX + 40, to: 2400, status: 'critical' }], redline: NP_MAX },
  { id: 'shp', label: 'Shaft power', kind: 'readout', source: 'shp', quantity: 'power', min: 0, max: 900e3, group: 'output' },
  { id: 'thrust', label: 'Thrust', kind: 'readout', source: 'thrust', quantity: 'force', min: -8000, max: 20000, group: 'output', note: 'propeller and exhaust together; negative in reverse, or when a windmilling propeller drags' },
  { id: 'fuelFlow', label: 'Fuel flow', kind: 'readout', source: 'fuelFlow', quantity: 'fuelMassFlow', min: 0, max: 0.09, group: 'output' },

  { id: 'pitch', label: 'Blade angle', kind: 'readout', source: 'pitch', quantity: 'angle', min: -15, max: 90, group: 'prop', decimals: 1, note: 'at three quarters of the radius: 86° feathered, 12° the flight idle stop, about −4° zero thrust, −14° full reverse' },
  { id: 'npRef', label: 'Governor set to', kind: 'readout', source: 'npRef', quantity: 'rpm', min: 0, max: 2000, group: 'prop' },
  { id: 'propThrust', label: 'Propeller thrust', kind: 'readout', source: 'propThrust', quantity: 'force', min: -8000, max: 20000, group: 'prop' },

  { id: 'pr', label: 'Compressor pressure ratio', kind: 'readout', source: 'pr', quantity: 'ratio', min: 1, max: 9, group: 'gas' },
  { id: 'airFlow', label: 'Air flow', kind: 'readout', source: 'airFlow', quantity: 'massFlow', min: 0, max: 4, group: 'gas', decimals: 2 },
  { id: 'tet', label: 'Turbine entry temperature', kind: 'readout', source: 'tet', quantity: 'temperature', min: 0, max: 1200, group: 'gas', note: 'in front of the compressor turbine: the hottest point of the cycle, which no probe survives' },
  { id: 'pt', label: 'Power turbine', kind: 'readout', source: 'ptPct', quantity: 'percent', min: 0, max: 1.1, group: 'gas', note: 'speed of the free power turbine; 100 % is 30,000 rev/min and 2000 rpm at the propeller' },

  {
    id: 'oilPressure', label: 'Oil pressure', kind: 'dial', source: 'oilPressure', quantity: 'pressure', min: 0, max: 9e5, size: 'small', group: 'oil', decimals: 1,
    ranges: [{ from: 0, to: 2.8e5, status: 'critical' }, { from: 2.8e5, to: 5.5e5, status: 'warning' }, { from: 5.5e5, to: 7.6e5, status: 'good' }, { from: 7.6e5, to: 9e5, status: 'critical' }],
  },
  { id: 'oilTemp', label: 'Oil temperature', kind: 'dial', source: 'oilTemp', quantity: 'temperature', min: 0, max: 140, size: 'small', group: 'oil', ranges: [{ from: 10, to: 99, status: 'good' }, { from: 99, to: 140, status: 'critical' }], redline: 99 },
  { id: 'oilQty', label: 'Oil quantity', kind: 'readout', source: 'oilQty', quantity: 'volume', min: 0, max: 9, group: 'oil' },

  { id: 'fuelPressure', label: 'Boost pump pressure', kind: 'readout', source: 'fuelPressure', quantity: 'pressure', min: 0, max: 2e5, group: 'fuel' },
  { id: 'fuelQty', label: 'Fuel on board', kind: 'readout', source: 'fuelQty', quantity: 'volume', min: 0, max: 400, group: 'fuel', decimals: 0 },

  { id: 'volts', label: 'Bus voltage', kind: 'readout', source: 'volts', quantity: 'voltage', min: 0, max: 30, group: 'electrical' },
  { id: 'amps', label: 'Battery current', kind: 'readout', source: 'amps', quantity: 'current', min: -600, max: 120, group: 'electrical', note: 'negative while discharging; the starter takes several hundred amperes' },
  { id: 'battery', label: 'Battery charge', kind: 'readout', source: 'battery', quantity: 'percent', min: 0, max: 1, group: 'electrical' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'starter', label: 'STARTER', level: 'info', hint: 'The starter is turning the gas generator.', active: (o) => o.starter > 0.5 },
  { id: 'ignition', label: 'IGNITION', level: 'info', hint: 'The igniter plugs are sparking.', active: (o) => o.igniting > 0.5 },
  { id: 'beta', label: 'BETA', level: 'info', hint: 'The blades are below the flight idle stop: the power lever is setting the blade angle, not the governor. On the ground only.', active: (o) => o.betaMode > 0.5 },
  { id: 'separator', label: 'BYPASS', level: 'info', hint: 'The inertial separator is in BYPASS: ice and debris are being thrown out of the intake, at the cost of a little power.', active: (o, sim) => sim.inputs.separator > 0.5 },
  { id: 'feathered', label: 'FEATHERED', level: 'info', hint: 'The blades are edge-on to the airflow.', active: (o) => o.pitch > 80 },
  { id: 'itt', label: 'ITT', level: 'alert', hint: 'The interturbine temperature is over its limit: the compressor turbine blades are being overheated.', active: (o) => o.itt > (o.running > 0.5 ? ITT_LIMIT + 5 : ITT_START_LIMIT) },
  { id: 'torque', label: 'TORQUE', level: 'alert', hint: 'Torque above the gearbox limit. Every second of it uses up the life of the gears.', active: (o) => o.torque > TORQUE_LIMIT * 1.02 },
  { id: 'ngHigh', label: 'NG HIGH', level: 'alert', hint: 'The gas generator is above its red line.', active: (o) => o.n > NG_LIMIT },
  { id: 'propOverspeed', label: 'PROP O/SPEED', level: 'alert', hint: 'The propeller is above its limit. The overspeed governor holds it at 106 %.', active: (o) => o.propRpm > NP_MAX * 1.03 },
  { id: 'oil', label: 'OIL PRESS', level: 'alert', hint: 'Oil pressure is below the minimum. Shut down before the bearings and the gearbox fail.', active: (o) => o.n > 0.4 && o.oilPressure < 2.8e5 },
  { id: 'oilTemp', label: 'OIL TEMP', level: 'alert', hint: 'Oil above 99 °C.', active: (o) => o.oilTemp > 99 },
  { id: 'chip', label: 'CHIP', level: 'warn', hint: 'The magnetic chip detector in the reduction gearbox has caught metal: a gear or a bearing is wearing away. Reduce power and land, or shut down.', active: (o) => o.chip > 0.5 },
  { id: 'flameout', label: 'FLAME OUT', level: 'alert', hint: 'Fuel is being supplied but nothing is burning.', active: (o, sim) => o.lit < 0.5 && sim.inputs.condition > 0.5 && o.n > 0.03 && o.fuelFlow > 0.002 },
  { id: 'ice', label: 'ICE', level: 'warn', hint: 'Ice is building up on the inlet screen. Select the inertial separator to BYPASS.', active: (o) => o.ice > 0.05 },
  { id: 'fuelPress', label: 'FUEL PRESS', level: 'warn', hint: 'No pressure from the boost pump. The engine-driven pump can manage on the ground, but not at high flows in thin air.', active: (o, sim) => o.fuelPressure < 0.5e5 && sim.inputs.condition > 0.5 },
  { id: 'pooled', label: 'FUEL IN ENGINE', level: 'warn', hint: 'Unburned fuel is lying in the combustion chamber. Motor the engine with the condition lever at cut-off to blow it out before another start.', active: (o) => o.pooled > 0.01 && o.lit < 0.5 },
  { id: 'gen', label: 'GENERATOR', level: 'warn', hint: 'The battery is not being charged. Switch the generator on.', active: (o) => o.running > 0.5 && o.volts > 1 && o.volts < 26.5 },
  { id: 'fuel', label: 'LOW FUEL', level: 'warn', hint: 'Less than forty litres left.', active: (o) => o.fuelQty < 40 },
  { id: 'hot', label: 'HOT SECTION', level: 'alert', hint: 'The compressor turbine has been overheated and damaged. Reset the bench to repair.', active: (o) => o.turbineDamage > 0.03 },
  { id: 'seized', label: 'SEIZED', level: 'alert', hint: 'A bearing has failed and the gas generator is locked. Reset the bench.', active: (o) => o.seized > 0.5 },
];

export const faults: FaultSpec[] = [
  { id: 'igniters', label: 'Igniters dead', description: 'Neither igniter plug gives a spark.', symptoms: 'The gas generator turns and fuel flows, but there is no light-up: the ITT stays cold and fuel collects in the engine. Cut off the fuel and motor it dry before trying again.' },
  { id: 'weakBattery', label: 'Weak battery', description: 'The battery has lost most of its capacity and sags under load.', symptoms: 'The starter turns the gas generator slowly. Fuel admitted at the usual time meets too little air: the ITT shoots past 1000 °C, a hot start. Abandon it at once, and start on a ground power unit.', onGauges: true },
  { id: 'pyLeak', label: 'Fuel control air leak', description: 'The pipe that carries compressor delivery pressure to the fuel control has cracked.', symptoms: 'The fuel control loses its sense of how much air there is and falls back to its minimum flow: the gas generator rolls back below idle, the torque drops away, and the power lever no longer does anything.', onGauges: true },
  { id: 'govFine', label: 'Propeller governor failed', description: 'The governor has failed in the fine-pitch direction.', symptoms: 'The blades run to the flight idle stop whatever the propeller lever says. With power on, or with speed in flight, the propeller overspeeds until the overspeed governor catches it at 106 %.', onGauges: true },
  { id: 'chips', label: 'Metal in the gearbox', description: 'A gear tooth in the reduction gearbox has begun to break up.', symptoms: 'The CHIP light comes on at once. Kept at high torque, the gearbox wears faster: the oil heats up and the torque reading begins to flicker.' },
  { id: 'hotSection', label: 'Worn hot section', description: 'The compressor turbine and its vanes are eroded and coated after long service.', symptoms: 'More fuel and a hotter ITT for the same torque. On a hot day the temperature limit is reached well before the torque limit.' },
  { id: 'icing', label: 'Icing conditions', description: 'Flying in cloud in which the water stays liquid below freezing. Ice forms only when the air reaching the engine is colder than +5 °C: set the air temperature below that under Conditions.', symptoms: 'With the inertial separator in NORMAL, ice builds on the inlet screen: the torque falls, the ITT rises, and the compressor may stall. In BYPASS no ice forms, and what there is sheds slowly.' },
  { id: 'oilLeak', label: 'Oil leak', description: 'Oil is being lost rapidly.', symptoms: 'Oil quantity falls, then the pressure collapses. The propeller loses the oil that holds its blades fine and drifts to feather; keep running and a bearing fails.', onGauges: true },
];
