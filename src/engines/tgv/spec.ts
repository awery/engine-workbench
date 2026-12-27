import type { AnnunciatorSpec, ControlGroupSpec, ControlSpec, FaultSpec, GaugeGroupSpec, GaugeSpec } from '../../core/types';
import { INPUT_DEFAULTS } from './inputs';
import { FIELD_MIN, I_MAX, LOW_AC, RATED } from './params';

/** The driver's desk of the TGV Sud-Est, as data. */

const d = INPUT_DEFAULTS;
const BAR = 1e5;
const pct = (v: number) => `${(v * 100).toFixed(0)} %`;

export const controlGroups: ControlGroupSpec[] = [
  { id: 'supply', label: 'From the wire', dock: 'main' },
  { id: 'driver', label: 'Driver', dock: 'main' },
  { id: 'speed', label: 'Speed control', dock: 'main' },
  { id: 'aids', label: 'Traction circuits', dock: 'main' },
  { id: 'calls', label: '', dock: 'main' },
  { id: 'environment', label: 'Line and train', dock: 'environment' },
];

export const controls: ControlSpec[] = [
  { id: 'battery', label: 'Battery', kind: 'toggle', group: 'supply', default: d.battery, states: ['OFF', 'ON'], hint: 'Works the relays, the valves and the lamps, and feeds the fields of the motors when they brake. A dead battery means a dead train, whatever hangs overhead.' },
  {
    id: 'panto',
    label: 'Pantograph',
    kind: 'selector',
    group: 'supply',
    default: d.panto,
    options: [
      { value: 2, label: '1.5 kV' },
      { value: 0, label: 'DOWN' },
      { value: 1, label: '25 kV' },
    ],
    hint: 'Two of them on the roof, one for each kind of wire. Air raises them; without air a spring lets them down. A small compressor on the battery makes the first air of the day.',
  },
  { id: 'breaker', label: 'Main breaker', kind: 'toggle', group: 'supply', default: d.breaker, states: ['OPEN', 'CLOSED'], hint: 'Connects the pantograph with the transformer or the choppers. Every protective device of the train works by opening it.' },
  {
    id: 'reverser',
    label: 'Reverser',
    kind: 'selector',
    group: 'driver',
    default: d.reverser,
    options: [
      { value: -1, label: 'REV' },
      { value: 0, label: '0' },
      { value: 1, label: 'FWD' },
    ],
    hint: 'Turns the armature current round against the field, and with it the direction in which the motors pull. Only standing still.',
  },
  {
    id: 'traction',
    label: 'Traction',
    kind: 'lever',
    group: 'driver',
    default: d.traction,
    min: 0,
    max: 1,
    step: 0.01,
    color: '#3f6fa8',
    ends: ['FULL', '0'],
    format: (v, sim) => (v < 0.02 ? 'off' : `${pct(v)}\n${sim.outputs.motorI.toFixed(0)} A`),
    hint: 'Asks for current in the motors, and so for pull. The control finds the voltage that gives it by moving the firing angle of the thyristors.',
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
    color: '#c0392f',
    ends: ['ON', 'OFF'],
    format: (v) => (v < 0.02 ? 'off' : v > 0.98 ? 'full' : pct(v)),
    hint: 'The motors brake first, as generators; the discs of the coaches add what is missing.',
  },
  { id: 'cruise', label: 'Hold set speed', kind: 'toggle', group: 'speed', default: d.cruise, states: ['OFF', 'ON'], hint: 'The control eases the current as the set speed is reached, and holds the train back on a falling gradient with the electric brake. The traction lever stays the upper limit.' },
  {
    id: 'setSpeed',
    label: 'Set speed',
    kind: 'lever',
    group: 'speed',
    default: d.setSpeed,
    min: 30,
    max: 270,
    step: 5,
    color: '#26292e',
    ends: ['270', '30'],
    format: (v) => `${v.toFixed(0)} km/h`,
    hint: 'Above 200 km/h no one can read signals beside the track: the speed allowed is sent through the rails into the cab.',
  },
  { id: 'ebrake', label: 'Electric brake', kind: 'toggle', group: 'aids', default: d.ebrake, states: ['OFF', 'ON'], hint: 'The motors as generators, on resistors in the roof. OFF: the discs do all the work, and take all the heat.' },
  { id: 'shunt', label: 'Field weakening', kind: 'toggle', group: 'aids', default: d.shunt, states: ['OFF', 'AUTO'], hint: 'Near 200 km/h the motors make as much voltage against the current as the bridge can give. Leading part of the current past the field coils weakens that voltage, and the current keeps flowing. OFF, to see what is lost without it.' },
  { id: 'antislip', label: 'Slip protection', kind: 'toggle', group: 'aids', default: d.antislip, states: ['OFF', 'ON'], hint: 'Compares the speeds of the axles, and takes current from the bogie whose wheels race.' },
  { id: 'neutral', label: 'Neutral section', kind: 'action', group: 'calls', default: 0, hint: 'Every fifty kilometres or so the wire changes to another phase of the grid, with a dead piece in between. Announced eight seconds ahead: traction off, breaker open, coast through, breaker closed.' },
  { id: 'horn', label: 'Horn', kind: 'action', group: 'calls', default: 0, hint: 'Two notes, by compressed air.' },
  { id: 'emergency', label: 'Emergency brake', kind: 'action', group: 'calls', default: 0, hint: 'Empties the brake pipe at once.' },

  {
    id: 'wire',
    label: 'Overhead wire',
    kind: 'selector',
    group: 'environment',
    default: d.wire,
    options: [
      { value: 0, label: 'NONE' },
      { value: 1, label: '25 kV AC' },
      { value: 2, label: '1.5 kV DC' },
    ],
    hint: 'The new line of 1981 has 25,000 volts alternating; Paris, Lyon and the old main line between them have 1500 volts direct. The TGV runs under both.',
  },
  { id: 'wireLevel', label: 'Wire voltage', kind: 'slider', group: 'environment', default: d.wireLevel, min: 0.6, max: 1.1, step: 0.01, format: (v, sim) => (sim.inputs.wire > 1.5 ? `${(v * 1500).toFixed(0)} V` : `${(v * 25).toFixed(1)} kV`), hint: `What the substation sends out. The train’s own current pulls it down further. Under ${LOW_AC / 1000} kV, or 1000 V direct, the breaker opens.` },
  { id: 'grade', label: 'Gradient', kind: 'slider', group: 'environment', default: d.grade, min: -35, max: 35, step: 1, format: (v) => (Math.abs(v) < 0.5 ? 'level' : `${Math.abs(v).toFixed(0)} ‰ ${v > 0 ? 'up' : 'down'}`), hint: 'The line was laid straight over the hills of Burgundy instead of through tunnels, with climbs of 35 in a thousand: four times what an ordinary main line has.' },
  { id: 'rail', label: 'Rail', kind: 'slider', group: 'environment', default: d.rail, min: 0.2, max: 1, step: 0.05, format: (v) => (v > 0.9 ? 'dry' : v > 0.65 ? 'damp' : v > 0.4 ? 'wet' : 'leaves'), hint: 'What the wheels have to hold on to.' },
  { id: 'mass', label: 'Train', kind: 'slider', group: 'environment', default: d.mass, min: 65, max: 836, step: 1, format: (v) => (v < 70 ? 'power car alone' : v > 800 ? `${v.toFixed(0)} t, two trains` : `${v.toFixed(0)} t`), hint: '385 tonnes empty, 418 with passengers. More than that only to see what happens: the motors stay those of one train.' },
  { id: 'oat', label: 'Air temperature', kind: 'slider', group: 'environment', default: d.oat, min: -20, max: 40, step: 1, quantity: 'temperature' },
  { id: 'haste', label: 'Train clock', kind: 'slider', group: 'environment', default: d.haste, min: 1, max: 12, step: 1, format: (v) => `${v.toFixed(0)}×`, hint: 'How many times faster than life the train gains speed, covers its way, warms and cools. Forces, currents and voltages stay true. At 1× it takes five minutes to reach 260 km/h.' },
];

export const gaugeGroups: GaugeGroupSpec[] = [
  { id: 'run', label: 'Running' },
  { id: 'pull', label: '', columns: 3 },
  { id: 'wire', label: 'Wire and transformer' },
  { id: 'wireMore', label: '', columns: 3 },
  { id: 'motors', label: 'Motors' },
  { id: 'motorsMore', label: '', columns: 3 },
  { id: 'brake', label: 'Brakes', columns: 3 },
  { id: 'aux', label: 'Air, battery, way', columns: 3 },
];

export const gauges: GaugeSpec[] = [
  { id: 'speed', label: 'Speed', kind: 'dial', source: 'speed', quantity: 'landSpeed', min: 0, max: 320 / 3.6, size: 'large', group: 'run', ranges: [{ from: 270 / 3.6, to: 320 / 3.6, status: 'warning' }] },
  { id: 'motorI', label: 'Motor current', kind: 'dial', source: 'motorI', quantity: 'current', min: 0, max: 1000, size: 'large', group: 'run', ranges: [{ from: 0, to: RATED.amps * 1.03, status: 'good' }, { from: RATED.amps * 1.03, to: I_MAX * 1.02, status: 'warning' }], redline: I_MAX * 1.05, note: 'all day at 530 A; for a start, 840 A' },
  { id: 'effort', label: 'Pull of the train', kind: 'readout', source: 'effort', quantity: 'force', min: 0, max: 210e3, group: 'pull' },
  { id: 'power', label: 'Power at the wheels', kind: 'readout', source: 'power', quantity: 'power', min: 0, max: 6.6e6, group: 'pull', decimals: 0 },
  { id: 'resistance', label: 'Air and rolling drag', kind: 'readout', source: 'resistance', quantity: 'force', min: 0, max: 80e3, group: 'pull' },

  { id: 'lineV', label: 'Wire', kind: 'dial', source: 'lineV', quantity: 'voltage', min: 0, max: 30e3, size: 'small', group: 'wire', decimals: 0, ranges: [{ from: 19e3, to: 27.5e3, status: 'good' }, { from: 27.5e3, to: 30e3, status: 'warning' }], note: '25,000 V alternating or 1500 V direct' },
  { id: 'lineI', label: 'Current from the wire', kind: 'dial', source: 'lineI', quantity: 'current', min: 0, max: 3000, size: 'small', group: 'wire', note: 'the same power takes many times the current at 1500 V' },
  { id: 'linePower', label: 'Power taken', kind: 'readout', source: 'linePower', quantity: 'power', min: 0, max: 8e6, group: 'wireMore', decimals: 0 },
  { id: 'powerFactor', label: 'Power factor', kind: 'readout', source: 'powerFactor', quantity: 'ratio', min: 0, max: 1, group: 'wireMore', note: 'share of the current from the wire that does work: low while the thyristors fire late' },
  { id: 'trafoT', label: 'Transformer', kind: 'readout', source: 'trafoT', quantity: 'temperature', min: 0, max: 130, group: 'wireMore', ranges: [{ from: 105, to: 125, status: 'warning' }, { from: 125, to: 300, status: 'critical' }] },

  { id: 'motorV', label: 'Motor voltage', kind: 'dial', source: 'motorV', quantity: 'voltage', min: 0, max: 1300, size: 'small', group: 'motors', decimals: 0, redline: RATED.volts },
  { id: 'field', label: 'Field', kind: 'dial', source: 'field', quantity: 'percent', min: 0, max: 1, size: 'small', group: 'motors', ranges: [{ from: 0, to: FIELD_MIN, status: 'warning' }], note: 'share of the motor current that goes through the field coils' },
  { id: 'amps', label: 'Current by bogie', kind: 'bars', source: ['amps1', 'amps2', 'amps3'], quantity: 'current', min: 0, max: 900, group: 'motors', barLabels: ['1', '2', '3 to 6'] },
  { id: 'motorT', label: 'Motor windings', kind: 'bars', source: ['motorT1', 'motorT2'], quantity: 'temperature', min: 0, max: 200, group: 'motors', barLabels: ['1', '2'], ranges: [{ from: 165, to: 400, status: 'critical' }] },
  { id: 'angle', label: 'Firing angle', kind: 'readout', source: 'angle', quantity: 'angle', min: 0, max: 180, group: 'motorsMore', decimals: 0, note: 'how late in each half wave the thyristors let the current through' },
  { id: 'duty', label: 'Chopper pulse', kind: 'readout', source: 'duty', quantity: 'percent', min: 0, max: 1, group: 'motorsMore', note: 'share of the time that the chopper is on, under 1500 V' },
  { id: 'motorRpm', label: 'Motor speed', kind: 'readout', source: 'motorRpm', quantity: 'rpm', min: 0, max: 4000, group: 'motorsMore', ranges: [{ from: 3500, to: 9000, status: 'critical' }] },

  { id: 'electricBrake', label: 'Electric brake', kind: 'readout', source: 'electricBrake', quantity: 'force', min: 0, max: 200e3, group: 'brake' },
  { id: 'friction', label: 'Disc brakes', kind: 'readout', source: 'friction', quantity: 'force', min: 0, max: 400e3, group: 'brake' },
  { id: 'stopKm', label: 'Way to stop, km', kind: 'readout', source: 'stopKm', quantity: 'none', min: 0, max: 8, group: 'brake', decimals: 2 },
  { id: 'gridT', label: 'Resistors', kind: 'readout', source: 'gridT', quantity: 'temperature', min: 0, max: 800, group: 'brake', ranges: [{ from: 600, to: 760, status: 'warning' }, { from: 760, to: 2000, status: 'critical' }] },
  { id: 'discT', label: 'Brake discs', kind: 'readout', source: 'discT', quantity: 'temperature', min: 0, max: 450, group: 'brake', ranges: [{ from: 350, to: 420, status: 'warning' }, { from: 420, to: 1500, status: 'critical' }] },
  { id: 'slip', label: 'Wheel slip', kind: 'readout', source: 'slip', quantity: 'landSpeed', min: 0, max: 20, group: 'brake', ranges: [{ from: 0.4, to: 200, status: 'warning' }] },

  { id: 'air', label: 'Air', kind: 'readout', source: 'air', quantity: 'pressure', min: 0, max: 10 * BAR, group: 'aux', decimals: 1, ranges: [{ from: 0, to: 4.8 * BAR, status: 'warning' }] },
  { id: 'battery', label: 'Battery', kind: 'readout', source: 'battery', quantity: 'voltage', min: 0, max: 85, group: 'aux', decimals: 0, ranges: [{ from: 1, to: 60, status: 'warning' }] },
  { id: 'km', label: 'Way covered, km', kind: 'readout', source: 'km', quantity: 'none', min: 0, max: 410, group: 'aux', decimals: 1 },
  { id: 'energy', label: 'Taken from the wire, kWh', kind: 'readout', source: 'energy', quantity: 'none', min: 0, max: 8000, group: 'aux', decimals: 0 },
  { id: 'gridEnergy', label: 'Burned in resistors, kWh', kind: 'readout', source: 'gridEnergy', quantity: 'none', min: 0, max: 1000, group: 'aux', decimals: 0, note: 'later trains send this back into the wire' },
  { id: 'accel', label: 'Acceleration, m/s²', kind: 'readout', source: 'accel', quantity: 'ratio', min: -1.2, max: 0.6, group: 'aux', note: 'as in life, without the train clock' },
];

export const annunciators: AnnunciatorSpec[] = [
  { id: 'breakerOpen', label: 'BREAKER OPEN', level: 'warn', hint: 'The main breaker is open although the pantograph is at a live wire.', active: (o) => o.breaker < 0.5 && o.contact > 0.5 && o.panto > 0.99 },
  { id: 'noLine', label: 'NO LINE', level: 'warn', hint: 'No voltage at the pantograph.', active: (o) => o.battery > 40 && o.lineV < 500 },
  { id: 'neutral', label: 'NEUTRAL AHEAD', level: 'warn', hint: 'A dead piece of wire is coming, or the train is under it. Main breaker open.', active: (o) => o.neutral < 50 },
  { id: 'slipping', label: 'SLIP', level: 'warn', hint: 'The wheels of a bogie turn faster or slower than the train moves.', active: (o) => o.slipping > 0.5 },
  { id: 'weak', label: 'FIELD WEAKENED', level: 'info', hint: 'All the voltage is used up: part of the current is led past the field coils.', active: (o) => o.weak > 0.5 },
  { id: 'electric', label: 'ELECTRIC BRAKE', level: 'good', hint: 'The motors work as generators on the resistors.', active: (o) => o.modeBrake > 0.5 && o.electricBrake > 5000 },
  { id: 'overload', label: 'OVERLOAD', level: 'info', hint: 'More than the 530 A that the motors can carry all day. For a start that is what they are for.', active: (o) => o.modeDrive > 0.5 && o.motorI > RATED.amps * 1.08 },
  { id: 'motorHot', label: 'MOTORS HOT', level: 'alert', hint: 'A winding is over 165 °C.', active: (o) => Math.max(o.motorT1, o.motorT2) > 165 },
  { id: 'trafoHot', label: 'TRANSFORMER HOT', level: 'alert', hint: 'Over 105 °C. At 125 the breaker opens.', active: (o) => o.trafoT > 105 },
  { id: 'resistors', label: 'RESISTORS OUT', level: 'alert', hint: 'A set of brake resistors has overheated and is cut out.', active: (o) => o.gridOut > 0.5 },
  { id: 'air', label: 'LOW AIR', level: 'alert', hint: 'Too little air to hold a pantograph up or the brakes off.', active: (o) => o.air < 4.8 * BAR && o.battery > 40 },
  { id: 'hotAxle', label: 'HOT AXLE', level: 'alert', hint: 'A detector beside the track has seen a hot axle under one of the coaches.', active: (o) => o.dragT > 220 },
];

export const faults: FaultSpec[] = [
  { id: 'thyristor', label: 'A thyristor does not fire', description: 'One of the two thyristors in the bridge of the leading bogie gets no pulse any more: every second half wave is missing.', symptoms: 'Nothing is wrong at low speed. From about 90 km/h the first bogie has no more voltage to be had: its field weakens long before that of the others, and then its current dies away. The waveforms show the gap; the wire hums differently.', onGauges: true },
  { id: 'cutout', label: 'Bogie 2 cut out', description: 'The motors of the second bogie have been isolated after a failure. The train goes on with five bogies out of six.', symptoms: 'A sixth of the pull and of the electric brake is gone. The train still keeps its time on the level, but not on the climbs.', onGauges: true },
  { id: 'blower', label: 'Motor blower failed', description: 'The fan that sends cooling air through the motors of the leading bogie has stopped.', symptoms: 'Those two motors grow hotter, all the faster the harder they work, and pass 165 °C while the others stay at their usual temperature.', onGauges: true },
  { id: 'oilPump', label: 'Transformer oil pump stopped', description: 'The pump that drives the oil of the transformer through its cooler does not turn.', symptoms: 'The transformer grows warmer and warmer under load, until its thermostat opens the main breaker.', onGauges: true },
  { id: 'brushes', label: 'Worn brushes, motor 1', description: 'The carbon brushes of the first motor are worn down and no longer sit firmly on the commutator.', symptoms: 'Sparks at the commutator that grow with voltage and current. At full power near 200 km/h they join into an arc right round it: a flashover, and the breaker opens.', onGauges: true },
  { id: 'grid', label: 'Blocked air in the brake resistors', description: 'Leaves and dirt block the air ducts of the leading bogie’s brake resistors.', symptoms: 'In a long electric braking those resistors go from red to orange, and are cut out. The discs have to do more.' },
  { id: 'bounce', label: 'Pantograph bouncing', description: 'The damper of the pantograph has lost its oil. The wire’s waves throw the pan off again and again.', symptoms: 'Above about 130 km/h flashes at the roof, and with every one a gap in the current of all motors.', onGauges: true },
  { id: 'weakLine', label: 'Weak substation', description: 'The next substation is out of service, and the current comes from far away through a long, thin wire.', symptoms: 'The voltage sinks as the train draws power. At full power it falls so low that the breaker opens. Take less.', onGauges: true },
  { id: 'leak', label: 'Brake pipe leaking', description: 'A hose between two coaches has come off its coupling.', symptoms: 'The air pressure falls although the compressor runs. When it is too low the brakes go on by themselves and the pantograph comes down.', onGauges: true },
  { id: 'battery', label: 'Battery failing', description: 'Several cells of the battery are dead, and it holds no charge.', symptoms: 'The battery voltage falls. When the relays let go, the main breaker opens and the pantograph comes down: all of 6400 kW hang on seventy volts.', onGauges: true },
  { id: 'drag', label: 'Dragging brake', description: 'A disc brake in the fourth coach does not release.', symptoms: 'The train needs a little more current than usual, which the driver will hardly notice. A detector beside the track sees the hot axle.', onGauges: true },
];
