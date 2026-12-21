import type { PartText } from '../shared/rigkit';

/**
 * What the operator is told about each part of the marine diesel when pointing
 * at it. Kept apart from the 3D code so the text can be read and edited as text.
 */

const S = {
  structure: 'Structure',
  running: 'Running gear',
  cylinder: 'Cylinder',
  valve: 'Exhaust valve gear',
  fuel: 'Fuel system',
  air: 'Scavenge air',
  exhaust: 'Exhaust',
  start: 'Starting air',
  oil: 'Lubrication',
  cooling: 'Cooling',
  shaft: 'Shafting and propeller',
  room: 'Engine room',
};

export const PART_TEXT: Record<string, PartText> = {
  // ── structure ──
  bedplate: {
    name: 'Bedplate',
    system: S.structure,
    description:
      'A trough of welded steel plate, bolted to the ship, in which the crankshaft lies. A girder crosses it between every two cranks and carries a main bearing. The oil that has done its work in the engine rains down into it and drains away to a tank underneath.',
  },
  mainBearing: {
    name: 'Main bearing',
    system: S.oil,
    description: 'Shells lined with white metal in which a journal 600 mm across floats on oil. At two turns a second there is barely enough speed to drag the oil in, which is why it is pumped in under pressure before the engine is ever turned.',
  },
  frameBox: {
    name: 'Frame box',
    system: S.structure,
    description:
      'The tall welded casing between the bedplate and the cylinders. It has no cylinders in it: only the connecting rods swinging and the crossheads going up and down. Long bolts through it from top to bottom tie the cylinder frame to the bedplate, so that the firing pressure pulls on the bolts and not on the welds.',
  },
  guide: {
    name: 'Crosshead guide',
    system: S.running,
    description: 'The rails the shoes of a crosshead slide between, fixed to the plates that cross the frame box. They take the sideways push of the connecting rod, so that none of it reaches the piston.',
  },
  chainCase: {
    name: 'Chain case',
    system: S.structure,
    description: 'Encloses the chain drive of the camshaft at the aft end of the engine, where the twisting of the crankshaft is least.',
  },
  cylinderFrame: {
    name: 'Cylinder frame',
    system: S.structure,
    description:
      'One iron casting for all six cylinders. Round the foot of each liner it forms a room, the scavenge box, open on one side to the scavenge air receiver. The floor of that room is the boundary between the clean air above and the oily crankcase below.',
  },
  stuffingBox: {
    name: 'Piston rod stuffing box',
    system: S.cylinder,
    description:
      'Rings pressed against the piston rod where it passes through the floor of the scavenge box. The upper ones keep the scavenge air and the dirt from the cylinder out of the crankcase; the lower ones scrape the crankcase oil off the rod. It is what lets this engine burn the cheapest fuel without spoiling its oil.',
  },
  gallery: {
    name: 'Gallery',
    system: S.room,
    description: 'A walkway along the engine at the height of the camshaft, from which the fuel pumps are reached. There are two more above it on a real engine.',
  },
  tankTop: {
    name: 'Tank top',
    system: S.room,
    description: 'The floor of the engine room: the top of the double bottom of the ship. The engine is bolted down to it, and in the tanks beneath it are the oil that drains from the bedplate and part of the fuel.',
  },
  figure: {
    name: 'Engineer',
    system: S.room,
    description: 'For scale: 1.75 m tall. The engine stands ten metres from the tank top to the top of the exhaust valves.',
  },

  // ── running gear ──
  crankshaft: {
    name: 'Crankshaft',
    system: S.running,
    description:
      'Too big to forge in one piece: each crank is a pin and two webs, shrunk on to the journals between them. Six cranks at sixty degrees, one metre from the centre, so that every piston travels two metres. It turns at the speed of the propeller, because it is bolted straight to it.',
  },
  rod: {
    name: 'Connecting rod',
    system: S.running,
    description: 'Joins the crosshead to the crank pin. Its top end is forked, to hold the crosshead pin on both sides of the piston rod. It only ever pushes: a two-stroke fires on every turn, so the load never reverses and the bearings never get a moment to draw in fresh oil by themselves.',
  },
  crosshead: {
    name: 'Crosshead',
    system: S.running,
    description:
      'The joint between the piston rod, which only goes straight up and down, and the connecting rod, which swings. Its two shoes slide in the guides and take the side thrust. Because the piston rod runs dead straight it can pass through a seal, and the stroke can be as long as the designer likes: here four times the bore.',
  },
  pistonRod: {
    name: 'Piston rod',
    system: S.running,
    description: 'Three and a half metres of forged steel between the piston and the crosshead. Oil goes up through it to cool the inside of the piston crown and comes back down the same way.',
  },
  piston: {
    name: 'Piston',
    system: S.cylinder,
    description:
      'A crown of heat-resisting steel half a metre across, carrying four rings, cooled from inside by oil. It has no skirt to speak of: it does not have to guide itself, the crosshead does that. On the way down it uncovers the scavenge ports with its top edge, so the piston is also the air valve of the engine.',
  },

  // ── cylinder ──
  liner: {
    name: 'Cylinder liner',
    system: S.cylinder,
    description:
      'A thick tube of cast iron, held between the cylinder frame and the cover. Near its foot is a ring of sixteen ports. They are cut on a slant, so the air comes in turning and climbs the cylinder as a spiral, pushing the burned gas out ahead of it through the valve at the top: scavenging in one direction, from bottom to top.',
  },
  jacket: {
    name: 'Cooling jacket',
    system: S.cooling,
    description: 'Fresh water round the upper part of the liner, where the fire is. The lower part has none: it is swept by cool scavenge air on every turn.',
  },
  coolant: {
    name: 'Jacket water',
    system: S.cooling,
    description: 'Fresh water, treated against rust, kept at about 80 °C. Colder, the acids from the sulphur in the fuel would condense on the liner and eat it.',
  },
  cover: {
    name: 'Cylinder cover',
    system: S.cylinder,
    description: 'A steel forging that closes the cylinder and stands two hundred bar of firing pressure. The exhaust valve sits in the middle of it; two fuel valves and the starting air valve lean in round it.',
  },
  studs: {
    name: 'Cover studs',
    system: S.cylinder,
    description: 'Eight studs hold each cover down. They are not tightened with a spanner but stretched with oil pressure, the nuts run down by hand, and let go.',
  },

  // ── exhaust valve gear ──
  exhaustValve: {
    name: 'Exhaust valve',
    system: S.valve,
    description:
      'One valve for each cylinder, 270 mm across, in the middle of the cover. Nothing mechanical touches it: oil pushes it open and compressed air pushes it shut. It opens a little before the piston uncovers the ports, so the cylinder has blown down by the time the air comes in, and it shuts a little after they are covered again.',
  },
  valveHousing: {
    name: 'Exhaust valve housing',
    system: S.valve,
    description: 'Carries the valve spindle and its seat, and leads the gas out sideways to the exhaust receiver. The whole thing lifts out of the cover in one piece when the valve needs grinding.',
  },
  valveActuator: {
    name: 'Air spring and oil cylinder',
    system: S.valve,
    description:
      'On top of the spindle. The lower, wider cylinder holds compressed air under a piston fixed to the spindle: the spring that closes the valve, which cannot break or tire. The narrow cylinder above it takes the oil from the pump on the camshaft, which pushes the spindle down.',
  },
  exhaustPump: {
    name: 'Exhaust valve pump',
    system: S.valve,
    description: 'A plunger lifted by a cam. The oil it displaces goes up a pipe to the top of the exhaust valve and opens it: a push rod made of oil, six metres long with two bends in it.',
  },
  hydraulicPipe: {
    name: 'Hydraulic pipe',
    system: S.valve,
    description: 'Carries the oil from the pump on the camshaft to the cylinder on top of the exhaust valve.',
  },
  camshaft: {
    name: 'Camshaft',
    system: S.valve,
    description:
      'Turns once for every turn of the crankshaft, since every turn is a full cycle. For each cylinder it carries two cams: one for the exhaust valve, fixed on the shaft, and one for the fuel pump, which can be turned on it.',
  },
  fuelCam: {
    name: 'Fuel cam',
    system: S.fuel,
    description:
      'Lifts the plunger of a fuel pump as the piston reaches the top. Its two flanks are alike, and to reverse the engine all six are turned a third of a turn on the shaft, so that the other flank comes round at the right moment when the shaft turns backwards.',
  },
  follower: {
    name: 'Cam follower',
    system: S.valve,
    description: 'A roller in a guide, riding on its cam and lifting the plunger above it.',
  },
  camBox: {
    name: 'Camshaft housing',
    system: S.valve,
    description: 'Along the side of the cylinder frame. The cams run in an oil bath inside it; the fuel pumps and the pumps of the exhaust valves stand in a row on top.',
  },
  chain: {
    name: 'Chain drive',
    system: S.valve,
    description: 'A roller chain from the crankshaft up to the camshaft, with wheels of the same size: one turn for one turn. Each link is 140 mm long.',
  },

  // ── fuel ──
  fuelPump: {
    name: 'Fuel pump',
    system: S.fuel,
    description:
      'One for each cylinder. A plunger lifted by a cam forces the fuel out at several hundred bar. The plunger has a slanting edge cut in it: turning it changes how much of its stroke is used, and that is how the governor sets the fuel.',
  },
  fuelPipe: {
    name: 'High-pressure fuel pipe',
    system: S.fuel,
    description: 'From a pump to the two fuel valves of its cylinder. Thick-walled, and on a ship sheathed in a second pipe, so that a leak cannot spray fuel on the hot exhaust.',
  },
  fuelValve: {
    name: 'Fuel valve',
    system: S.fuel,
    description:
      'A needle held shut by a spring, lifted by the pressure from the pump. There are two in each cover, at opposite sides, because the middle is taken by the exhaust valve. Each sprays across the swirling air, and the swirl carries the fuel round.',
  },
  fuelMain: {
    name: 'Fuel main',
    system: S.fuel,
    description: 'Fuel at 8 bar along the row of pumps. It is kept moving round all the time, far more than is burned, so that it stays hot and thin right up to the pumps.',
  },
  rackShaft: {
    name: 'Regulating shaft',
    system: S.fuel,
    description: 'Runs the length of the engine and, by a lever at each pump, turns all six plungers together. Its position is the fuel index: the one thing the governor moves.',
  },
  governor: {
    name: 'Governor',
    system: S.fuel,
    description:
      'Holds the shaft speed the bridge has asked for by moving the regulating shaft. It will not give more fuel than the shaft may carry at the present speed, nor more than the air in the cylinders can burn: the two limiters. In a seaway, when the propeller comes out of the water, it is what stops the engine from racing.',
  },
  fuelUnit: {
    name: 'Fuel supply unit',
    system: S.fuel,
    description: 'Pumps, a heater and filters. Heavy fuel is as thick as tar when cold; it is heated to well over 100 °C to make it thin enough to spray, and kept under pressure so that it does not boil.',
  },
  fuelSupply: {
    name: 'Fuel supply pipe',
    system: S.fuel,
    description: 'From the supply unit up to the fuel main on the engine.',
  },

  // ── scavenge air ──
  airFilter: {
    name: 'Air filter and silencer',
    system: S.air,
    description: 'The turbocharger breathes the air of the engine room through it. Baffles inside take the edge off the whine of the compressor.',
  },
  compressor: {
    name: 'Compressor',
    system: S.air,
    description: 'A wheel that flings the air outward and delivers it at up to two and a half bar above the atmosphere, and well over 100 °C from the squeezing.',
  },
  turboBearing: {
    name: 'Turbocharger bearing housing',
    system: S.air,
    description: 'Carries the shaft between the turbine wheel and the compressor wheel, in oil.',
  },
  turboRotor: {
    name: 'Turbocharger rotor',
    system: S.air,
    description:
      'Turbine wheel and compressor wheel on one shaft, joined to the engine by nothing but gas. It turns a hundred times as fast as the crankshaft. Because it lives off the exhaust it answers slowly: ask the engine for more and the air arrives some seconds after the fuel could.',
  },
  airCooler: {
    name: 'Scavenge air cooler',
    system: S.air,
    description: 'Finned tubes with sea water in them. Cooling the compressed air from 150 °C to 40 °C packs a third more of it into every cylinder.',
  },
  blower: {
    name: 'Auxiliary blower',
    system: S.air,
    description:
      'Two electric fans in the scavenge air path. A two-stroke cannot draw its own air: something must push it through. At sea the turbocharger does; at starting and at low power there is not enough exhaust to drive it, and these take over. Above about 0.65 bar of scavenge pressure they stop.',
  },
  scavengeReceiver: {
    name: 'Scavenge air receiver',
    system: S.air,
    description: 'A drum the length of the engine, holding enough air that one cylinder taking a gulp does not starve the next. A short duct leads to the scavenge box of each cylinder.',
  },

  // ── exhaust ──
  exhaustBranch: {
    name: 'Exhaust branch',
    system: S.exhaust,
    description: 'From one exhaust valve to the receiver. A thermometer in each is the plainest view into its cylinder: too hot, too cold or different from its neighbours all mean something.',
  },
  exhaustReceiver: {
    name: 'Exhaust receiver',
    system: S.exhaust,
    description: 'Six cylinders blow into it in turn; one steady stream leaves it for the turbine. The turbine runs best on a constant pressure, and this drum is what makes it constant.',
  },
  turbine: {
    name: 'Turbine',
    system: S.exhaust,
    description: 'The gas passes a ring of fixed blades and then the wheel, giving up more than a hundred degrees. That is all the power the compressor on the other end of the shaft needs.',
  },
  uptake: {
    name: 'Uptake',
    system: S.exhaust,
    description: 'To the funnel. On a ship the gas first passes a boiler that makes steam from the heat still left in it. What shows at the top tells how the engine is burning: nothing, black smoke for want of air, white for fuel that did not light.',
  },

  // ── starting air ──
  airBottle: {
    name: 'Starting air bottle',
    system: S.start,
    description: 'Air at 30 bar. An engine this size cannot be cranked: it is started by letting this air into the cylinders. The rules ask for enough in the bottles for twelve starts without recharging, because a ship manoeuvring in port starts and stops her engine again and again.',
  },
  airCompressor: {
    name: 'Starting air compressor',
    system: S.start,
    description: 'Refills the bottles: it cuts in at 25 bar and stops at 30.',
  },
  airPipe: {
    name: 'Starting air pipe',
    system: S.start,
    description: 'From the bottles to the main starting valve and on to the engine.',
  },
  airValve: {
    name: 'Main starting valve',
    system: S.start,
    description: 'The stop valve between the bottles and the engine. It is kept shut whenever nobody means to start, and the turning gear locks it shut while it is engaged.',
  },
  startAirMain: {
    name: 'Starting air main',
    system: S.start,
    description: 'Along the cylinder covers, with a branch to each starting valve.',
  },
  startValve: {
    name: 'Starting air valve',
    system: S.start,
    description:
      'Opens while its piston is on the way down, and lets 30 bar air push it. With six cylinders there is always at least one in the right place, so the engine starts from wherever it stopped. Given to an engine that is still turning the other way, the same air acts as a brake.',
  },
  distributor: {
    name: 'Starting air distributor',
    system: S.start,
    description: 'On the end of the camshaft. It sends a signal to each starting valve in turn, at the right part of the stroke for the direction the engine is to run in.',
  },
  turningGear: {
    name: 'Turning gear',
    system: S.start,
    description: 'An electric motor with a pinion that slides into the teeth of the turning wheel. It turns the engine once in about ten minutes, for work inside it and to check before a start that nothing is in the way. While it is engaged the starting air is blocked.',
  },
  turningWheel: {
    name: 'Turning wheel',
    system: S.shaft,
    description: 'A toothed wheel on the shaft, for the turning gear. It also adds a little to the flywheel effect, of which six cylinders at two turns a second need some.',
  },

  // ── lubrication ──
  oilPump: {
    name: 'Lubricating oil pump',
    system: S.oil,
    description: 'Electric, and independent of the engine: it must run before the engine turns and for a while after it has stopped. The same oil cools the pistons from inside.',
  },
  oilFilter: {
    name: 'Oil filter',
    system: S.oil,
    description: 'Takes out what would score the bearings.',
  },
  oilCooler: {
    name: 'Oil cooler',
    system: S.oil,
    description: 'Tubes with sea water in them. A valve lets more or less of the oil through it to hold about 45 °C.',
  },
  oilPipe: {
    name: 'Oil main',
    system: S.oil,
    description: 'From the pump through the cooler and the filter, then along the engine with a branch to every main bearing. More goes up to the crossheads, and through the piston rods to the pistons.',
  },

  // ── cooling ──
  waterPump: {
    name: 'Jacket water pump',
    system: S.cooling,
    description: 'Sends the fresh water round the jackets and covers of all six cylinders.',
  },
  waterCooler: {
    name: 'Jacket water cooler',
    system: S.cooling,
    description: 'A stack of thin plates with jacket water on one side of each and sea water on the other. A valve sends only as much water through it as is needed to keep the jackets at 80 °C.',
  },
  preheater: {
    name: 'Jacket water preheater',
    system: S.cooling,
    description: 'Keeps the stopped engine at about 60 °C. Iron this thick cracks if it is heated on one side only, and cold liners wear fast, so the engine is warmed through before it is started.',
  },
  waterPipe: {
    name: 'Jacket water pipe',
    system: S.cooling,
    description: 'Between the engine and the pump, cooler and preheater on the tank top.',
  },
  waterRailIn: {
    name: 'Jacket water inlet',
    system: S.cooling,
    description: 'Along the engine, with a branch into the bottom of each jacket.',
  },
  waterRailOut: {
    name: 'Jacket water outlet',
    system: S.cooling,
    description: 'Collects the water as it leaves the top of each cylinder, after the jacket and the cover.',
  },

  // ── shafting and propeller ──
  thrustShaft: {
    name: 'Thrust shaft',
    system: S.shaft,
    description: 'The last length of shaft in the engine, with a collar forged on it. Everything the propeller does to the ship, it does through this collar.',
  },
  thrustBearing: {
    name: 'Thrust bearing',
    system: S.shaft,
    description:
      'Built into the aft end of the bedplate. Pads on each side of the collar carry the push of the propeller into the hull, ahead on one side and astern on the other: a hundred tonnes at sea speed, on a film of oil thinner than a hair.',
  },
  propellerShaft: {
    name: 'Propeller shaft',
    system: S.shaft,
    description: 'On a ship it is thirty metres long or more, in several lengths, each in its own bearing. No clutch and no gearbox: the propeller turns whenever the engine does, and as fast.',
  },
  sternBearing: {
    name: 'Stern tube bearing',
    system: S.shaft,
    description: 'Carries the shaft where it passes out through the hull, and the weight of the propeller hanging on the end of it.',
  },
  propeller: {
    name: 'Propeller',
    system: S.shaft,
    description:
      'Four fixed blades, 5.6 m across. A big, slow propeller wastes less than a small, fast one, and that is the whole reason for the long stroke and the low speed of the engine. Its blades cannot be turned: to go astern the engine itself is stopped and started the other way.',
  },
};
