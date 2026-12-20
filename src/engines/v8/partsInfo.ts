import type { PartText } from '../shared/rigkit';

/**
 * What the operator is told about each part of the V8 when pointing at it.
 * Kept apart from the 3D code so the text can be read and edited as text.
 */

const S = {
  power: 'Power section',
  valves: 'Valve train',
  induction: 'Induction',
  fuel: 'Fuel system',
  ignition: 'Ignition',
  oil: 'Lubrication',
  exhaust: 'Exhaust',
  cooling: 'Cooling',
  electrical: 'Electrical',
  bench: 'Test bed',
};

export const PART_TEXT: Record<string, PartText> = {
  // ── power section ──
  block: {
    name: 'Cylinder block',
    system: S.power,
    description:
      'One aluminium casting with two rows of four cylinders set at ninety degrees to each other. The crankshaft runs in five bearings along the bottom, the camshaft in a tunnel above it, and the skirts reach down past the crankshaft to stiffen the whole. Water passages surround the cylinders.',
  },
  pan: {
    name: 'Oil pan',
    system: S.oil,
    description: 'Closes the bottom of the engine and holds the oil. The deep part at the rear is the sump, where the oil collects whichever way the car is leaning and where the pump picks it up.',
  },
  head: {
    name: 'Cylinder head',
    system: S.power,
    description:
      'Closes the top of four cylinders. Each combustion chamber is a wedge in its underside, with the two valves side by side in the sloping roof and the spark plug at the deep end. Intake ports enter from the valley side, exhaust ports leave on the outside. The same casting fits both banks, turned end for end.',
  },
  headGasket: {
    name: 'Head gasket',
    system: S.power,
    description: 'Layers of thin steel that seal the joint between block and head against combustion pressure, coolant and oil. An engine that boils dry warps its heads, and this is the joint that gives way.',
  },
  valveCover: { name: 'Valve cover', system: S.valves, description: 'Keeps the oil in round the rockers and springs. The four ignition coils of the bank are bolted on top of it.' },
  frontCover: { name: 'Front cover', system: S.valves, description: 'Encloses the timing chain and the oil pump on the front of the block. The nose of the crankshaft passes out through a seal in it.' },
  valleyCover: { name: 'Valley cover', system: S.power, description: 'Plate that closes the top of the valley between the banks, above the camshaft and the lifters.' },
  crankshaft: {
    name: 'Crankshaft',
    system: S.power,
    description:
      'Turns the push of the pistons into rotation. It has four crank pins, each shared by one cylinder from either bank. The pins stand in two planes at right angles (a cross-plane crankshaft), which lets the heavy counterweights cancel the shaking forces almost completely. The price is that neither bank fires at even intervals on its own.',
  },
  mainBearing: { name: 'Main bearing', system: S.power, description: 'Thin shells of soft bearing metal in which the crankshaft turns, floating on a film of oil under pressure. Without oil pressure they last seconds.' },
  rod: {
    name: 'Connecting rod',
    system: S.power,
    description: 'Joins a piston to its crank pin. Two rods run side by side on each pin, one from each bank, which is why the left bank sits a rod-width ahead of the right.',
  },
  piston: {
    name: 'Piston',
    system: S.power,
    description: 'Flat-topped aluminium piston. Two compression rings seal the gas above it and a third scrapes the oil from the cylinder wall. At top dead centre it comes within a millimetre of the flat part of the head and squirts the mixture toward the plug.',
  },
  flywheel: {
    name: 'Flywheel',
    system: S.power,
    description: 'Heavy disc on the rear of the crankshaft that evens out the separate power strokes. The teeth round its rim are for the starter, and the dynamometer is driven from its centre.',
  },
  damper: {
    name: 'Crankshaft pulley and damper',
    system: S.power,
    description: 'Drives the belt for the water pump and alternator. Its outer ring is bonded to the hub through rubber, and soaks up the twisting vibration of the long crankshaft.',
  },

  // ── valve train ──
  camshaft: {
    name: 'Camshaft',
    system: S.valves,
    description: 'One shaft in the valley between the banks opens all sixteen valves. It turns at half crankshaft speed, so each lobe lifts its valve once every two turns of the crank.',
  },
  timingChain: {
    name: 'Timing chain',
    system: S.valves,
    description: 'Drives the camshaft from the crankshaft. The camshaft sprocket has twice the teeth of the crankshaft one, which gives the half speed and keeps the valves in step with the pistons.',
  },
  lifter: {
    name: 'Roller lifter',
    system: S.valves,
    description: 'Follows the cam lobe with a small roller and passes the lift to the push rod. Inside it a piston on a cushion of oil takes up all the play in the valve gear, so nothing needs adjusting and nothing ticks.',
  },
  pushrod: { name: 'Push rod', system: S.valves, description: 'Carries the lift of the cam up through the block and the head to the rocker. It is hollow: oil travels up it to the rockers.' },
  rocker: {
    name: 'Rocker arm',
    system: S.valves,
    description: 'A lever on a pivot: the push rod lifts one end and the other pushes the valve open. The valve end is the longer, so the valve moves 1.7 times as far as the lifter.',
  },
  intakeValve: { name: 'Intake valve', system: S.valves, description: 'Lets the fresh charge in. It is the larger valve, because the mixture is only pushed in by the atmosphere while the exhaust is driven out under pressure.' },
  exhaustValve: {
    name: 'Exhaust valve',
    system: S.valves,
    description: 'Lets the burned gas out. It opens well before the piston reaches the bottom, while there is still pressure in the cylinder, and is the hottest part of the engine: it loses its heat only through its seat and its stem.',
  },
  valveSpring: { name: 'Valve spring', system: S.valves, description: 'Closes the valve and keeps the whole train pressed against the cam. Near the red line the spring is what limits the engine: past it the valves no longer follow the cam.' },

  // ── ignition ──
  sparkPlug: { name: 'Spark plug', system: S.ignition, description: 'Sets the mixture alight a little before the piston reaches the top. It sits at the deep end of the wedge, so the flame spreads from there across the chamber.' },
  coil: {
    name: 'Ignition coil',
    system: S.ignition,
    description: 'One coil for each cylinder. The control unit switches its current off at the instant it wants the spark, and the collapsing field gives some thirty thousand volts. With a coil dead its cylinder passes its mixture unburned into the exhaust.',
  },
  plugLead: { name: 'Plug lead', system: S.ignition, description: 'Short high-tension lead from a coil to its plug.' },

  // ── induction ──
  manifold: {
    name: 'Intake manifold',
    system: S.induction,
    description:
      'A plenum over the valley with a runner to each intake port. Behind the throttle it is under partial vacuum whenever the throttle is not wide open. The air in each runner swings like a spring, and near 5000 rpm the swing arrives in time to pack a little more into the cylinder.',
  },
  throttle: {
    name: 'Throttle body',
    system: S.induction,
    description: 'The plate that meters the air, and with it the power. It is turned by an electric motor on the order of the control unit, which follows the pedal but also opens it a crack of its own accord to hold the idle speed.',
  },
  airDuct: { name: 'Air duct', system: S.induction, description: 'Leads the filtered air to the throttle body.' },
  airMeter: {
    name: 'Air flow meter',
    system: S.induction,
    description: 'Weighs the air entering the engine by how much it cools a heated wire. From this the control unit works out how much fuel to inject. Air that leaks in behind it is not counted, and leans the mixture.',
  },
  airBox: { name: 'Air box', system: S.induction, description: 'Holds the filter and takes its air from the front, away from the heat of the engine.' },
  airFilter: { name: 'Air filter', system: S.induction, description: 'Pleated paper element that keeps grit out of the cylinders.' },

  // ── fuel ──
  fuelRail: { name: 'Fuel rail', system: S.fuel, description: 'Pipe that holds fuel at four bar ready for the injectors of its bank. A sensor on the end reports the pressure.' },
  injector: {
    name: 'Fuel injector',
    system: S.fuel,
    description: 'An electric valve that sprays fuel onto the back of the closed intake valve, once per cycle. How long the control unit holds it open decides the mixture. Fuel that lands on a cold port wall arrives late, which is why a cold engine needs more.',
  },
  tank: { name: 'Fuel tank', system: S.fuel, description: 'Sixty litres of petrol.' },
  fuelPump: { name: 'Fuel pump', system: S.fuel, description: 'Electric pump standing in the tank. It runs for two seconds when the ignition is switched on, to fill the rail, and all the time the engine turns.' },
  fuelLine: { name: 'Fuel line', system: S.fuel, description: 'Carries fuel under pressure from the tank to the rails.' },
  fuel: { name: 'Petrol', system: S.fuel, description: 'Ordinary pump petrol. Its octane rating is its resistance to detonation: with poor fuel the control unit has to hold the spark back, and power is lost.' },

  // ── exhaust ──
  exhaustManifold: {
    name: 'Exhaust manifold',
    system: S.exhaust,
    description:
      'Four pipes from the ports of one bank into one collector. Because of the cross-plane crankshaft the four pulses of a bank do not come evenly: on the left, half a turn, three quarters, half a turn, a quarter. That lopsided rhythm in each pipe is the burble of this kind of engine.',
  },
  lambdaSensor: {
    name: 'Oxygen sensor',
    system: S.exhaust,
    description: 'Tells the control unit whether the exhaust of its bank holds oxygen to spare (lean) or none (rich). The control unit trims the fuel for that bank until the sensor hovers between the two.',
  },
  exhaustPipe: { name: 'Exhaust pipe', system: S.exhaust, description: 'Each bank keeps its own pipe to the rear.' },
  converter: {
    name: 'Catalytic converter',
    system: S.exhaust,
    description: 'A ceramic honeycomb coated with precious metals that burns the remains of fuel and carbon monoxide and breaks down the oxides of nitrogen. It only works on an exactly balanced mixture, and unburned fuel from a misfiring cylinder overheats it.',
  },
  silencer: { name: 'Silencer', system: S.exhaust, description: 'Chambers and baffles that let the pressure pulses spread out before they reach the open air.' },

  // ── cooling ──
  waterPump: {
    name: 'Water pump',
    system: S.cooling,
    description: 'Belt-driven pump that pushes coolant into the front of both banks. It flows back round the cylinders, up into the heads and forward again to the thermostat. If the belt comes off, the flow stops and the engine boils within minutes.',
  },
  thermostat: {
    name: 'Thermostat',
    system: S.cooling,
    description: 'A valve worked by a capsule of wax. Cold, it is shut and the coolant only goes round inside the engine, which warms up quickly. Near 90 degrees it opens the way to the radiator. Stuck shut, the engine overheats.',
  },
  hose: { name: 'Radiator hose', system: S.cooling, description: 'Hot coolant goes to the top of the radiator through the upper hose, and comes back cooled through the lower one.' },
  radiator: { name: 'Radiator', system: S.cooling, description: 'Thin tubes and fins that pass the heat of the coolant to the air. About a third of the heat in the fuel leaves the engine this way.' },
  fan: { name: 'Radiator fan', system: S.cooling, description: 'Electric fan that draws air through the radiator. On the test bed there is no wind of travel, so it does all the work; the control unit runs it faster the hotter the coolant.' },
  bottle: { name: 'Expansion bottle', system: S.cooling, description: 'Takes up the coolant as it expands with heat. If the engine boils, this is where the steam escapes, and the level falls.' },
  coolant: { name: 'Coolant', system: S.cooling, description: 'Water and glycol under pressure, which does not boil until about 127 degrees.' },

  // ── lubrication ──
  oilPump: { name: 'Oil pump', system: S.oil, description: 'A pair of toothed rings round the nose of the crankshaft. It draws oil from the sump and delivers it under pressure, more the faster the engine turns; a relief valve caps the pressure.' },
  oilPickup: { name: 'Oil pick-up', system: S.oil, description: 'Tube from the pump down to a strainer near the floor of the sump. If the level falls too far it draws air, and the pressure collapses.' },
  oilFilter: { name: 'Oil filter', system: S.oil, description: 'All the oil from the pump passes through it before it reaches a bearing.' },
  oil: { name: 'Engine oil', system: S.oil, description: 'Carries the load in every bearing as a thin film, and carries heat away from the pistons. It thins as it warms: a cold engine shows high pressure, a hot one at idle much less.' },

  // ── electrical ──
  alternator: { name: 'Alternator', system: S.electrical, description: 'Belt-driven generator. Once the engine runs it supplies everything electrical and recharges the battery. Driving it takes a little torque, which the idle control has to make up.' },
  belt: { name: 'Drive belt', system: S.electrical, description: 'One ribbed belt from the crankshaft pulley round the water pump and the alternator. Without it there is neither cooling nor charging.' },
  starter: {
    name: 'Starter motor',
    system: S.electrical,
    description: 'A solenoid throws its small pinion into the teeth of the flywheel and switches on the motor, which draws several hundred amperes. The pinion springs back out once the engine fires.',
  },
  battery: { name: 'Battery', system: S.electrical, description: '12 volt battery. Its main job is cranking the engine; if it is too low the starter drags and the control unit loses its supply.' },
  cable: { name: 'Battery cable', system: S.electrical, description: 'Carries the cranking current, several hundred amperes.' },
  ecu: {
    name: 'Engine control unit',
    system: S.electrical,
    description:
      'The computer that runs the engine. From air flow, speed, temperatures and the two oxygen sensors it decides, for every cylinder and every cycle, how much fuel to inject and when to fire the spark. It also holds the idle speed, cuts the fuel on the over-run and at the rev limit, listens for detonation, runs the fan and stores a fault code when something is wrong.',
  },
  loom: { name: 'Wiring loom', system: S.electrical, description: 'Wires from the control unit to the coils, injectors, throttle and sensors.' },

  // ── test bed ──
  bed: { name: 'Test bed', system: S.bench, description: 'Steel frame that carries the engine, the dynamometer and everything a car would otherwise provide.' },
  mount: { name: 'Engine mount', system: S.bench, description: 'Rubber blocks that carry the engine and keep its vibration out of the frame. They also take the reaction to its torque.' },
  dyno: {
    name: 'Dynamometer',
    system: S.bench,
    description:
      'An electric brake that takes the place of the car. Field coils in its housing drag on the iron rotor, which the engine turns, and the power is turned into heat. The housing hangs in bearings, so the only thing that stops it turning with the rotor is the torque arm: the pull on that arm is the torque of the engine.',
  },
  dynoRotor: { name: 'Dynamometer rotor', system: S.bench, description: 'Toothed iron wheel on the shaft from the engine. The magnetic field of the coils sets up currents in it that resist its turning, the harder the stronger the field.' },
  loadCell: { name: 'Load cell', system: S.bench, description: 'Measures the pull on the torque arm. That force times the length of the arm is the torque, and torque times speed is the power.' },
  driveShaft: { name: 'Drive shaft', system: S.bench, description: 'Joins the flywheel to the dynamometer through two rubber couplings, which forgive a little misalignment.' },
  guard: { name: 'Shaft guard', system: S.bench, description: 'Hoops over the spinning shaft.' },
};
