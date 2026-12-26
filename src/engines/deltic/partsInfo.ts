import type { PartText } from '../shared/rigkit';

/**
 * What the operator is told about each part of the Deltic when pointing at
 * it. Kept apart from the 3D code so the text can be read and edited as text.
 */

const S = {
  power: 'Cylinders and cranks',
  gears: 'Phasing gears',
  fuel: 'Fuel system',
  air: 'Scavenge air',
  exhaust: 'Exhaust',
  oil: 'Lubrication',
  cooling: 'Cooling',
  electrical: 'Electrical',
  train: 'Train',
  bench: 'Test bed',
};

export const PART_TEXT: Record<string, PartText> = {
  // ── cylinders and cranks ──
  block: {
    name: 'Cylinder block',
    system: S.power,
    description:
      'One of three, all alike: a casting of light alloy for six cylinders, open at both ends. The three blocks are the sides of a triangle, and long bolts through them hold a crankcase in each corner. There are no cylinder heads anywhere on this engine, and so no head gaskets and no valves.',
  },
  liner: {
    name: 'Cylinder liner',
    system: S.power,
    description:
      'A steel tube 81 centimetres long with a piston in either end. Nine exhaust ports are cut round it near one end and fourteen inlet ports near the other; the fuel comes in at the middle. Cracked liners were the trouble that kept the workshops busiest.',
  },
  coolant: {
    name: 'Cooling water',
    system: S.cooling,
    description: 'Flows round the middle of every liner, where the gas burns. Rings seal it off from the exhaust on one side and from the scavenge air on the other.',
  },
  upperCase: {
    name: 'Upper crankcase',
    system: S.power,
    description: 'Closes a corner of the triangle and carries a crankshaft in seven bearings. Oil thrown off the crank runs back to the sump through the gear case.',
  },
  lowerCase: {
    name: 'Lower crankcase and sump',
    system: S.oil,
    description: 'The corner on which the triangle stands. It holds the third crankshaft, and all the oil of the engine drains into the sump below it.',
  },
  oil: { name: 'Oil in the sump', system: S.oil, description: 'Drawn off by the pumps on the lower crankshaft, cooled, filtered, and sent to twenty-one main bearings, eighteen crank pins and the undersides of thirty-six pistons.' },
  mainBearing: {
    name: 'Main bearing',
    system: S.power,
    description: 'Seven for each crankshaft, twenty-one in all. The crank floats in them on a film of oil under pressure, which a stopped engine does not have: hence the priming pump.',
  },
  bolts: { name: 'Through bolts', system: S.power, description: 'They run through the blocks from crankcase to crankcase and hold the triangle together against the pull of the pistons.' },
  crankshaft: {
    name: 'Upper crankshaft',
    system: S.power,
    description:
      'Six crank pins, 60 degrees apart, each carrying two rods: that of an exhaust piston of one bank and that of an inlet piston of the next. So each of the three shafts does the same amount of work. The two upper ones turn clockwise, seen from the blower.',
  },
  lowerCrankshaft: {
    name: 'Lower crankshaft',
    system: S.power,
    description:
      'It turns the other way from the two above it. It has to: only then can the exhaust pistons of all three banks run ahead of their inlet pistons by the same 20 degrees. With all three turning alike they would run 60 degrees ahead, and most of the stroke would be lost.',
  },
  exhaustPiston: {
    name: 'Exhaust piston',
    system: S.power,
    description:
      'Uncovers the exhaust ports. It runs 20 degrees ahead of the piston opposite, so it is already moving out when the gas burns and takes nearly all of the push. Its long skirt keeps the ports covered at the other end of the stroke. Oil cools it from inside.',
  },
  inletPiston: {
    name: 'Inlet piston',
    system: S.power,
    description:
      'Uncovers the inlet ports. It follows the exhaust piston by 20 degrees: when the gas burns it is still coming in, against the pressure, and gives back what it gains later. What it is there for is the air.',
  },
  forkRod: { name: 'Forked connecting rod', system: S.power, description: 'The rod of an exhaust piston. Its lower end is split in two, and the rod of the next bank swings between the prongs, so that both pull on the crank pin in one plane.' },
  bladeRod: { name: 'Blade connecting rod', system: S.power, description: 'The rod of an inlet piston, slim enough to swing between the prongs of the forked rod on the same crank pin.' },

  // ── gears ──
  gearCase: { name: 'Phasing gear case', system: S.gears, description: 'A flat box across the drive end. In it the three crankshafts are geared together, and their work is gathered on one shaft in the middle of the triangle.' },
  crankGear: { name: 'Crankshaft gear', system: S.gears, description: 'Each crankshaft drives its gear through a thin shaft inside the hollow end of the crank. The thin shaft twists a little, and spares the teeth the jerks of the pistons.' },
  outputGear: { name: 'Output gear', system: S.gears, description: 'Turns as fast as the crankshafts, the same way as the two upper ones, and drives the main generator. All 1650 horsepower come together here.' },
  upperIdler: { name: 'Upper idler gear', system: S.gears, description: 'One gear between an upper crankshaft and the output, so the two turn the same way. A thin shaft runs from its middle the whole length of the engine and drives the blower.' },
  lowerIdler: { name: 'Lower idler gears', system: S.gears, description: 'Two gears between the lower crankshaft and the output, where the upper ones have a single gear. The second one is what turns the lower crankshaft backwards.' },
  outputShaft: { name: 'Output shaft and coupling', system: S.gears, description: 'From the output gear to the main generator. There is no flywheel: with a power stroke every 20 degrees the engine turns evenly without one.' },

  // ── fuel ──
  camBox: { name: 'Camshaft housing', system: S.fuel, description: 'One along the outside of each bank. The engine has no valves to work; the only business of its three camshafts is the injection pumps that stand on the housing.' },
  camshaft: { name: 'Camshaft', system: S.fuel, description: 'Turns as fast as the crankshaft, because a two-stroke cylinder fires on every turn. It has one cam for each injection pump.' },
  injectionPump: { name: 'Injection pump', system: S.fuel, description: 'One for each cylinder. The cam pushes a plunger up, and it squeezes a drop of fuel through the pipe to the injector. How large a drop depends on how far the control rod has turned the plunger.' },
  tappet: { name: 'Pump tappet', system: S.fuel, description: 'Rides on the cam and lifts the plunger of the pump above it.' },
  fuelPipe: { name: 'High-pressure pipe', system: S.fuel, description: 'Thick-walled steel from one pump to one injector. The pumps are placed close to their cylinders to keep it short.' },
  injector: { name: 'Injector', system: S.fuel, description: 'With no head to put it in, it sits in the side of the liner, half-way along, and sprays across the narrow space between the two crowns.' },
  rack: { name: 'Fuel rack', system: S.fuel, description: 'One rod along each bank that turns the plungers of its six pumps together. The governor moves the three of them; it is the only control the engine has.' },
  governor: { name: 'Governor', system: S.fuel, description: 'Weights feel the speed, and a piston worked by oil moves the fuel racks until the speed is the one asked for. With so little mass turning it has to be quick: at full power the engine would overspeed in less than a second after losing its load.' },
  fuelHeader: { name: 'Fuel supply pipe', system: S.fuel, description: 'Brings fuel at low pressure to the six pumps of a bank. More is pumped round than is burned; the rest cools the pumps and goes back.' },
  tank: { name: 'Fuel tank', system: S.fuel, description: 'Diesel fuel for the bench. The locomotive carried over 3700 litres for its two engines.' },
  fuel: { name: 'Fuel', system: S.fuel, description: 'Gas oil. At full power this engine burns about 320 litres of it an hour.' },
  transferPump: { name: 'Fuel pump and filter', system: S.fuel, description: 'An electric pump that brings the fuel from the tank to the three banks. Switched off, it stops the engine.' },
  fuelLine: { name: 'Fuel pipe', system: S.fuel, description: 'From the tank to the three banks.' },

  // ── air ──
  airFilter: { name: 'Air filter', system: S.air, description: 'The engine takes in twice the air it needs to burn its fuel, some ten thousand cubic metres an hour. The rest sweeps the cylinders clean and leaves with the exhaust.' },
  blowerCasing: { name: 'Blower casing', system: S.air, description: 'Gathers the air that the wheel throws off and sends it into the three air trunks. Because the engine is a triangle there is room for all of this in its middle.' },
  blowerWheel: { name: 'Blower wheel', system: S.air, description: 'Thirty-nine centimetres across, with vanes on both sides, turning 5.72 times as fast as the crankshafts: 8580 rpm at full speed. It is geared to the engine, so its pressure is there the moment the speed is.' },
  blowerScreen: { name: 'Rear inlet screens', system: S.air, description: 'The back of the blower wheel draws its half of the air through this ring of slots.' },
  blowerGearbox: { name: 'Blower gearbox', system: S.air, description: 'Takes the drive from the two thin shafts and speeds it up for the blower wheel.' },
  blowerShaft: { name: 'Blower drive shaft', system: S.air, description: 'Two thin shafts, one in each upper corner inside the triangle, bring the drive from the phasing gears at the other end. They are made to twist, which spares the blower the jerks of the crankshafts. If they break, the engine chokes on its own exhaust.' },
  delivery: { name: 'Air delivery pipe', system: S.air, description: 'From the blower to one of the air trunks.' },
  trunk: { name: 'Air trunk', system: S.air, description: 'Along the inner side of each bank. The air stands ready here, at about a quarter of a bar above the pressure outside, until an inlet piston uncovers its ports.' },

  // ── exhaust ──
  manifold: { name: 'Exhaust manifold', system: S.exhaust, description: 'Along the outer side of each bank, cooled by water. Six cylinders blow into it, one every 60 degrees.' },
  exhaustPipe: { name: 'Exhaust pipe', system: S.exhaust, description: 'From the manifold of a bank up to the collector drum.' },
  drum: {
    name: 'Collector drum',
    system: S.exhaust,
    description:
      'The exhaust of all eighteen cylinders comes together here. So does the lubricating oil that slips past the pistons while the engine idles. When the train leaves and the exhaust turns hot, the oil boils off as a cloud of blue smoke, and sometimes it catches fire.',
  },
  drumOil: { name: 'Oil in the drum', system: S.exhaust, description: 'Lubricating oil that came with the exhaust and stayed. The drains take it away slowly; if they are blocked by carbon it only grows.' },
  drain: { name: 'Drum drains', system: S.exhaust, description: 'Two thin pipes that let the oil run out of the collector drum into a can on the floor. They choke with carbon, and then the oil stays.' },
  stack: { name: 'Exhaust stack', system: S.exhaust, description: 'Through the roof of the locomotive. Two engines, one behind the other, gave the class its two plumes.' },

  // ── oil and water ──
  oilPump: { name: 'Oil pumps', system: S.oil, description: 'Two in one housing, driven through a thin shaft by the lower crankshaft: one draws the oil out of the sump, the other presses it to the bearings. The same shaft drives the water pumps.' },
  oilCooler: { name: 'Oil cooler', system: S.oil, description: 'The oil gives its heat to the cooling water. It has a lot to give: it cools the pistons from inside.' },
  oilFilter: { name: 'Oil filter', system: S.oil, description: 'Everything on its way to the bearings goes through here.' },
  oilPipe: { name: 'Oil pipe', system: S.oil, description: 'From the pumps through cooler and filter to the three crankcases.' },
  waterPump: { name: 'Water pumps', system: S.cooling, description: 'On the end of the lower crankshaft. They press the cooled water into the front of the three blocks.' },
  waterPipe: { name: 'Water pipe', system: S.cooling, description: 'From the pumps to the blocks, from the exhaust manifolds to the thermostat, and round by the radiator.' },
  thermostat: { name: 'Thermostat', system: S.cooling, description: 'While the water is colder than about 68 °C it sends it straight back to the pumps, and the engine warms up quickly. Then it opens the way to the radiator.' },
  headerTank: { name: 'Header tank', system: S.cooling, description: 'The highest point of the water system, holding a reserve of about a hundred litres. A cracked liner lets it run down; when it is nearly empty a float stops the engine.' },
  water: { name: 'Water in the header tank', system: S.cooling, description: 'The reserve. Its level is the first thing to look at after white smoke.' },
  radiator: { name: 'Radiator', system: S.cooling, description: 'In the locomotive the radiators lie in the roof, with the fans above them.' },
  radiatorFan: { name: 'Radiator fan', system: S.cooling, description: 'Driven by the engine itself through a shaft, so it turns with the speed of the engine and takes some of its power.' },
  cardan: { name: 'Fan drive shaft', system: S.cooling, description: 'A jointed shaft from the phasing gear case to the radiator fan. If it breaks, the engine can only idle.' },

  // ── electrical ──
  generator: { name: 'Main generator', system: S.electrical, description: 'Turns the 1650 horsepower into direct current for the traction motors: about 660 volts and 1650 amperes. Fed from the batteries it runs as a motor and starts the engine. The locomotive had two such sets, wired one after the other.' },
  poles: { name: 'Field poles', system: S.electrical, description: 'Iron cores wound with copper. The current in the windings makes the magnetic field, and by weakening it the load regulator eases the load on the engine.' },
  armature: { name: 'Armature and commutator', system: S.electrical, description: 'Turns with the output shaft of the engine. The current made in its winding leaves through the commutator, a drum of copper bars.' },
  brushes: { name: 'Brushes', system: S.electrical, description: 'Blocks of carbon that rub on the commutator and take the current off it.' },
  terminals: { name: 'Terminal box', system: S.electrical, description: 'Where the cables to the load and from the batteries are connected.' },
  busCable: { name: 'Load cables', system: S.electrical, description: 'From the generator to the bank of resistors.' },
  motorCable: { name: 'Motor cables', system: S.electrical, description: 'From the generator to the traction motor. In the locomotive the two generators together feed six motors.' },
  loadBank: { name: 'Load bank', system: S.bench, description: 'A cabinet of resistors. It turns all the generator gives into heat, so that the engine can be run at full power without a train.' },
  grid: { name: 'Resistor ribbon', system: S.bench, description: 'Steel ribbon, heated by the current and cooled by the fan above it.' },
  gridFan: { name: 'Load bank fan', system: S.bench, description: 'Draws air up through the resistors. It runs on a little of the generator’s own power.' },
  battery: { name: 'Batteries', system: S.electrical, description: 'Forty-eight cells, 96 volts. Turning the engine takes well over a thousand amperes for a second or two.' },
  cable: { name: 'Starting cables', system: S.electrical, description: 'From the batteries to the main generator, which is also the starting motor.' },

  // ── train ──
  wheelset: { name: 'Driven axle', system: S.train, description: 'One of the six axles of a Class 55 locomotive, held just clear of the rails so that it can turn on the bench. It turns as fast as it would under the train.' },
  motor: { name: 'Traction motor', system: S.train, description: 'It rests on the axle with one side and on the frame of the bogie with the other. At a stand it takes a large current at a low voltage and pulls hardest; as it speeds up it needs more and more volts for less and less current, until the generators give no more and its field has to be weakened.' },
  motorGear: { name: 'Traction gears', system: S.train, description: '21 teeth on the motor, 59 on the axle. A gearing for speed: a hundred miles an hour, all day.' },
  rails: { name: 'Rails and trestles', system: S.bench, description: 'Standard gauge. The trestles carry the axle.' },

  // ── bench ──
  skid: { name: 'Skid', system: S.bench, description: 'Engine and generator stand on one frame, as they did in the locomotive, and could be lifted out and changed together in a few hours.' },
  figure: { name: 'Someone 1.75 m tall', system: S.bench, description: 'To show how large, or how small, 1650 horsepower are. The engine is about as tall as the person.' },
};
