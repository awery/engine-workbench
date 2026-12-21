import type { PartText } from '../shared/rigkit';

/**
 * What the operator is told about each part of the locomotive diesel when
 * pointing at it. Kept apart from the 3D code so the text can be read and
 * edited as text.
 */

const S = {
  power: 'Power section',
  valves: 'Valve gear',
  fuel: 'Fuel system',
  air: 'Charge air',
  exhaust: 'Exhaust',
  oil: 'Lubrication',
  cooling: 'Cooling',
  electrical: 'Electrical',
  bench: 'Test bed',
};

export const PART_TEXT: Record<string, PartText> = {
  // ── power section ──
  frame: {
    name: 'Engine frame',
    system: S.power,
    description:
      'Not a casting but steel plate welded into a trough and turned upside down over the crankshaft. A sloping deck on each side carries six cylinders; plates across the frame between them carry the seven main bearings. The whole engine weighs about as much as twelve cars.',
  },
  pan: {
    name: 'Oil pan',
    system: S.oil,
    description: 'The sump under the frame holds about a thousand litres of oil. That much oil is slow to heat and slow to wear out, and it carries a good part of the heat away from the pistons.',
  },
  mainBearing: {
    name: 'Main bearing',
    system: S.power,
    description: 'Thin shells of bearing metal in which the crankshaft floats on a film of oil under pressure. A stopped engine has no such film, which is why it is pre-lubricated before the starting motors may turn it.',
  },
  crankshaft: {
    name: 'Crankshaft',
    system: S.power,
    description:
      'Six crank pins, each shared by the two cylinders that face each other across the V, set 120 degrees apart like those of a six-cylinder in-line engine. The V is narrower than the even 60 degrees, so the twelve cylinders fire at 45 and 75 degrees by turns.',
  },
  damper: {
    name: 'Vibration damper',
    system: S.power,
    description: 'A heavy ring that can slip a little against the crankshaft through a viscous fluid. It takes the energy out of the twisting vibrations that twelve firing strokes per two turns set up in a long shaft.',
  },
  rod: {
    name: 'Connecting rod',
    system: S.power,
    description: 'Two rods sit side by side on each crank pin, which is why one bank stands a little ahead of the other. Oil reaches the piston pin through a drilling up the rod.',
  },
  piston: {
    name: 'Piston',
    system: S.power,
    description:
      'The combustion chamber of a diesel is in the piston: a deep bowl with a cone in the middle, shaped to meet the jets of fuel. At top dead centre the rest of the crown almost touches the head, squeezing the air into the bowl. The underside is cooled by a jet of oil.',
  },
  liner: {
    name: 'Cylinder liner',
    system: S.power,
    description: 'A separate sleeve of hard cast iron, 229 mm in bore, that can be drawn out and replaced when worn. Its upper half, where the fuel burns, is surrounded by water.',
  },
  jacket: {
    name: 'Water jacket',
    system: S.cooling,
    description: 'A steel sleeve round the liner. The cylinder hangs by its collar in a hole in the frame, so that a worn one can be changed in a few hours with the engine still in the locomotive.',
  },
  head: {
    name: 'Cylinder head',
    system: S.power,
    description:
      'One head for each cylinder, clamped down by four long studs that reach to the frame. It holds two intake and two exhaust valves and, in the middle, the injector. Both ports lead to the inside of the V: the air comes from the pipe below, the exhaust leaves to the pipe above.',
  },
  studs: {
    name: 'Cylinder studs',
    system: S.power,
    description: 'Four long studs clamp head, jacket and liner to the frame. At full load they hold against a force of some sixty tonnes at every firing stroke.',
  },
  rockerCover: {
    name: 'Rocker box',
    system: S.valves,
    description: 'Covers the valve gear of one cylinder and keeps its oil in. On the outside of the engine it reaches over the tops of the push rods.',
  },
  flywheel: {
    name: 'Flywheel and ring gear',
    system: S.power,
    description: 'Couples the crankshaft to the alternator, whose heavy rotor does most of the work of a flywheel. The teeth on its rim are for the starting motors.',
  },

  // ── valve gear ──
  camshaft: {
    name: 'Camshaft',
    system: S.valves,
    description:
      'One on the outside of each bank, turning at half the speed of the crankshaft. Every cylinder has three cams: one for the pair of intake valves, one for the exhaust pair, and between them a steep one for the plunger of the fuel injection pump.',
  },
  gearTrain: {
    name: 'Timing gears',
    system: S.valves,
    description: 'A gear on the crankshaft drives each camshaft through an idler. The camshaft gears have twice the teeth of the crankshaft gear, so the cams turn once for every two turns of the crank: one working cycle.',
  },
  gearCase: {
    name: 'Gear case',
    system: S.valves,
    description: 'Encloses the timing gears at the drive end, where the crankshaft twists least.',
  },
  frontCover: {
    name: 'End cover',
    system: S.power,
    description: 'Closes the free end of the frame. The oil pump, the water pump and the governor are driven by gears behind it.',
  },
  lifter: {
    name: 'Cam follower',
    system: S.valves,
    description: 'A roller riding on the cam. It turns the rotation of the cam into the up-and-down movement of the push rod.',
  },
  pushrod: {
    name: 'Push rod',
    system: S.valves,
    description: 'Carries the lift of the cam up the outside of the cylinder to the rocker on the head.',
  },
  rocker: {
    name: 'Rocker',
    system: S.valves,
    description: 'A lever on a shaft across the head: the push rod lifts one end, the other presses a pair of valves open through a bridge.',
  },
  bridge: {
    name: 'Valve bridge',
    system: S.valves,
    description: 'Lets one rocker open two valves at once. Two smaller valves pass more air than one large one and leave room in the middle of the head for the injector.',
  },
  intakeValve: {
    name: 'Intake valve',
    system: S.valves,
    description:
      'Opens well before top dead centre, while the exhaust valves are still open. The charge air is then at a higher pressure than the exhaust, so it blows straight through the cylinder, sweeping out the burned gas and cooling the valves and the piston.',
  },
  exhaustValve: {
    name: 'Exhaust valve',
    system: S.valves,
    description: 'Opens before the piston reaches the bottom of the power stroke, to let the pressure out and to send a strong pulse of hot gas to the turbocharger.',
  },
  valveSpring: {
    name: 'Valve spring',
    system: S.valves,
    description: 'Closes the valve and keeps the whole train pressed against the cam.',
  },

  // ── fuel ──
  injectionPump: {
    name: 'Fuel injection pump',
    system: S.fuel,
    description:
      'One for each cylinder. A cam drives a plunger that puts a small, exactly measured quantity of fuel under several hundred bar. How much is set by turning the plunger, whose slanted edge uncovers the spill port sooner or later in the stroke: that is what the fuel rack does.',
  },
  fuelPipe: {
    name: 'High-pressure pipe',
    system: S.fuel,
    description: 'A thick-walled steel pipe with a bore of two millimetres, from the pump to the injector. It is kept short so that the pressure wave arrives promptly.',
  },
  injector: {
    name: 'Injector',
    system: S.fuel,
    description:
      'A needle held on its seat by a strong spring. The pulse from the pump lifts it, and the fuel leaves through several fine holes as jets of mist into air that compression has heated to over 500 °C. It lights by itself after a delay of a millisecond or so: the knock of a diesel is the fuel that gathered during that delay going off together.',
  },
  rackShaft: {
    name: 'Fuel control shaft',
    system: S.fuel,
    description: 'Runs along the bank and turns the plungers of all six pumps together. The governor moves it; nothing else does. Watch its levers swing as the load changes.',
  },
  governor: {
    name: 'Governor',
    system: S.fuel,
    description:
      'Measures engine speed with spinning flyweights and moves the fuel racks with oil pressure to hold the speed the throttle notch asks for. It also holds the fuel back to what the charge air can burn, tells the load regulator when the engine has no more to give, and shuts the engine down if the oil pressure fails.',
  },
  fuelHeader: {
    name: 'Fuel rail',
    system: S.fuel,
    description: 'Fuel at low pressure from the transfer pump, with a branch to each injection pump. Far more is circulated than is burned; the rest cools the pumps and returns to the tank.',
  },
  tank: {
    name: 'Fuel tank',
    system: S.fuel,
    description: 'Two thousand litres here; a locomotive carries up to eighteen thousand slung under its frame, enough for a day and a half at full power.',
  },
  fuel: { name: 'Diesel fuel', system: S.fuel, description: 'Heavier and oilier than petrol, hard to light with a spark but quick to ignite in hot compressed air.' },
  transferPump: {
    name: 'Fuel transfer pump and filters',
    system: S.fuel,
    description: 'An electric pump that brings the fuel from the tank through the filters to the injection pumps at about 2.8 bar. If it stops, the engine runs for a few seconds on what is in the pipes and then dies.',
  },
  fuelLine: { name: 'Fuel line', system: S.fuel, description: 'From the tank to the fuel rails on both banks.' },

  // ── charge air ──
  airFilter: {
    name: 'Air inlet and silencer',
    system: S.air,
    description: 'Air enters the compressor through a drum of filter elements that also muffles its whine.',
  },
  compressor: {
    name: 'Compressor',
    system: S.air,
    description:
      'A wheel of curved vanes flings the air outward into a spiral casing, where its speed becomes pressure: more than three times atmospheric at full power. Three times the air in the same cylinders means three times the fuel that can be burned.',
  },
  turboRotor: {
    name: 'Turbocharger rotor',
    system: S.air,
    description:
      'Turbine wheel and compressor wheel on one shaft, joined to the engine by nothing but gas. It turns at up to 24,000 rpm and takes seconds to change speed, so the air always arrives a little after the fuel asks for it.',
  },
  turboBearing: {
    name: 'Turbocharger bearing housing',
    system: S.air,
    description: 'The shaft runs in bearings fed and cooled by engine oil. After a hard run the engine is idled before it is stopped, so that this oil does not cook in the hot housing.',
  },
  intercooler: {
    name: 'Intercooler',
    system: S.air,
    description:
      'Compressing the air heats it to about 180 °C, which would undo part of the gain. Passing it between water-cooled tubes brings it down to about 60 °C: denser air, more of it in the cylinder, and cooler exhaust valves.',
  },
  airManifold: {
    name: 'Charge air manifold',
    system: S.air,
    description: 'Lies in the V and feeds all twelve cylinders through short branches. The pressure in it is the boost shown on the control stand.',
  },

  // ── exhaust ──
  exhaustManifold: {
    name: 'Exhaust manifold',
    system: S.exhaust,
    description: 'Collects the exhaust of both banks over the V and takes it to the turbine. Bellows between its sections let it grow by several millimetres as it heats.',
  },
  turbine: {
    name: 'Turbine',
    system: S.exhaust,
    description:
      'The exhaust still holds a third of the energy of the fuel. A ring of fixed blades turns it onto the blades of the turbine wheel, which takes enough from it to drive the compressor. The gas leaves about a hundred degrees cooler than it came.',
  },
  stack: {
    name: 'Exhaust stack and silencer',
    system: S.exhaust,
    description: 'What leaves here tells how the engine is burning: nothing visible at a steady load, black smoke when there is more fuel than air, white when cold cylinders fail to light it.',
  },

  // ── lubrication ──
  oilPump: {
    name: 'Oil pump',
    system: S.oil,
    description: 'Gear pump driven from the crankshaft. Its delivery, and with it the oil pressure, rises and falls with engine speed.',
  },
  oilPickup: { name: 'Oil suction pipe and strainer', system: S.oil, description: 'Draws the oil from the deepest part of the sump.' },
  oilCooler: {
    name: 'Oil cooler',
    system: S.oil,
    description: 'A bundle of tubes in a shell: the oil gives the heat it took from pistons and bearings to the cooling water.',
  },
  oilFilter: { name: 'Oil filter', system: S.oil, description: 'All the oil passes through it on the way to the bearings.' },
  oilPipe: { name: 'Oil pipe', system: S.oil, description: 'From the pump through the cooler and the filter into the main gallery.' },
  oilGallery: {
    name: 'Main oil gallery',
    system: S.oil,
    description: 'A pipe along the inside of the frame with a branch to each main bearing. From there the oil goes through drillings in the crankshaft to the crank pins and up the rods to the pistons.',
  },
  oil: { name: 'Lubricating oil', system: S.oil, description: 'What is in the sump. The rest is on its way round the engine.' },

  // ── cooling ──
  waterPump: {
    name: 'Water pump',
    system: S.cooling,
    description: 'Centrifugal pump driven by gears from the crankshaft. It moves about two thousand litres a minute at full speed.',
  },
  waterRailIn: { name: 'Water inlet rail', system: S.cooling, description: 'Cooled water from the pump, with a branch into the jacket of every cylinder.' },
  waterRailOut: { name: 'Water outlet rail', system: S.cooling, description: 'Collects the heated water from the heads.' },
  waterPipe: { name: 'Water pipe', system: S.cooling, description: 'Between the engine and the radiators.' },
  thermostat: {
    name: 'Thermostat',
    system: S.cooling,
    description: 'Below about 71 °C it sends the water straight back to the pump so that the engine warms quickly. Above that it opens the way to the radiators by degrees.',
  },
  radiator: {
    name: 'Radiators',
    system: S.cooling,
    description: 'At full power the engine gives nearly as much heat to its cooling water as it gives work to the alternator: about a megawatt, to be handed to the air here.',
  },
  radiatorFan: {
    name: 'Radiator fan',
    system: S.cooling,
    description: 'Two fans, switched in one after the other as the water warms. Together they take about sixty kilowatts from the engine.',
  },
  coolant: { name: 'Cooling water', system: S.cooling, description: 'Treated water between liner and jacket.' },

  // ── electrical ──
  alternator: {
    name: 'Traction alternator',
    system: S.electrical,
    description:
      'The whole output of the engine becomes three-phase current here. In a locomotive it is rectified and fed to the motors on the axles: there is no gearbox and no clutch, and the engine never touches the wheels. How hard the alternator loads the engine is set by the current in its field.',
  },
  alternatorRotor: {
    name: 'Alternator rotor',
    system: S.electrical,
    description: 'A ring of electromagnets, the field poles, turning inside the stator winding. A stronger field means more current drawn for the same speed, and a harder pull on the crankshaft.',
  },
  exciter: {
    name: 'Exciter',
    system: S.electrical,
    description: 'Supplies the field current. The load regulator works on it: when the governor reports that the engine has no more fuel to give, the field is weakened until the engine can hold its speed again.',
  },
  terminals: { name: 'Terminal box', system: S.electrical, description: 'Where the output of the stator winding leaves the machine.' },
  busCable: { name: 'Power cables', system: S.electrical, description: 'Carry the output to the resistors: over two megawatts at full power.' },
  loadBank: {
    name: 'Resistor bank',
    system: S.bench,
    description: 'Stands in for the traction motors on the test bed. A locomotive carries the same thing on its roof for dynamic braking, where the motors work as generators and the train is slowed by turning its energy into heat.',
  },
  grid: {
    name: 'Resistor grids',
    system: S.bench,
    description: 'Ribbons of heat-resisting alloy. At full power they turn two megawatts into heat and glow dull red.',
  },
  gridFan: { name: 'Grid blower', system: S.bench, description: 'Carries the heat of the resistors away.' },
  starter: {
    name: 'Starting motors',
    system: S.electrical,
    description: 'Two electric motors that throw their pinions into the ring gear and turn the engine at about a hundred revolutions a minute. They draw well over a thousand amperes and must not be kept at it for long.',
  },
  battery: {
    name: 'Batteries',
    system: S.electrical,
    description: 'Thirty-two lead-acid cells: 64 volts. They work the controls, the fuel transfer pump and the pre-lubrication pump, and turn the starting motors.',
  },
  cable: { name: 'Starting cables', system: S.electrical, description: 'As thick as a wrist, for the current of the starting motors.' },

  // ── test bed ──
  skid: { name: 'Skid', system: S.bench, description: 'Engine and alternator are bolted to one steel underframe so that they stay in line.' },
  figure: { name: 'For scale', system: S.bench, description: 'A person 1.75 m tall. The engine is drawn at three tenths of its size, like everything round it.' },
};
