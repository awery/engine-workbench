import type { PartText } from '../shared/rigkit';

/**
 * What the operator is told about each part of the inline four when pointing at it.
 * Kept apart from the 3D code so the text can be read and edited as text.
 */

const S = {
  power: 'Power section',
  valves: 'Valve train',
  induction: 'Induction',
  turbo: 'Turbocharger',
  fuel: 'Fuel system',
  ignition: 'Ignition',
  oil: 'Lubrication',
  exhaust: 'Exhaust',
  cooling: 'Cooling',
  electrical: 'Electrical',
  clutch: 'Clutch',
  bench: 'Test bed',
};

export const PART_TEXT: Record<string, PartText> = {
  // ── power section ──
  block: {
    name: 'Cylinder block',
    system: S.power,
    description:
      'One aluminium casting with the four cylinders in a row, their liners cast in side by side with no water between them. The crankshaft hangs in five bearings along the bottom; the skirts reach down past it to stiffen the whole. Coolant flows round the outside of the row of cylinders.',
  },
  pan: {
    name: 'Oil pan',
    system: S.oil,
    description: 'Closes the bottom of the engine and holds the oil. The deep part at the rear is the sump, where the oil collects and the pump picks it up.',
  },
  head: {
    name: 'Cylinder head',
    system: S.power,
    description:
      'Four valves to each cylinder, two intake on one side and two exhaust on the other, in the sloping faces of a roof-shaped chamber, with the spark plug at the peak. The two camshafts run along the top. Intake ports leave on the manifold side, exhaust ports on the turbocharger side, and the fuel injectors enter the chambers from the side, under the intake ports.',
  },
  headGasket: { name: 'Head gasket', system: S.power, description: 'Layers of thin steel that seal the joint between block and head against combustion pressure, coolant and oil. With boost, the pressure it holds is close to twice that of an engine without.' },
  camCover: { name: 'Camshaft cover', system: S.valves, description: 'Keeps the oil in round the camshafts. The four ignition coils go down through it onto the plugs.' },
  frontCover: { name: 'Timing cover', system: S.valves, description: 'Encloses the timing chain and the oil pump on the front of the engine. The nose of the crankshaft passes out through a seal in it.' },
  crankshaft: {
    name: 'Crankshaft',
    system: S.power,
    description:
      'Four crank pins in one plane: the outer two up when the inner two are down. Two pistons always reach the top together, one starting its power stroke and the other its intake, so there is a power stroke every half turn. The pins balance each other, but not perfectly: the four pistons together still shake the engine up and down twice a turn, which is why big fours carry balance shafts.',
  },
  mainBearing: { name: 'Main bearing', system: S.power, description: 'Thin shells of soft bearing metal in which the crankshaft turns, floating on a film of oil under pressure. Without oil pressure they last seconds.' },
  rod: { name: 'Connecting rod', system: S.power, description: 'Joins a piston to its crank pin. It is twice as heavy at the big end as at the small, and swings as well as slides.' },
  piston: {
    name: 'Piston',
    system: S.power,
    description:
      'Flat-topped aluminium piston. Two compression rings seal the gas and a third scrapes the oil from the cylinder wall. Under full boost it carries a load of several tonnes at each power stroke.',
  },
  flywheel: {
    name: 'Flywheel',
    system: S.power,
    description: 'Heavy disc on the rear of the crankshaft that evens out the separate power strokes, carries the ring gear the starter turns, and is the face the clutch disc is pressed against.',
  },
  damper: {
    name: 'Crankshaft pulley and damper',
    system: S.power,
    description: 'Drives the belt for the water pump and alternator. Its outer ring is bonded to the hub through rubber and soaks up the twisting vibration of the crankshaft.',
  },

  // ── valve train ──
  intakeCam: {
    name: 'Intake camshaft',
    system: S.valves,
    description:
      'Opens the eight intake valves, pressing straight down on their tappets. It turns at half crankshaft speed. On its front end is the phaser, which can turn it ahead of its sprocket to make the valves open and close earlier.',
  },
  exhaustCam: {
    name: 'Exhaust camshaft',
    system: S.valves,
    description: 'Opens the eight exhaust valves. A square lobe on its rear end works the high-pressure fuel pump: four strokes a turn, one for each injection.',
  },
  phaser: {
    name: 'Cam phaser',
    system: S.valves,
    description:
      'Couples the intake camshaft to its sprocket through vanes in oil-filled chambers. Oil pushed to one side of the vanes or the other, by a valve the control unit works, turns the camshaft up to fifty crank degrees ahead. Advanced, the intake valves shut soon after the bottom of the stroke and trap more charge at low speed; retarded, they shut late and let the air keep ramming in at high speed. Without oil pressure it rests at its retarded stop.',
  },
  timingChain: {
    name: 'Timing chain',
    system: S.valves,
    description:
      'Drives both camshafts from the crankshaft. The camshaft sprockets have twice the teeth of the crankshaft one, which gives the half speed. A guide holds the tight side straight and an oil-fed tensioner presses on the slack side.',
  },
  bucket: {
    name: 'Bucket tappet',
    system: S.valves,
    description: 'A cup over the end of each valve, sliding in a bore in the head. The cam lobe presses directly on its top: no rockers, nothing to flex, which lets the engine rev.',
  },
  intakeValve: { name: 'Intake valve', system: S.valves, description: 'Lets the air in: two to each cylinder, larger than the exhaust valves. There is no fuel in the port, only air: the fuel is injected straight into the cylinder.' },
  exhaustValve: {
    name: 'Exhaust valve',
    system: S.valves,
    description: 'Lets the burned gas out, two to each cylinder. It opens well before the bottom of the stroke, while the pressure is still high, and sends that pulse of gas on to the turbine. It is the hottest part of the engine.',
  },
  valveSpring: { name: 'Valve spring', system: S.valves, description: 'Closes the valve and keeps the tappet pressed against the cam.' },

  // ── ignition ──
  sparkPlug: { name: 'Spark plug', system: S.ignition, description: 'At the peak of the roof, in the middle of the chamber, so the flame has the least distance to travel to every side.' },
  coil: {
    name: 'Ignition coil',
    system: S.ignition,
    description: 'One coil sitting directly on each plug. The control unit switches its current off at the instant it wants the spark. With a coil dead, its cylinder passes its charge unburned into the exhaust.',
  },

  // ── induction ──
  airBox: { name: 'Air box', system: S.induction, description: 'Holds the filter and takes its air from the front through a snorkel, away from the heat of the engine.' },
  airFilter: { name: 'Air filter', system: S.induction, description: 'Pleated paper element that keeps grit out of the compressor and the cylinders.' },
  airMeter: {
    name: 'Air flow meter',
    system: S.induction,
    description: 'Weighs the air on its way to the compressor by how much it cools a heated wire. Air that is lost after it, through a leak in the charge pipes, has been counted all the same: the control unit fuels for it and the mixture goes rich.',
  },
  inletHose: { name: 'Compressor inlet hose', system: S.induction, description: 'From the air box down to the eye of the compressor. When the compressor surges, this is where the air beats back.' },
  chargePipe: { name: 'Charge-air pipe', system: S.induction, description: 'Carries the compressed air from the compressor to the intercooler and on to the throttle. Under boost it is at up to twice the pressure of the atmosphere.' },
  intercooler: {
    name: 'Intercooler',
    system: S.induction,
    description:
      'Compressing the air heats it, to well over a hundred degrees at full boost. This radiator in front cools it back toward the outside air before it reaches the engine: cooler air is denser, so more of it fills the cylinders, and it is less prone to detonate.',
  },
  throttle: {
    name: 'Throttle body',
    system: S.induction,
    description:
      'The plate that meters the air. It is turned by an electric motor on the order of the control unit. Under boost it stands wide open and the power is set by the wastegate instead; at part load it is the throttle that rules, as on an engine without a turbocharger.',
  },
  manifold: {
    name: 'Intake manifold',
    system: S.induction,
    description: 'A plenum along the side of the head with two short runners to each cylinder. Behind the throttle it is under vacuum at part load and above the atmosphere under boost.',
  },

  // ── turbocharger ──
  turbine: {
    name: 'Turbine housing',
    system: S.turbo,
    description:
      'The exhaust gas from all four cylinders is gathered into this spiral and swirls inward through the turbine wheel, which takes the energy the gas still has after the expansion in the cylinders. Glowing red at full load is normal.',
  },
  compressor: {
    name: 'Compressor housing',
    system: S.turbo,
    description:
      'Air enters at the eye of the wheel, is flung outward by its blades and gathered in the spiral round it, where its speed becomes pressure. Asked for more pressure than the wheel can hold at a given flow, the air stalls and beats back through the wheel: that flutter is surge.',
  },
  bearingHousing: {
    name: 'Bearing housing',
    system: S.turbo,
    description: 'Carries the shaft in floating bearings fed with engine oil, between the red-hot turbine and the cool compressor. Coolant passages keep the oil in it from cooking when a hot engine is switched off.',
  },
  turboRotor: {
    name: 'Turbocharger rotor',
    system: S.turbo,
    description:
      'Turbine wheel and compressor wheel on one shaft, together lighter than an egg. It turns at up to two hundred thousand rpm: the speed is shown slowed down. It is the time this rotor takes to spin up that makes the delay between pressing the pedal and the boost arriving.',
  },
  wastegate: {
    name: 'Wastegate',
    system: S.turbo,
    description:
      'A flap in the turbine housing that lets exhaust gas past the turbine. Shut, all the gas drives the turbine and the boost rises; open, the turbine is starved. The control unit sets the boost by working this flap, not the throttle.',
  },
  wastegateActuator: {
    name: 'Wastegate actuator',
    system: S.turbo,
    description: 'A diaphragm in a can that pushes the wastegate open by a rod and lever. The control unit sets the pressure on the diaphragm through a solenoid valve.',
  },
  diverter: {
    name: 'Diverter valve',
    system: S.turbo,
    description:
      'When the throttle shuts suddenly under boost, the air the compressor is still pushing has nowhere to go. This valve opens and lets it round again to the compressor inlet, so the wheel keeps its speed and does not surge.',
  },

  // ── fuel ──
  tank: { name: 'Fuel tank', system: S.fuel, description: 'Fifty-five litres of petrol.' },
  fuelPump: { name: 'Lift pump', system: S.fuel, description: 'Electric pump standing in the tank. It feeds the high-pressure pump at about five bar, and runs whenever the ignition is on.' },
  fuelLine: { name: 'Fuel line', system: S.fuel, description: 'Carries fuel from the tank to the high-pressure pump.' },
  hpPump: {
    name: 'High-pressure pump',
    system: S.fuel,
    description:
      'A single plunger worked by the square lobe on the exhaust camshaft. It raises the fuel to between forty and two hundred bar: high enough to spray straight into a cylinder against the compression. A valve in it, worked by the control unit, decides how much of each stroke goes to the rail.',
  },
  hpLine: { name: 'High-pressure line', system: S.fuel, description: 'Steel pipe from the pump to the rail.' },
  rail: { name: 'Fuel rail', system: S.fuel, description: 'Holds fuel at up to two hundred bar ready for the injectors. A sensor on the end reports the pressure, which the control unit sets by speed and load.' },
  injector: {
    name: 'Fuel injector',
    system: S.fuel,
    description:
      'Sprays fuel straight into the cylinder, during the intake stroke. The fuel evaporates in the cylinder and cools the charge as it does, which lets the engine run more boost before it detonates. With the injection in the cylinder, none of it wets a port wall.',
  },
  fuel: { name: 'Petrol', system: S.fuel, description: 'Pump petrol. Its octane rating is its resistance to detonation: with poor fuel the control unit has to take back both spark advance and boost.' },

  // ── exhaust ──
  exhaustManifold: {
    name: 'Exhaust manifold',
    system: S.exhaust,
    description: 'A short primary from each cylinder, gathered straight into the turbine. Short pipes keep the pulses sharp: the energy of each blowdown reaches the turbine wheel instead of being lost in a long pipe.',
  },
  downPipe: { name: 'Down pipe', system: S.exhaust, description: 'Takes the gas from the turbine, and from the wastegate, down under the engine.' },
  lambdaSensor: {
    name: 'Oxygen sensor',
    system: S.exhaust,
    description: 'Sees the gas of all four cylinders, just after the turbine. It tells the control unit whether there is oxygen to spare (lean) or none (rich), and the control unit trims the fuel until it hovers between the two.',
  },
  converter: {
    name: 'Catalytic converter',
    system: S.exhaust,
    description: 'A ceramic honeycomb coated with precious metals, close behind the turbine so it warms quickly. It only works on an exactly balanced mixture.',
  },
  exhaustPipe: { name: 'Exhaust pipe', system: S.exhaust, description: 'From the converter back past the dynamometer to the silencer.' },
  silencer: { name: 'Silencer', system: S.exhaust, description: 'Chambers and baffles that let the pressure pulses spread out before they reach the open air. The turbine has already taken the sharp edge off them.' },

  // ── cooling ──
  waterPump: { name: 'Water pump', system: S.cooling, description: 'Belt-driven pump that pushes coolant into the block, round the cylinders and up into the head.' },
  thermostat: {
    name: 'Thermostat',
    system: S.cooling,
    description: 'A valve worked by a capsule of wax. Cold, it is shut and the coolant only goes round inside the engine, which warms up quickly. Near 90 degrees it opens the way to the radiator.',
  },
  hose: { name: 'Radiator hose', system: S.cooling, description: 'Hot coolant goes to the top of the radiator through the upper hose, and comes back cooled through the lower one.' },
  radiator: { name: 'Radiator', system: S.cooling, description: 'Thin tubes and fins that pass the heat of the coolant to the air.' },
  fan: { name: 'Radiator fan', system: S.cooling, description: 'Electric fan that draws air through the intercooler and the radiator. On the test bed there is no wind of travel, so it does all the work.' },
  bottle: { name: 'Expansion bottle', system: S.cooling, description: 'Takes up the coolant as it expands with heat. If the engine boils, this is where the steam escapes and the level falls.' },
  coolant: { name: 'Coolant', system: S.cooling, description: 'Water and glycol under pressure, which does not boil until about 127 degrees.' },

  // ── lubrication ──
  oilPump: { name: 'Oil pump', system: S.oil, description: 'A pair of toothed rings round the nose of the crankshaft. It draws oil from the sump and delivers it under pressure to the bearings, the camshafts, the phaser and the turbocharger.' },
  oilPickup: { name: 'Oil pick-up', system: S.oil, description: 'Tube from the pump down to a strainer near the floor of the sump.' },
  oilFilter: { name: 'Oil filter', system: S.oil, description: 'All the oil from the pump passes through it before it reaches a bearing.' },
  oil: { name: 'Engine oil', system: S.oil, description: 'Carries the load in every bearing as a thin film, cools the pistons and the turbocharger shaft, and is the working fluid of the cam phaser.' },

  // ── electrical ──
  alternator: { name: 'Alternator', system: S.electrical, description: 'Belt-driven generator. Once the engine runs it supplies everything electrical and recharges the battery.' },
  belt: { name: 'Drive belt', system: S.electrical, description: 'One ribbed belt from the crankshaft pulley round the water pump and the alternator.' },
  starter: { name: 'Starter motor', system: S.electrical, description: 'A solenoid throws its small pinion into the teeth of the flywheel and switches on the motor, which draws a few hundred amperes. The pinion springs back out once the engine fires.' },
  battery: { name: 'Battery', system: S.electrical, description: '12 volt battery. Its main job is cranking the engine; too low, and the starter drags and the control unit loses its supply.' },
  cable: { name: 'Battery cable', system: S.electrical, description: 'Carries the cranking current.' },
  ecu: {
    name: 'Engine control unit',
    system: S.electrical,
    description:
      'The computer that runs the engine. For every cylinder and every cycle it decides how much fuel to inject and when, when to fire the spark, where to set the intake camshaft, how much boost to ask for and how far to open the wastegate to get it. It also holds the idle speed, listens for detonation, and stores a fault code when something is wrong.',
  },
  loom: { name: 'Wiring loom', system: S.electrical, description: 'Wires from the control unit to the coils, injectors, throttle, pumps, valves and sensors.' },

  // ── clutch ──
  clutchCover: {
    name: 'Clutch cover and pressure plate',
    system: S.clutch,
    description: 'Bolted to the flywheel and turning with it. A diaphragm spring in it clamps the clutch disc between the pressure plate and the flywheel; pressing on the middle of the spring lifts the plate off.',
  },
  clutchDisc: {
    name: 'Clutch disc',
    system: S.clutch,
    description:
      'Friction linings on a disc splined to the shaft that drives the load. Clamped, it turns with the engine; released, it is free. In between it slips, passing torque by friction and turning the difference in speed into heat.',
  },
  releaseBearing: { name: 'Release bearing', system: S.clutch, description: 'Slides along its guide tube and presses on the fingers of the diaphragm spring when the pedal goes down.' },
  fork: { name: 'Release fork', system: S.clutch, description: 'A lever on a pivot: the cable pulls its arm back and its fingers push the release bearing forward.' },
  clutchCable: { name: 'Clutch cable', system: S.clutch, description: 'From the pedal to the release fork.' },
  clutchFrame: { name: 'Clutch housing', system: S.clutch, description: 'Frame bolted to the back of the block round the flywheel and clutch. It carries the release bearing’s guide tube and the fork’s pivot.' },

  // ── test bed ──
  bed: { name: 'Test bed', system: S.bench, description: 'Steel frame that carries the engine, the dynamometer and everything a car would otherwise provide.' },
  mount: { name: 'Engine mount', system: S.bench, description: 'Rubber blocks that carry the engine and keep its vibration out of the frame.' },
  dyno: {
    name: 'Dynamometer',
    system: S.bench,
    description:
      'An electric brake that takes the place of the car. Field coils in its housing drag on the iron rotor, and the power is turned into heat. The housing hangs in bearings, so the only thing that stops it turning with the rotor is the torque arm: the pull on that arm is the torque at the clutch. In ROAD mode it plays the car itself: its weight, the gearbox, the wind and the hill.',
  },
  dynoRotor: { name: 'Dynamometer rotor', system: S.bench, description: 'Toothed iron wheel on the shaft from the clutch. The field of the coils sets up currents in it that resist its turning.' },
  loadCell: { name: 'Load cell', system: S.bench, description: 'Measures the pull on the torque arm. That force times the length of the arm is the torque, and torque times speed is the power.' },
  driveShaft: { name: 'Drive shaft', system: S.bench, description: 'From the clutch disc to the dynamometer, through two rubber couplings that forgive a little misalignment. It turns with the clutch disc, not with the crankshaft.' },
  guard: { name: 'Shaft guard', system: S.bench, description: 'Hoops over the spinning shaft.' },
};
