import type { PartText } from '../shared/rigkit';

/**
 * What the operator is told about each part of the radial when pointing at it.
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
  prop: 'Propeller',
  electrical: 'Electrical',
  stand: 'Test stand',
};

export const PART_TEXT: Record<string, PartText> = {
  // ── crankcase ──
  mainCase: {
    name: 'Main crankcase',
    system: S.power,
    description:
      'Two forged aluminium halves bolted together through the plane of the cylinders. Each of the nine pads carries a cylinder, held down by a ring of nuts on its flange; inside, the crank and the rods swing in one round cavity. The main bearings sit in the front and rear walls.',
  },
  caseBolts: { name: 'Crankcase through-bolts', system: S.power, description: 'Long bolts between the cylinders that clamp the two halves of the main crankcase together.' },
  nose: {
    name: 'Nose section',
    system: S.valves,
    description:
      'The front of the crankcase. It holds the cam ring and the eighteen tappets that ride on it, in guides that stand round it like spokes, and at the very front the thrust bearing that passes the pull of the propeller into the engine.',
  },
  blowerCase: {
    name: 'Supercharger section',
    system: S.induction,
    description:
      'Behind the main crankcase. The mixture from the carburettor rises into a chamber at the back and enters the eye of the impeller; flung outward, it passes the vanes of the diffuser, which turn its speed into pressure, and gathers in the ring round them, from which the nine intake pipes leave. The engine mount ring is bolted to the lugs round its back.',
  },
  impeller: {
    name: 'Impeller',
    system: S.induction,
    description:
      'A centrifugal blower turning at ten times crank speed, about 23,000 rpm at take-off. It raises the manifold pressure a little above the outside air, but its main work on an engine like this is to spread the fuel evenly between nine cylinders that hang every way round the crankcase. It takes power to drive, and heats what it compresses.',
  },
  impellerDrive: {
    name: 'Impeller drive gears',
    system: S.induction,
    description: 'A large gear on the tail of the crankshaft drives a compound gear on a stud above it, whose large wheel drives the pinion on the impeller: 120/15 x 75/60, ten to one.',
  },
  accessoryCase: {
    name: 'Accessory section',
    system: S.power,
    description: 'The rear cover. It closes over the impeller gears, and its back face carries the magnetos, the starter, the generator and the fuel and oil pumps, each driven from the crankshaft through gears inside.',
  },
  // ── cylinders ──
  barrel: {
    name: 'Cylinder barrel',
    system: S.power,
    description:
      'A steel sleeve with fins machined out of its outside. The piston runs in its bore. The skirt reaches down into the crankcase; on the lower cylinders that is where oil seeps past the rings while the engine stands, and why they have to be checked before every start.',
  },
  head: {
    name: 'Cylinder head',
    system: S.power,
    description:
      'Cast aluminium, screwed and shrunk on to the barrel. Inside is a hemispherical chamber with the exhaust valve in front and the intake valve behind, leaning thirty degrees each way, and a spark plug in front and behind, set off to the side away from the push rods. The deep fins carry the heat of combustion into the cooling air; the rocker boxes are cast on top.',
  },
  rockerCover: { name: 'Rocker box cover', system: S.valves, description: 'Closes the rocker box. Taken off to set the valve clearances, which have to be checked cold.' },
  flangeNuts: { name: 'Cylinder hold-down nuts', system: S.power, description: 'Twelve nuts round the barrel flange pull each cylinder down on to its pad on the crankcase.' },
  // ── running gear ──
  crankshaft: {
    name: 'Crankshaft',
    system: S.power,
    description:
      'A single crank throw for all nine cylinders, with heavy counterweights opposite the pin. In front it becomes the propeller shaft; behind, it drives the supercharger and the accessories. It runs in roller bearings, one each side of the throw.',
  },
  mainBearing: { name: 'Main bearing', system: S.power, description: 'Roller bearings at either side of the crank throw, fed with oil under pressure through the crankshaft.' },
  masterRod: {
    name: 'Master rod',
    system: S.power,
    description:
      'Nine pistons cannot share one crank pin side by side, so only cylinder 1 has an ordinary connecting rod: the master rod. Its big end is a round flange carrying eight knuckle pins, and the other eight cylinders drive the crank through link rods hinged on those pins. Watch the flange: it rocks with the master rod, so no two link rod pistons move quite alike.',
  },
  knucklePin: { name: 'Knuckle pins', system: S.power, description: 'Eight pins through the master rod flange, one for each link rod. They swing round the crank pin with the master rod and rock with it.' },
  linkRod: {
    name: 'Link rod',
    system: S.power,
    description:
      'Joins a piston to a knuckle pin on the master rod. Because the knuckle pin rocks with the master rod instead of turning round the crank pin, each link-rod piston reaches top centre a few degrees early or late and travels a slightly different stroke. The magnetos fire each cylinder at its own true top centre.',
  },
  piston: {
    name: 'Piston',
    system: S.power,
    description: 'Forged aluminium with a flat crown, three compression rings and an oil ring. On a radial the lower pistons hang upside down: oil runs down past their rings when the engine is stopped.',
  },
  pistonPin: { name: 'Piston pin', system: S.power, description: 'Hollow steel pin that joins piston and rod, free to turn in both.' },
  // ── valve gear ──
  camRing: {
    name: 'Cam ring',
    system: S.valves,
    description:
      'One ring works all eighteen valves. It has two tracks of four lobes, intake and exhaust, and turns at one eighth of crank speed against the crankshaft. Every ninety degrees of ring a lobe comes round; the tappets, forty degrees apart, meet the lobes in firing order: 1, 3, 5, 7, 9, 2, 4, 6, 8.',
  },
  camDrive: {
    name: 'Cam reduction gear',
    system: S.valves,
    description: 'A gear on the crankshaft turns a compound gear on a fixed stud; its small pinion drives the internal teeth of the cam ring. Forty to thirty-two, then eight to eighty: one eighth of crank speed, in reverse.',
  },
  tappet: { name: 'Tappet', system: S.valves, description: 'A plunger with a roller on its foot, riding on the cam ring. Each lobe lifts it, and it lifts the push rod.' },
  pushrod: { name: 'Push rod', system: S.valves, description: 'A light tube with a ball at each end, from the tappet in the nose up to the rocker. The intake push rod runs back along the side of the cylinder to the rocker box behind the head.' },
  pushrodTube: { name: 'Push rod housing', system: S.valves, description: 'Encloses the push rod and carries oil back from the rocker box to the crankcase. Packing nuts at each end let the cylinder grow as it warms.' },
  rocker: { name: 'Rocker', system: S.valves, description: 'Turns on a shaft in the rocker box and reverses the push of the push rod to open the valve. The intake rocker is a bell crank: its two arms sit at either end of a short shaft across the head.' },
  rockerShaft: { name: 'Rocker shaft', system: S.valves, description: 'The fixed pin the rocker turns on, held in the walls of the rocker box.' },
  intakeValve: { name: 'Intake valve', system: S.valves, description: 'Behind the chamber, at the end of the intake pipe from the supercharger. Opens 18 degrees before top centre and closes 64 degrees after bottom centre, to let the charge keep flowing in on its own momentum.' },
  exhaustValve: { name: 'Exhaust valve', system: S.valves, description: 'In front, in the cooling air. Its stem is hollow and part filled with sodium, which sloshes up and down and carries heat from the head of the valve to the guide.' },
  valveSpring: { name: 'Valve springs', system: S.valves, description: 'Two springs, one inside the other, shut the valve and keep the rocker following the cam.' },
  valveSeat: { name: 'Valve seat and guide', system: S.valves, description: 'A hard steel ring for the valve to seal on, and a bronze guide for the stem.' },
  // ── ignition ──
  sparkPlug: {
    name: 'Spark plug',
    system: S.ignition,
    description: 'Two per cylinder, one in the front of the head and one in the back. The right magneto fires the front plugs, the left the rear ones, so either magneto can run the engine alone, and with both the flame starts from two places and crosses the chamber sooner.',
  },
  magnetoL: {
    name: 'Left magneto',
    system: S.ignition,
    description:
      'A generator of high-tension sparks needing no battery: a magnet spun past a coil, a breaker and a distributor. Driven at nine eighths of crank speed, it gives four and a half sparks a turn, one for each cylinder in turn. The left magneto fires the rear plugs; when starting, the booster coil sends its sparks through it, late, to the same plugs.',
  },
  magnetoR: {
    name: 'Right magneto',
    system: S.ignition,
    description: 'Like the left magneto, and independent of it: it fires the front plugs. Either magneto can run the engine alone, which is what the magneto check before take-off proves.',
  },
  harness: {
    name: 'Ignition harness',
    system: S.ignition,
    description: 'A shielded ring behind the cylinders that carries eighteen leads from the two magnetos. The shielding keeps the radio quiet.',
  },
  plugLead: { name: 'Plug lead', system: S.ignition, description: 'Shielded high-tension lead from the harness ring to one spark plug, with an elbow nut on the plug.' },
  intakePipe: {
    name: 'Intake pipe',
    system: S.induction,
    description: 'Carries mixture from an outlet of the supercharger section to the intake port at the back of a cylinder head. All nine are the same length, so each cylinder is fed alike.',
  },
  carburettor: {
    name: 'Carburettor',
    system: S.induction,
    description:
      'Updraft carburettor under the supercharger section. Air comes up through the venturi, where its speed lowers the pressure and draws fuel from the float chamber through the jets; the throttle above controls how much passes. An automatic mixture control trims the fuel for the density of the air.',
  },
  throttle: { name: 'Throttle valve', system: S.induction, description: 'The butterfly in the carburettor that the throttle lever opens. Shut, it leaves only a small gap for idling.' },
  airBox: {
    name: 'Carburettor air box',
    system: S.induction,
    description: 'Feeds the carburettor: cold air through the screened mouth in front, or hot air from the muff round the exhaust when the carburettor heat is on.',
  },
  heatValve: {
    name: 'Carburettor heat valve',
    system: S.induction,
    description: 'A flap in the air box. COLD, it covers the hot air hole in the floor; HOT, it stands up across the box and shuts out the cold air, and the carburettor breathes warm air from the muff, which melts ice but costs power.',
  },
  // ── exhaust ──
  exhaustStack: { name: 'Exhaust stack', system: S.exhaust, description: 'Short pipe from the exhaust port at the front of a head into the collector ring.' },
  collector: {
    name: 'Exhaust collector ring',
    system: S.exhaust,
    description: 'Stainless ring in front of the cylinders that gathers the exhaust of all nine. It starts small at the top and grows toward the bottom, where it has the gas of every cylinder to carry.',
  },
  tailpipe: { name: 'Tail pipe', system: S.exhaust, description: 'Leads the exhaust from the bottom of the collector ring back under the engine and overboard.' },
  heatMuff: { name: 'Heat muff', system: S.exhaust, description: 'A shell round the tail pipe. Air drawn through it picks up heat from the exhaust and rises through the duct to the carburettor air box.' },
  // ── accessories ──
  starter: {
    name: 'Starter',
    system: S.electrical,
    description:
      'A direct-cranking electric starter. When it is energised its jaw moves forward and engages the jaw on the end of the crankshaft, and it turns the engine through a reduction gear at about 100 rpm, drawing several hundred amperes.',
  },
  generator: { name: 'Generator', system: S.electrical, description: 'Direct-current generator, driven from the accessory section. It cuts in at about 1400 rpm and charges the battery.' },
  fuelPump: {
    name: 'Engine-driven fuel pump',
    system: S.fuel,
    description: 'A vane pump that keeps the carburettor supplied at about 5 psi once the engine runs. Until then the wobble pump does its work by hand; fuel can flow through it when it stands still.',
  },
  oilPump: {
    name: 'Oil pump',
    system: S.oil,
    description: 'Two gear pumps in one body. The pressure stage draws oil from the tank and sends it through the hollow crankshaft to the bearings; the larger scavenge stage draws what drains to the bottom of the crankcase and returns it to the tank.',
  },
  // ── propeller ──
  propHub: {
    name: 'Propeller hub',
    system: S.prop,
    description: 'Steel hub on the splines of the propeller shaft. The blade roots turn in its sockets; the cylinder in front holds a piston that oil from the governor pushes forward to turn the blades toward fine pitch.',
  },
  counterweight: {
    name: 'Counterweight',
    system: S.prop,
    description: 'Clamped to the shank of each blade. Spun round with the propeller, the weights try to swing into the plane of rotation, which turns the blades toward coarse pitch against the oil pressure; the governor balances the two to hold the engine speed.',
  },
  blade: {
    name: 'Propeller blade',
    system: S.prop,
    description: 'Forged aluminium, twisted so that every part of it meets the air at about the same angle. The blade pitch is measured at the 42-inch station. Two blades, 2.59 m from tip to tip.',
  },
  // ── test stand ──
  mountRing: { name: 'Engine mount ring', system: S.stand, description: 'Welded steel ring bolted to the lugs round the back of the supercharger section through rubber bushes, which keep the engine shake out of the airframe.' },
  engineMount: { name: 'Engine mount', system: S.stand, description: 'Steel tubes from the mount ring back to the firewall: they carry the thrust and the torque of the engine into the airframe.' },
  firewall: { name: 'Firewall', system: S.stand, description: 'Steel bulkhead that separates the engine from the aircraft behind it.' },
  stand: { name: 'Test stand', system: S.stand, description: 'Holds the engine and the airframe systems it needs: tanks, battery and controls. Its feet reach well forward, against the thrust.' },
  tank: { name: 'Fuel tank', system: S.fuel, description: 'Two hundred litres of aviation gasoline, above the engine.' },
  fuel: { name: 'Fuel', system: S.fuel, description: 'Aviation gasoline, grade 80/87.' },
  fuelValve: { name: 'Fuel selector valve', system: S.fuel, description: 'Shuts off the fuel supply. Closed, the engine runs on for a little while on what is left in the carburettor.' },
  strainer: { name: 'Fuel strainer', system: S.fuel, description: 'The lowest point of the fuel system: a screen and a bowl where water and dirt settle before they can reach the carburettor.' },
  wobblePump: {
    name: 'Wobble pump',
    system: S.fuel,
    description: 'Hand pump beside the pilot\'s seat. Each stroke of its handle pushes fuel toward the carburettor: it fills the carburettor before a start and gives the primer its pressure.',
  },
  primer: {
    name: 'Primer',
    system: S.fuel,
    description: 'A hand plunger that squirts fuel into the supercharger section. The impeller, turned by the starter, spreads it to all the cylinders: a cold engine needs that fuel to start.',
  },
  fuelLine: { name: 'Fuel line', system: S.fuel, description: 'Carries fuel from the tank to the carburettor by way of the selector valve, strainer and pumps.' },
  oilTank: {
    name: 'Oil tank',
    system: S.oil,
    description: 'Twenty-two litres. The engine has a dry sump: the oil lives here, is drawn to the engine by the pressure pump and returned by the scavenge pump.',
  },
  oilLine: { name: 'Oil line', system: S.oil, description: 'Oil from the tank to the pressure pump, and from the scavenge pump back to the tank.' },
  battery: { name: 'Battery', system: S.electrical, description: '24 volt battery. Its main work is cranking the engine and firing the booster coil.' },
  contactor: { name: 'Starter contactor', system: S.electrical, description: 'Heavy relay that connects the battery to the starter while the starter switch is held.' },
  boosterCoil: {
    name: 'Booster coil',
    system: S.ignition,
    description: 'A battery-powered buzzer coil. While the engine is cranked too slowly for the magnetos to make a good spark, it sends a shower of sparks through the left magneto to the rear plugs, late enough that the engine cannot kick back.',
  },
  starterCable: { name: 'Starter cable', system: S.electrical, description: 'Carries the cranking current from the battery to the starter.' },
};
