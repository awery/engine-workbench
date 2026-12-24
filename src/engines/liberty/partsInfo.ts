import type { PartText } from '../shared/rigkit';

/** What the operator is told about each part when pointing at it. */

const CYL = 'Cylinders';
const STEAM = 'Steam circuit';
const GEAR = 'Valve gear';
const RUN = 'Running gear';
const FRAME = 'Frame';
const COND = 'Condenser and pumps';
const SHIP = 'Shafting and ship';
const STATION = 'Starting platform';

export const PART_TEXT: Record<string, PartText> = {
  // ── cylinders ──
  cylinderHP: { name: 'High pressure cylinder', system: CYL, description: 'The smallest of the three, 24½ inches across (622 mm). It takes the steam as it comes from the boilers, at 15 bar. The round chest before it holds a piston valve: a flat one would be pressed on its face with a force of many tonnes.' },
  cylinderMP: { name: 'Medium pressure cylinder', system: CYL, description: '37 inches across (940 mm): more than twice the area of the first. It works with what the HP cylinder lets go, at 4 to 5 bar. The steam comes to it along wide ducts in the flanks of the castings, not through pipes.' },
  cylinderLP: { name: 'Low pressure cylinder', system: CYL, description: '70 inches across (1.78 m), eight times the area of the first. The steam that comes in is hardly above the pressure of the air, and yet it does as much work here as in the small cylinder, because the condenser pulls on the other side of the piston.' },
  covers: { name: 'Cylinder covers', system: CYL, description: 'Dished castings with a boss in the middle that leaves room for the nut on the piston. The pistons come within a finger’s breadth of them at each stroke.' },
  chestCovers: { name: 'Valve chest covers', system: CYL, description: 'Lift them off and the valves can be seen and set. In the caps on top, the ends of the long rods of the flat valves are guided.' },
  glands: { name: 'Stuffing boxes', system: CYL, description: 'Rings of packing round each rod where it leaves its cylinder. They keep the steam in, and at the LP cylinder they keep the air out, which is harder: air that gets in here spoils the vacuum.' },
  relief: { name: 'Relief valves', system: CYL, description: 'Held shut by springs. Water in a cylinder cannot be squeezed: caught between piston and cover it lifts these valves, with a bang that everybody in the engine room knows. Without them the cover would go.' },
  piston: { name: 'Piston', system: CYL, description: 'A flat box of cast iron on a cone at the end of its rod. Steam pushes it both ways: down for one half of the turn, up for the other. The travel is 48 inches, 1.22 m.' },
  pistonRod: { name: 'Piston rod', system: CYL, description: 'Steel, 172 mm thick. All three are alike, though their pistons are not, so that one spare fits everywhere.' },
  lagging: { name: 'Lagging', system: CYL, description: 'One white coat round all three cylinders: blocks of magnesia under sheet iron. Heat that leaves through the iron is steam that turns to water inside.' },

  // ── steam ──
  steamPipe: { name: 'Main steam pipe', system: STEAM, description: 'Brings the steam of both boilers, a little superheated, at 220 psi and some 230 °C.' },
  stopValve: { name: 'Main stop valve', system: STEAM, description: 'Shuts the engine off from the boilers. Opened slowly before the engine is warmed through, and shut when it is finished with.' },
  throttle: { name: 'Throttle valve', system: STEAM, description: 'All the steam of the engine goes through here. In harbour the engineer drives the ship with this valve and the reversing gear. At sea it is wide open, and the links set the power.' },
  bypass: { name: 'Bypass', system: STEAM, description: 'Two thin pipes that take live steam past the HP cylinder, straight to the chests of the other two. Used to warm them; and to start, when the HP piston stands where it cannot push.' },
  drains: { name: 'Drain cocks and pipes', system: STEAM, description: 'Let the water out of the cylinders while the iron is cold. Open for warming through and for the first turns.' },
  exhaustPipe: { name: 'Exhaust pipe', system: STEAM, description: 'Leads the steam from the LP cylinder to the condenser. It is 80 cm wide, for the steam in it takes up some eighty times the room it had in the main steam pipe.' },

  // ── valve gear ──
  valvePiston: { name: 'HP piston valve', system: GEAR, description: 'Two short pistons on one rod with the live steam between them, so that it pushes equally up and down. They uncover rings of ports at each end of the chest: inward for steam, outward to let it go.' },
  valveSlide: { name: 'Slide valve', system: GEAR, description: 'A flat box that slides on a face with three openings. Its ends let steam in at the top and bottom of the cylinder in turn, and the hollow in it joins the other end to the way out. A ring at its back keeps the steam from pressing it too hard on its face.' },
  valveRod: { name: 'Valve rod', system: GEAR, description: 'Hangs in the middle of its link and takes what movement it finds there up to the valve.' },
  eccentrics: { name: 'Eccentrics', system: GEAR, description: 'Discs set off the middle of the shaft: cranks with a throw of 83 mm. There are two for each valve, one placed for going ahead and one for astern.' },
  eccentricRods: { name: 'Eccentric rods', system: GEAR, description: 'Carry the movement of the two eccentrics up to the ends of the link. The rod for ahead goes to the starboard end.' },
  link: { name: 'Stephenson link', system: GEAR, description: 'Two curved bars with a block between them. Pull the link across until the ahead rod is under the valve rod and the engine runs ahead; push it the other way and it runs astern. Between the two, the valve moves less and shuts off the steam earlier.' },
  dragLinks: { name: 'Drag links', system: GEAR, description: 'Pull each link across from the reverse shaft.' },
  reverseShaft: { name: 'Reverse shaft', system: GEAR, description: 'One shaft along the back of the engine moves all three links together. In the end of each arm the pin sits in a slot with a screw: with it the engineer shortens the admission of one cylinder by itself, and so shares the work between them.' },
  reversingEngine: { name: 'Reversing engine', system: GEAR, description: 'A small steam engine turns a worm, and the worm a wheel with a crank pin that pulls the reverse shaft over. It can go on round for ever and cannot be driven too far. Without steam there is the hand wheel, and a great many turns of it.' },

  // ── running gear ──
  crosshead: { name: 'Crosshead', system: RUN, description: 'Joins the piston rod, which only goes up and down, to the connecting rod, which swings. Its shoe slides on the back column and takes the sideways push. The pins of the LP crosshead are longer: they work the pumps.' },
  connectingRod: { name: 'Connecting rod', system: RUN, description: 'Forged steel, eight feet between its pins. Forked at the top, to go round the crosshead. The oilers feel its big end with the flat of the hand as it comes round, 76 times a minute, to know if it is running hot.' },
  bigEnd: { name: 'Crank pin bearing', system: RUN, description: 'Bronze lined with white metal, in two halves held by two bolts. It gets its oil drop by drop from the boxes above. If it runs dry the white metal melts at some 240 °C.' },
  crankshaft: { name: 'Crankshaft', system: RUN, description: 'Built up of round pieces shrunk into flat webs. The three cranks stand at 120 degrees, so that the turning force never falls to nothing. The high pressure crank passes the top first, then the low pressure one, then the medium.' },
  turningWheel: { name: 'Turning wheel', system: RUN, description: 'A worm wheel bolted to the end of the shaft, by which the whole engine can be turned over slowly. There is no flywheel: the propeller and the ship are flywheel enough.' },
  turningEngine: { name: 'Turning engine', system: RUN, description: 'A small steam engine with a worm that is swung into the big wheel. It takes some ten minutes for one turn. For warming through, and for every repair.' },

  // ── frame ──
  columns: { name: 'Columns', system: FRAME, description: 'Hollow iron castings, three in front and three behind, that hold the cylinders nearly four metres above the crankshaft. Steam above a piston pulls on them, steam below it pushes: twice each turn, for years.' },
  guide: { name: 'Crosshead guide', system: FRAME, description: 'The bright face on the back column that the crosshead’s shoe runs on. It is hollow, and sea water runs through it. Running ahead, the shoe leans on this face; running astern, on the two bars in front.' },
  bedplate: { name: 'Bedplate', system: FRAME, description: 'Three hollow castings bolted end to end: a girder along each side and one across under every bearing. Bolted through chocks to the tank top of the ship.' },
  mainBearings: { name: 'Main bearings', system: FRAME, description: 'Six of them carry the crankshaft. White metal in steel shells, oiled by hand and cooled by sea water that runs through the caps.' },
  brackets: { name: 'Brackets', system: FRAME, description: 'Bushes that guide the valve rods, and the bearings of the reverse shaft.' },

  // ── condenser and pumps ──
  condenser: { name: 'Main condenser', system: COND, description: 'Steam comes in at the top, meets tubes full of cold sea water and falls down as rain. A kilogram of it filled eleven cubic metres and now fills one litre: that leaves a vacuum of 26 inches of mercury, and gives the engine almost a third of its power.' },
  condenserTubes: { name: 'Condenser tubes', system: COND, description: 'Thin brass tubes with the sea inside and the steam outside. Only some of them are drawn. One that leaks lets salt into the boilers’ feed water.' },
  waterBoxes: { name: 'Water boxes', system: COND, description: 'The sea comes in at the bottom of the forward box, goes through the lower tubes, turns round in the after box and comes back through the upper ones.' },
  airPump: { name: 'Air pump', system: COND, description: 'An Edwards pump, worked from the LP crosshead: a cone without valves dips into the water at the bottom and splashes it up through ports in the wall, and the air with it. It works only when the engine turns, and so does the vacuum.' },
  bilgePumps: { name: 'Bilge pumps', system: COND, description: 'A plunger on each side of the air pump, on the same beams. They keep the ship’s bottom dry as long as she is under way.' },
  beam: { name: 'Pump beams', system: COND, description: 'A pair of levers rocking on the back column. Their long arms hang from the LP crosshead, the short ones work the pumps.' },
  pumpPipes: { name: 'Condensate pipes', system: COND, description: 'From the bottom of the condenser to the air pump, and from there back to the boilers. The same fresh water goes round and round.' },
  circulatingPump: { name: 'Circulating pump', system: COND, description: 'A centrifugal pump with a small steam engine of its own. It sends some 800 tonnes of sea water an hour through the condenser, seventy times as much as the steam it turns back into water.' },
  seaPipes: { name: 'Sea water pipes', system: COND, description: 'In through the bottom of the ship, through pump and condenser, and out again over the side a few degrees warmer.' },

  // ── shafting and ship ──
  thrustBlock: { name: 'Thrust block', system: SHIP, description: 'Here the engine pushes the ship. A collar on the shaft leans on a ring of shoes that can tilt a little, and each floats on a wedge of oil. Named after Albert Kingsbury. It is bolted to the ship, not to the engine.' },
  tailShaft: { name: 'Shafting', system: SHIP, description: 'The engine stands amidships, so in the ship there are some forty metres more of this, in a tunnel under the after holds.' },
  stern: { name: 'Stern tube', system: SHIP, description: 'Where the shaft leaves the ship. Lined with strips of lignum vitae, a wood so hard and oily that sea water is all it needs for lubrication.' },
  propeller: { name: 'Propeller', system: SHIP, description: 'Four blades of bronze, 18 ft 6 in across (5.64 m), with a pitch of 16 ft (4.88 m). In a heavy sea it comes out of the water, and then nothing but the engineer’s hand on the throttle holds the engine back.' },
  doubleBottom: { name: 'Double bottom', system: SHIP, description: 'A slice of the ship: her bottom, and the tank top over it, with tanks for fuel and water between.' },

  // ── starting platform ──
  throttleGear: { name: 'Throttle hand wheel', system: STATION, description: 'Turns the throttle valve above through a long rod. In heavy weather somebody stands here for the whole watch, and shuts it whenever the stern lifts.' },
  reversingLever: { name: 'Reversing lever', system: STATION, description: 'Lets steam into the reversing engine.' },
  telegraph: { name: 'Engine telegraph', system: STATION, description: 'The bridge turns its own handle, this one’s pointer follows and a bell rings. The engineer answers by moving the handle to the same place, and then does what it says.' },
  gauges: { name: 'Gauge board', system: STATION, description: 'From forward to aft: boiler pressure, HP chest, the receivers of the medium and the low pressure cylinder, and the vacuum.' },
  oilers: { name: 'Oil boxes', system: STATION, description: 'Filled by hand each watch. From them thin pipes with wicks lead to guides, crossheads and bearings: there is no oil pump on this engine.' },
  platform: { name: 'Floor plates', system: STATION, description: 'The place the engine is worked from, on its starboard side.' },
  figure: { name: 'Engineer', system: STATION, description: 'For scale. The engine weighs 137 tonnes, and from the tank top to the covers it is as high as a house of two storeys. On watch there were an engineer, an oiler and a fireman.' },
};
