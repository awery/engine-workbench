import type { PartText } from '../shared/rigkit';

/** What the operator is told about each part when pointing at it. */

const BOILER = 'Boiler';
const FIRE = 'Fire';
const SMOKE = 'Smokebox';
const STEAM = 'Steam circuit';
const CYL = 'Cylinders';
const GEAR = 'Valve gear';
const RUN = 'Running gear';
const FEED = 'Feed water';
const FRAME = 'Frame';
const CAB = 'Cab';
const PLANT = 'Testing plant';

export const PART_TEXT: Record<string, PartText> = {
  // ── boiler ──
  barrel: { name: 'Boiler barrel', system: BOILER, description: 'Rolled steel plate 18 mm thick, wider toward the firebox where most of the steam rises. It holds water and steam at 15 bar and some 200 °C. What is stored in that hot water is what lets the engine pull harder, for a while, than the fire can make steam.' },
  lagging: { name: 'Boiler clothing', system: BOILER, description: 'Mats of insulation under thin painted sheet, held by bands. The green sheet that everybody knows is not the boiler, only its coat.' },
  fireboxShell: { name: 'Firebox wrapper', system: BOILER, description: 'The outer box round the fire: steel sides that spread to the width of the grate, wider than the frames. Between it and the copper box inside stand some 10 cm of boiling water, on all sides and above.' },
  innerFirebox: { name: 'Inner firebox and combustion chamber', system: BOILER, description: 'A box of copper with the fire in it and water all round. It is a twelfth of the heating surface and takes up over a third of the heat, straight from the glow of the flames. In front it runs on into the barrel as a chamber in which the gas finishes burning before it meets the tubes.' },
  foundation: { name: 'Foundation ring', system: BOILER, description: 'A square steel ring that closes the water space round the grate, and the sleeve that does the same round the fire hole.' },
  sideStays: { name: 'Firebox stays', system: BOILER, description: 'Flat plates cannot hold 15 bar: every square metre is pushed with 150 tonnes. Hundreds of threaded copper bolts, a hand’s breadth apart, tie the inner box to the outer.' },
  crownStays: { name: 'Crown stays', system: BOILER, description: 'Long steel bolts that hang the flat roof of the copper firebox from the round roof of the outer one.' },
  tubes: { name: 'Small tubes', system: BOILER, description: '121 tubes of 57 mm, 5.8 m long, with the water outside and the hot gas inside. The gas passes through in a tenth of a second and comes out a thousand degrees cooler.' },
  flues: { name: 'Superheater flues', system: BOILER, description: '43 large tubes of 133 mm. They carry gas like the small ones and leave room inside for the superheater’s elements.' },
  tubePlates: { name: 'Tube plate', system: BOILER, description: 'The tubes end in this plate, expanded tight into their holes. The one at the front closes the barrel toward the smokebox; the one at the back stands at the end of the combustion chamber, with fire on one side and water on the other.' },
  plugs: { name: 'Fusible plugs', system: BOILER, description: 'Bronze plugs filled with lead in the roof of the firebox. Covered by water they stay cool. If the water sinks below the roof the lead melts, and steam blows down into the fire: a warning, and with luck the end of the fire before the copper gives way.' },
  dome: { name: 'Dome', system: BOILER, description: 'The highest point of the boiler, and so the place with the driest steam. The regulator stands inside.' },
  safetyValves: { name: 'Safety valves', system: BOILER, description: 'Two pop valves set at 220 psi. When the pressure lifts one a little, the steam gets under a wider lip and throws it wide open: it stays open until the pressure has dropped by a few pounds.' },
  whistle: { name: 'Whistle', system: BOILER, description: 'Steam leaves through a ring-shaped slit and strikes the sharp edge of the bell above it. The length of the bell sets the note.' },
  water: { name: 'Boiler water', system: BOILER, description: 'Some eight tonnes of it, at boiling point under pressure. Not quite two of them lie between the top and the bottom of the glass.' },

  // ── fire ──
  grate: { name: 'Grate', system: FIRE, description: 'Bars of cast iron with gaps between them: 3.8 square metres, as much as one man can keep covered with a shovel. The fire on it is as thick as the length of a forearm.' },
  fireBed: { name: 'Fire bed', system: FIRE, description: 'Glowing coke, with fresh coal on top. Fresh coal gives off a third of its heat as gas, which burns above the bed if it finds air there, and leaves as black smoke if it does not.' },
  arch: { name: 'Brick arch', system: FIRE, description: 'Fire brick across the front of the firebox. The gas cannot go straight to the tubes: it has to turn back and round the rear edge, and gets time to burn. The brick glows and lights whatever has not.' },
  ashpan: { name: 'Ashpan', system: FIRE, description: 'Catches the ash that falls through the bars, and leads the air to them. The axle of the carrying wheels passes under its hump.' },
  damper: { name: 'Damper', system: FIRE, description: 'A flap that lets air into the ashpan. Shut, it puts the fire to sleep.' },
  fireDoor: { name: 'Fire hole door', system: FIRE, description: 'Two halves that slide apart. A little open, it lets air in above the fire to burn the gas of fresh coal; wide open for long, it only cools the tubes.' },

  // ── smokebox ──
  smokebox: { name: 'Smokebox', system: SMOKE, description: 'An airtight drum at the end of the tubes. The exhaust steam makes a partial vacuum in it, and that alone draws the air through the fire. A door that leaks here costs the engine its steam.' },
  smokeboxDoor: { name: 'Smokebox door', system: SMOKE, description: 'Pulled shut against its ring by a screw in the middle. Behind it the ash that was carried through the tubes has to be shovelled out at the end of the day.' },
  saddle: { name: 'Smokebox saddle', system: FRAME, description: 'Carries the front of the boiler on the frames, bolted to the inside cylinder. The boiler is fixed only here: it grows by more than a centimetre when it is hot, and slides at its other end.' },
  blastPipe: { name: 'Blast pipe', system: SMOKE, description: 'All three cylinders exhaust through these two nozzles. The harder the engine works, the more steam rushes out, the more air it draws through the fire and the more steam is made: the locomotive looks after itself.' },
  kylchap: { name: 'Kylchap spreaders and petticoats', system: SMOKE, description: 'The work of Kylälä and Chapelon. The jet is split in four and led through a petticoat and into the chimney, picking up gas at each step. It gives the same draught for less back pressure on the pistons. Mallard had one like it; Flying Scotsman was given hers in 1958.' },
  chimney: { name: 'Double chimney', system: SMOKE, description: 'Two throats side by side in one casting. Each narrows to a waist, where steam and gas have mixed, and widens again to win back pressure from their speed.' },
  blower: { name: 'Blower', system: SMOKE, description: 'Rings of small jets round the blast nozzles, fed with live steam from the boiler. They draw the fire when there is no exhaust to do it: standing, and coasting.' },

  // ── steam ──
  regulator: { name: 'Regulator', system: STEAM, description: 'The driver’s throttle: a bell-shaped valve in the dome, lifted by a rod that runs through the boiler from the cab.' },
  dryPipe: { name: 'Main steam pipe', system: STEAM, description: 'Leads the steam from the dome through the steam space to the smokebox.' },
  header: { name: 'Superheater header', system: STEAM, description: 'A box in two halves. The back one shares out the steam from the boiler to the elements, the front one collects it again, 150 degrees hotter.' },
  elements: { name: 'Superheater elements', system: STEAM, description: 'In every flue the steam goes toward the fire and back twice in thin tubes. Heated far beyond boiling, it takes up more room, so that less is needed, and it does not turn to water on the cylinder walls.' },
  steamPipes: { name: 'Steam pipes', system: STEAM, description: 'Three pipes, one to the middle of each steam chest.' },
  exhaustPipes: { name: 'Exhaust pipes', system: STEAM, description: 'From both ends of the three chests to a round chamber under the smokebox, where the blast pipe begins. The chamber stands on the inside cylinder, whose wall is its floor.' },

  // ── cylinders ──
  cylinder: { name: 'Outside cylinder', system: CYL, description: 'Bore 483 mm, stroke 660 mm. Steam works on both sides of the piston in turn. Cylinder and steam chest are one casting of iron, bolted to the frame.' },
  cylinderInside: { name: 'Inside cylinder', system: CYL, description: 'The third cylinder, between the frames. It slopes 1 in 8 so that its connecting rod can pass over the leading axle. Three cylinders give six pushes to a turn of the wheels, and an even pull.' },
  covers: { name: 'Cylinder covers', system: CYL, description: 'Take the full push of the steam, 27 tonnes. The one at the back has a gland that keeps the steam in round the moving rod. Water trapped in front of the piston can knock a cover clean off.' },
  piston: { name: 'Piston', system: CYL, description: 'Steam pushes it one way and then the other, up to seven times a second. Rings of cast iron keep it tight.' },
  steamChest: { name: 'Steam chest', system: CYL, description: 'The tube beside each cylinder in which its valve slides. Hot steam comes down into the middle of it; the valve lets it into one end of the cylinder and then the other, and lets the used steam out at the ends of the chest.' },
  valve: { name: 'Piston valve', system: CYL, description: 'Two heads on one spindle in the steam chest. Hot steam stands between them. When a head moves off its port, steam goes in at that end of the cylinder; when it moves the other way, its outer edge lets the used steam out.' },
  cocks: { name: 'Cylinder cocks', system: CYL, description: 'Drains at both ends of every cylinder, worked from the cab. They let out the water that forms when steam first meets cold iron, with the clouds everybody knows from a steam engine’s start.' },

  // ── valve gear ──
  returnCrank: { name: 'Eccentric rod', system: GEAR, description: 'Driven by a small crank on the end of the main crank pin, a quarter turn away from it. It rocks the expansion link.' },
  link: { name: 'Expansion link', system: GEAR, description: 'A curved slot that rocks about its middle. Where the die stands in the slot decides how far the valve travels and which way the engine runs: this is the whole secret of Walschaerts’ gear of 1844.' },
  radiusRod: { name: 'Radius rod and die', system: GEAR, description: 'Held in the slot of the link by its die, it takes a larger or smaller part of the link’s swing to the valve. The driver raises and lowers it from the cab.' },
  combinationLever: { name: 'Combination lever', system: GEAR, description: 'Adds two motions into one. Its foot moves with the piston, its top with the radius rod, and the valve hangs near the top. The part from the piston opens the port just before the stroke begins, whatever the gear is set to.' },
  unionLink: { name: 'Union link', system: GEAR, description: 'Ties the foot of the combination lever to the crosshead.' },
  weighshaft: { name: 'Weighshaft and lifting arms', system: GEAR, description: 'Lifts the radius rods on both sides together. The reach rod turns it from the cab.' },
  reachRod: { name: 'Reach rod', system: GEAR, description: 'From the reversing screw in the cab to the weighshaft.' },
  conjugated: { name: 'Gresley’s conjugated gear', system: GEAR, description: 'Two levers that work the inside valve from the two outside ones: one is twice as long on one side of its pin as on the other, the second has equal arms. They add the two motions and turn the sum round, and with cranks at 120 degrees that is just what the third valve needs. It saves a set of gear between the frames; but the wear of all its pins adds up at the inside valve.' },
  motionBracket: { name: 'Motion bracket', system: GEAR, description: 'Carries the expansion link and the rear end of the slide bars.' },

  // ── running gear ──
  drivingAxle: { name: 'Driving wheels and crank axle', system: RUN, description: 'Wheels of 2.03 m (6 ft 8 in): the larger the wheel, the fewer strokes for a mile. The axle is forged with a crank for the inside cylinder. The three cranks stand 120 degrees apart, the inside one moved by seven more for the slope of its cylinder. The crescents in the rims balance the rods.' },
  coupledAxles: { name: 'Coupled wheels', system: RUN, description: 'Joined to the driving wheels by the coupling rods, so that 67 tonnes of weight hold the engine to the rail and not just the 22 on one axle.' },
  bogie: { name: 'Bogie', system: RUN, description: 'Four small wheels that guide the front into curves and carry the weight of the cylinders. It turns and slides sideways under the frame. Here it stands on rails, so its wheels do not turn.' },
  carryingAxle: { name: 'Carrying wheels', system: RUN, description: 'Behind the coupled wheels there is room for a wide firebox, low down. These wheels carry it: that is what the last figure of 4-6-2 stands for. They do not drive, so on this plant they stand still.' },
  pistonRod: { name: 'Piston rod', system: RUN, description: 'Joins the piston to the crosshead, through the gland of the rear cover.' },
  crosshead: { name: 'Crosshead', system: RUN, description: 'Turns a straight push into a swinging one. The connecting rod pushes it up or down as it pulls; the slide bars take that force, so that the piston rod stays straight. At a hundred miles an hour it moves at up to fourteen metres a second, and stands still fourteen times in that second.' },
  slideBars: { name: 'Slide bars', system: RUN, description: 'One broad bar above and two narrow ones below the slipper of the crosshead. Running forward, the crosshead always presses upward.' },
  connectingRod: { name: 'Connecting rod', system: RUN, description: 'Three metres of forged nickel-chrome steel with fluted sides. It carries up to 27 tonnes, first pushed and then pulled.' },
  insideRod: { name: 'Inside connecting rod', system: RUN, description: 'Its big end runs between the webs of the crank axle, where air does not reach it and where nobody can feel it with a hand. It has always been the first thing to run hot on these engines: a capsule in the pin gave off a strong smell when it did.' },
  couplingRods: { name: 'Coupling rods', system: RUN, description: 'Keep the three driven axles in step. The rod stays level while it circles, and its weight is what hammers the rail at speed if the balance is not right.' },
  brakes: { name: 'Brake blocks', system: RUN, description: 'Blocks of cast iron pressed on the treads of the coupled wheels.' },
  springs: { name: 'Springs and axleboxes', system: RUN, description: 'Each axle runs in bronze bearings that slide up and down in the frames, hung on leaf springs.' },
  sanding: { name: 'Sanding pipes', system: RUN, description: 'Blow dry sand between wheel and rail when the wheels slip.' },

  // ── feed water ──
  injector: { name: 'Injector', system: FEED, description: 'A pump without moving parts. A jet of steam meets cold water, turns to water itself, and passes on its speed; in a widening cone that speed becomes enough pressure to push into the very boiler the steam came from. The one on the right works on live steam, the larger one on the left on exhaust steam, which costs nothing.' },
  feedPipes: { name: 'Feed pipes', system: FEED, description: 'Water from the measuring tank to the injectors, and from there along the boiler to the clack boxes.' },
  clack: { name: 'Clack box', system: FEED, description: 'A valve that lets water into the boiler and nothing out again.' },

  // ── frame and cab ──
  frames: { name: 'Frames', system: FRAME, description: 'Two steel plates 28 mm thick, over the whole length of the engine, tied together by the cylinders and by cross plates. Every force the engine makes passes through them.' },
  bufferBeam: { name: 'Buffer beam', system: FRAME, description: 'Buffers, hook and screw coupling at the front.' },
  boards: { name: 'Running boards and splashers', system: FRAME, description: 'Footway along the boiler, with a low cover over each of the coupled wheels.' },
  handrails: { name: 'Hand rails', system: FRAME, description: 'For whoever walks along the running boards to reach the front.' },
  lamps: { name: 'Lamps', system: FRAME, description: 'One over each buffer: the code of an express passenger train.' },
  nameplate: { name: 'Name plate', system: FRAME, description: 'Flying Scotsman, built at Doncaster in 1923 and named after the train that left London for Edinburgh at ten every morning. In 1928 she ran it for the first time without a stop, 632 km; in 1934 she was the first steam locomotive measured at 100 miles an hour.' },
  cab: { name: 'Cab', system: CAB, description: 'Driver on the right, fireman on the left, and the fire between them.' },
  gauges: { name: 'Pressure gauge', system: CAB, description: 'Boiler pressure. The red mark is at 220 psi, 15.2 bar, where the safety valves lift.' },
  glass: { name: 'Water gauge', system: CAB, description: 'Two glass tubes joined to the boiler above and below: the water in them stands as high as the water inside. Two, because everything depends on them.' },
  regulatorHandle: { name: 'Regulator handle', system: CAB, description: 'Turns the rod that lifts the regulator valve in the dome.' },
  reverser: { name: 'Reversing screw', system: CAB, description: 'Sets the cut-off: how much of the stroke steam is let in for. Wound through the middle, the engine runs backward.' },
  brakeHandle: { name: 'Brake valve', system: CAB, description: 'Works the brakes of the engine and, here, of the testing plant.' },

  // ── plant ──
  rollers: { name: 'Rollers', system: PLANT, description: 'The coupled wheels stand on these and drive them round. Locomotives were tested like this at Swindon, Rugby and Vitry: at full speed, day and night, without leaving the building.' },
  plantBrakes: { name: 'Hydraulic brakes', system: PLANT, description: 'Hold the rollers back with the force that a train would. Water whirled round inside them turns the work into heat.' },
  girders: { name: 'Rails and girders', system: PLANT, description: 'Carry the wheels that are not driven. The locomotive goes nowhere, so these stand still while the coupled wheels turn on their rollers.' },
  drawbar: { name: 'Drawbar and weighing cell', system: PLANT, description: 'The engine pulls at a post that does not give. The oil pressure in this cell is the pull that a train would feel.' },
  platform: { name: 'Firing platform', system: PLANT, description: 'In the place of the tender. The coal is weighed before it goes on the fire.' },
  coal: { name: 'Coal', system: PLANT, description: 'Hard steam coal from South Yorkshire. At express speed a shovelful goes in every ten seconds, aimed by turns at the corners, the sides and the front.' },
  tank: { name: 'Measuring tank', system: PLANT, description: 'Feed water, weighed on its way to the injectors. Steam used is water used.' },
  figure: { name: 'Driver and fireman', system: PLANT, description: 'For scale: 1.75 m.' },
};
