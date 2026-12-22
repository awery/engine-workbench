import type { PartText } from '../shared/rigkit';

/**
 * What the operator is told about each part of the turbofan when pointing at
 * it. Kept apart from the 3D code so the text can be read and edited as text.
 */

const S = {
  fan: 'Fan',
  bypass: 'Bypass duct',
  booster: 'Booster',
  compressor: 'Core compressor',
  combustion: 'Combustor',
  turbines: 'Turbines',
  exhaust: 'Exhaust',
  rotors: 'Rotors',
  reverser: 'Thrust reverser',
  nacelle: 'Nacelle',
  fuel: 'Fuel system',
  starting: 'Starting and ignition',
  air: 'Bleed air',
  oil: 'Lubrication',
  accessories: 'Accessories and control',
  cell: 'Test cell',
};

export const PART_TEXT: Record<string, PartText> = {
  // ── fan and nacelle ──
  inletCowl: {
    name: 'Intake cowl',
    system: S.nacelle,
    description:
      'The front of the nacelle. Its thick, rounded lip lets the air turn in smoothly from every side when the engine stands still and draws its air from all round it, and its inside is lined with sound-absorbing panels that soak up the fan’s noise before it leaves the intake.',
  },
  spinner: {
    name: 'Spinner',
    system: S.fan,
    description: 'The cone on the front of the fan. It turns with the fan and parts the air smoothly round the hub. Its stripe lets the ground crew see at a glance whether the fan is turning.',
  },
  fan: {
    name: 'Fan blades',
    system: S.fan,
    description:
      'Twenty-four wide blades, each nearly half a metre long, twisted from nearly along the axis at the root to nearly across the stream at the tip, because the tips move more than twice as fast as the roots. At full speed the tips pass the air faster than sound, which gives the engine its buzz-saw note. Most of the air they move goes round the core: it gives about three quarters of the thrust.',
  },
  fanDisc: {
    name: 'Fan disc and booster drum',
    system: S.rotors,
    description: 'The disc that holds the fan blades by their dovetail roots, and the drum behind it that carries the three rows of booster blades. Both are bolted to the front of the low-pressure shaft and turn with the fan.',
  },
  fanCase: {
    name: 'Fan case',
    system: S.fan,
    description:
      'A thick ring round the fan with a wrap of tough fibre over it: if a blade breaks off at full speed it must be caught here and not pass through the nacelle. The gap between the blade tips and the abradable lining inside it is a couple of millimetres; the blades wear their own groove in it.',
  },
  ogv: {
    name: 'Outlet guide vanes',
    system: S.bypass,
    description: 'A ring of fixed vanes behind the fan in the bypass stream. The fan leaves the air swirling round the engine; these vanes straighten it, so that its energy goes into thrust and not into spinning the jet.',
  },
  fanStruts: {
    name: 'Fan frame',
    system: S.bypass,
    description:
      'Thick struts across both streams that join the fan case to the core: the engine hangs from the aircraft by them. They are hollow: the bottom one carries the drive shaft to the accessory gearbox, oil pipes, fuel pipes and the igniter leads.',
  },
  bypassDuct: {
    name: 'Bypass duct inner wall',
    system: S.bypass,
    description: 'The splitter, a sharp ring that parts the stream behind the fan root, and the smooth inner wall of the bypass duct. About five times as much air goes outside it as into the core.',
  },
  fanCowl: {
    name: 'Fan cowl doors',
    system: S.nacelle,
    description: 'Two light doors, hinged at the top, that close round the fan case and the accessories on it. They are opened for servicing; the latches along the bottom are checked shut before every flight.',
  },
  pylon: {
    name: 'Pylon',
    system: S.nacelle,
    description: 'The strut that holds the engine under the wing. Here it is bolted to the test cell’s thrust frame instead. It carries the fuel, the bleed air, the hydraulics and the wiring between the engine and the aircraft.',
  },
  bifurcation: {
    name: 'Upper bifurcation',
    system: S.bypass,
    description: 'A fairing across the top of the bypass duct that carries the pylon’s loads, the bleed-air duct and the services through the cold stream to the core without disturbing it.',
  },

  // ── booster and core compressor ──
  booster: {
    name: 'Booster',
    system: S.booster,
    description:
      'Three small compressor stages behind the fan root, on the low-pressure shaft. The fan root alone cannot compress the core air much, because the blades move slowly there; the booster raises it to about two and a half times atmospheric before the core compressor takes it.',
  },
  boosterVanes: {
    name: 'Booster stator vanes',
    system: S.booster,
    description: 'Fixed vanes between the booster’s rotor rows: they slow the air and turn its speed into pressure, and set it up for the next row.',
  },
  vbv: {
    name: 'Variable bleed valves',
    system: S.booster,
    description:
      'Doors round the duct between the booster and the core compressor. The two compressors turn on different shafts: at low core speed, and while the core slows faster than the fan, the booster pushes more air than the core will swallow and would stall. The doors then open and dump the excess into the bypass stream.',
  },
  hpRotor: {
    name: 'High-pressure rotor',
    system: S.rotors,
    description:
      'The core compressor’s drum with its nine rows of blades, the shaft through the middle of the combustor, and the high-pressure turbine disc: one stiff, light rotor that spins at over fourteen thousand revolutions a minute. It turns on its own bearings round the low-pressure shaft, which passes through its middle.',
  },
  hpcBlades: {
    name: 'Core compressor blades',
    system: S.compressor,
    description: 'Nine rows of rotor blades, each a little shorter than the last as the air is squeezed into less room. Together they raise the pressure about eleven times; with the fan and booster ahead of them the air reaches the combustor at nearly thirty times atmospheric.',
  },
  hpcStators: {
    name: 'Core compressor stators',
    system: S.compressor,
    description: 'The fixed vanes behind every row of rotor blades. Each row slows the air and turns its speed into pressure, then straightens it for the next row.',
  },
  vsv: {
    name: 'Variable stator vanes',
    system: S.compressor,
    description:
      'The inlet guide vanes and the first three rows of stators can be turned on their own axes. A ring round the case moves each row together. At low speed they are closed down, so that the front stages do not take more air than the rear stages can pass; if their rigging is out the compressor works too close to surge.',
  },
  coreCasing: {
    name: 'Core casings',
    system: S.compressor,
    description: 'The booster case, the front frame, the compressor case, the combustor case and the turbine cases, bolted flange to flange. The combustor case holds the full delivery pressure, up to about thirty bar, and the gas inside it at over 500 °C.',
  },
  hpcRibs: {
    name: 'Compressor case ribs',
    system: S.compressor,
    description: 'Stiffening rings round the compressor case over each row of stators, which keep it round as it heats and the pressure inside it rises, and so keep the tip gaps small.',
  },
  bleedValve: {
    name: 'High-pressure bleed valve',
    system: S.air,
    description: 'Takes air from the core compressor for the aircraft: to pressurise and warm the cabin, to keep ice off the wings and the nacelle lip, and to start the other engine. Every kilogram taken has been compressed and then not burned, so the engine needs more fuel and runs hotter for the same thrust.',
  },
  bleedDuct: {
    name: 'Bleed-air duct',
    system: S.air,
    description: 'Carries the compressed air up through the bifurcation and the pylon to the aircraft’s air conditioning packs and anti-icing system.',
  },

  // ── combustor ──
  liner: {
    name: 'Combustor liner',
    system: S.combustion,
    description:
      'A ring-shaped chamber of thin heat-resisting alloy. Only about a third of the air enters at the dome, where it burns with the fuel near 2000 °C; the rest comes in through the rows of holes along the walls, first to finish the burning and then to cool the gas to a temperature the turbine can bear. A film of air along the inside keeps the metal itself below its melting point.',
  },
  fuelNozzles: {
    name: 'Fuel nozzles',
    system: S.combustion,
    description: 'Twenty nozzles round the combustor dome, each spraying a fine cone of fuel into a swirl of air so that it mixes and burns in a short, stable flame. They are fed from the manifold outside the case.',
  },
  manifold: {
    name: 'Fuel manifold',
    system: S.fuel,
    description: 'A ring of pipe round the combustor case that shares the metered fuel equally between the twenty nozzles.',
  },
  igniters: {
    name: 'Igniter plugs',
    system: S.starting,
    description: 'Two plugs that reach into the combustor. Each gives a heavy spark a couple of times a second during the start, and in continuous ignition for take-off, landing and heavy rain, when a flame-out must be relit at once.',
  },
  exciter: {
    name: 'Ignition exciters',
    system: S.starting,
    description: 'Two boxes on the fan case that store energy in a capacitor and discharge it through the plugs: several joules a spark, much more than a car’s, so that the spark lights fuel at the cold, low pressures of a start.',
  },
  ignitionLeads: {
    name: 'Igniter leads',
    system: S.starting,
    description: 'Shielded high-tension cables from the exciters down through the bottom strut of the fan frame to the plugs.',
  },

  // ── turbines ──
  hptNgv: {
    name: 'High-pressure turbine nozzle',
    system: S.turbines,
    description: 'A ring of hollow vanes that accelerates the gas from the combustor and aims it at the turbine blades. They stand in the hottest gas in the engine, hotter than the metal can bear; air from the compressor flows through them and out through rows of fine holes to cool them.',
  },
  hptBlades: {
    name: 'High-pressure turbine blades',
    system: S.turbines,
    description: 'Eighty blades of a single crystal of nickel alloy, hollow and air-cooled. This one stage drives the whole core compressor: about 25 MW at take-off. If the gas runs hotter than they can stand, they creep, crack and burn away.',
  },
  lptNozzles: {
    name: 'Low-pressure turbine nozzles',
    system: S.turbines,
    description: 'The fixed vanes ahead of each low-pressure turbine row, which turn the gas onto the blades. The passage grows larger from stage to stage as the gas expands.',
  },
  lptBlades: {
    name: 'Low-pressure turbine blades',
    system: S.turbines,
    description: 'Four stages of long blades on a drum that drives the fan and the booster through the low-pressure shaft. The fan takes so much power that most of the gas’s remaining energy is taken here, and the core jet leaves slower and cooler than a turbojet’s.',
  },
  lptDrum: {
    name: 'Low-pressure turbine drum',
    system: S.rotors,
    description: 'The discs of the four low-pressure turbine stages, bolted into one drum, and the cone that joins it to the low-pressure shaft.',
  },
  lpShaft: {
    name: 'Low-pressure shaft',
    system: S.rotors,
    description:
      'A long slim shaft that runs right through the middle of the core, from the turbine at the back to the fan at the front. It turns about a third as fast as the core: the fan’s tips must not go much faster than sound, while the core’s small blades need speed to do their work.',
  },
  clearanceControl: {
    name: 'Turbine clearance control',
    system: S.turbines,
    description: 'Pipes round the turbine case that spray it with cool fan air in the cruise, so that it shrinks and the blade tips run closer to it: less gas slips past the blades unused.',
  },
  egtProbes: {
    name: 'EGT thermocouples',
    system: S.turbines,
    description: 'Nine probes in the gas between the two turbines, wired together so that they read the average. This exhaust gas temperature is the pilots’ view of how hot the turbine is running; the hottest gas, before the high-pressure turbine, is too hot to measure in service.',
  },
  rearFrame: {
    name: 'Turbine rear frame',
    system: S.exhaust,
    description: 'Struts across the core exhaust behind the last turbine: they hold the rear bearing, straighten the swirl in the gas, and carry the back of the engine’s weight to the mounts.',
  },
  plug: {
    name: 'Exhaust plug',
    system: S.exhaust,
    description: 'The cone in the middle of the core nozzle that shapes the hot jet as it leaves.',
  },
  coreCowl: {
    name: 'Core cowl and nozzle',
    system: S.exhaust,
    description: 'The smooth cowl round the hot core, washed by the bypass stream on its outside, which ends in the core nozzle. At take-off the hot jet leaves here at over 500 °C, inside the ring of cold fan air.',
  },
  innerCasings: {
    name: 'Inner casings and sumps',
    system: S.oil,
    description: 'The oil-tight sumps round the bearings, the walls of the inner duct between the booster and the core compressor, and the inner wall of the combustor case.',
  },

  // ── bearings and drives ──
  fanBearings: {
    name: 'Fan bearings',
    system: S.rotors,
    description: 'A ball bearing that takes the fan’s pull, the thrust of the whole low-pressure rotor, and a roller bearing just behind it. They run in an oil-tight sump behind the fan.',
  },
  coreBearings: {
    name: 'Core bearings',
    system: S.rotors,
    description: 'A ball bearing at the front of the high-pressure rotor that takes its thrust and holds it in place, and a roller bearing behind the turbine. The rear one runs between the two shafts, inside the hottest part of the engine.',
  },
  rearBearing: {
    name: 'Rear bearing',
    system: S.rotors,
    description: 'The roller bearing in the turbine rear frame that holds the back of the low-pressure shaft.',
  },
  radialDrive: {
    name: 'Accessory drive',
    system: S.accessories,
    description: 'A bevel gear on the front of the high-pressure rotor drives a shaft down through the bottom strut of the fan frame to a transfer gearbox, and on to the accessory gearbox. The starter turns the core through the same shafts.',
  },
  gearbox: {
    name: 'Accessory gearbox',
    system: S.accessories,
    description: 'A curved casting under the fan case that carries the starter, the generator, the fuel pump and the oil pump, each geared to the core’s speed. The fan case is cool, so the accessories ride there and not on the hot core.',
  },

  // ── reverser ──
  sleeve: {
    name: 'Translating sleeve',
    system: S.reverser,
    description:
      'The back half of the nacelle can slide aft on rails. It is the outer wall of the bypass duct; when it moves back it opens a ring of cascades and, through links, swings the blocker doors down across the duct. It can only move with the aircraft on the ground and the engine at idle.',
  },
  cascades: {
    name: 'Cascades',
    system: S.reverser,
    description: 'Rings of curved vanes that are hidden inside the sleeve in flight. When the sleeve opens, the bypass air blocked in the duct escapes through them and is turned forward: the engine pushes backward, with the core still pushing forward.',
  },
  blockerDoors: {
    name: 'Blocker doors',
    system: S.reverser,
    description: 'Eleven doors that lie flat in the wall of the bypass duct and swing across it as the sleeve moves back, closing the duct so that the fan air has to leave through the cascades. There is none at the top, where the bifurcation crosses the duct.',
  },
  reverserActuators: {
    name: 'Reverser actuators',
    system: S.reverser,
    description: 'Hydraulic jacks that drive the sleeve, with locks that hold it stowed. They take their pressure from the engine-driven pump, so the reverser needs the core turning.',
  },

  // ── fuel ──
  fuelPump: {
    name: 'Fuel pump',
    system: S.fuel,
    description: 'A gear pump on the accessory gearbox that raises the fuel to over 60 bar. It always delivers more than the engine needs; the metering unit takes what is wanted and sends the rest back.',
  },
  fmu: {
    name: 'Fuel metering unit',
    system: S.fuel,
    description: 'A valve moved by the electronic control that meters the fuel to the nozzles, and the shut-off valve worked by the start lever. The control never lets the flow rise faster than the core can accelerate without surging, nor fall faster than the flame can stand.',
  },
  fuelLine: {
    name: 'Fuel lines',
    system: S.fuel,
    description: 'From the test cell’s supply down the pylon to the pump, from the metering unit through the bottom strut of the fan frame to the manifold.',
  },

  // ── oil ──
  oilTank: {
    name: 'Oil tank',
    system: S.oil,
    description: 'About twenty litres of synthetic oil. The engine uses a little in every hour of running, lost through the bearing seals; the level is checked after every flight.',
  },
  oilPump: {
    name: 'Oil pump',
    system: S.oil,
    description: 'One pressure element sends oil to the bearings and gears; several scavenge elements draw it back out of the sumps, through a filter and a cooler that heats the fuel with it, to the tank.',
  },
  oilLine: {
    name: 'Oil lines',
    system: S.oil,
    description: 'Feed lines to the forward and aft sumps, and the scavenge lines back to the tank.',
  },

  // ── starting, control and electrics ──
  starter: {
    name: 'Air turbine starter',
    system: S.starting,
    description:
      'A small turbine on the accessory gearbox, driven by compressed air from the aircraft’s auxiliary power unit, a ground cart or the other engine. It turns the core up to about a quarter of its speed for light-off and helps it on until a clutch lets go just short of idle.',
  },
  startValve: {
    name: 'Start valve',
    system: S.starting,
    description: 'Opens to let bleed air to the starter while the start switch is in GRD, and shuts when the core reaches the cut-out speed. If it sticks open the starter is driven far beyond its rated speed by an engine that no longer needs it, until it fails.',
  },
  startDuct: {
    name: 'Start-air duct',
    system: S.starting,
    description: 'Carries air from the aircraft’s bleed duct in the pylon round the fan case to the start valve and the starter.',
  },
  generator: {
    name: 'Integrated drive generator',
    system: S.accessories,
    description: 'An alternator with its own constant-speed drive in one case: however fast the core turns, from idle to take-off, it runs the alternator at one speed, so that the aircraft gets 115 V at 400 Hz.',
  },
  eec: {
    name: 'Electronic engine control',
    system: S.accessories,
    description:
      'A computer in a box on the fan case, cooled by the air round it. From the thrust lever it works out the fan speed wanted and meters the fuel to hold it, within schedules that keep the core clear of surge, over-temperature and over-speed. It also sets the variable stator vanes and bleed valves. It runs on the aircraft’s power for the start and on its own alternator once the engine turns.',
  },
  transferGearbox: {
    name: 'Transfer gearbox',
    system: S.accessories,
    description: 'Where the radial shaft from the core turns through a right angle into the drive to the accessory gearbox.',
  },
  latches: {
    name: 'Cowl latches',
    system: S.nacelle,
    description: 'Latches that hold the fan cowl doors shut along the bottom of the nacelle.',
  },

  // ── test cell ──
  thrustFrame: {
    name: 'Thrust frame',
    system: S.cell,
    description: 'A frame of heavy beams hung from the roof of the test cell on flexure plates: they are stiff up and down, but let it move a fraction of a millimetre fore and aft. The engine pushes the frame against the load cell, which measures the thrust.',
  },
  loadCell: {
    name: 'Load cell',
    system: S.cell,
    description: 'Strain gauges in a steel link between the thrust frame and the cell’s structure. They read the thrust, forward or reverse, to a fraction of a percent.',
  },
  cellRoof: {
    name: 'Cell roof structure',
    system: S.cell,
    description: 'The girders of the test cell’s roof, from which the thrust frame hangs.',
  },
  airMain: {
    name: 'Start-air main',
    system: S.cell,
    description: 'Stands in for the aircraft’s auxiliary power unit: air at about three bar from the compressor plant behind the cell’s wall, run along the roof to a valve beside the pylon. The APU bleed switch opens the valve.',
  },
  airHose: {
    name: 'Start-air hose',
    system: S.cell,
    description: 'Carries the air from the main to the aircraft’s bleed duct in the pylon. It hangs slack, so that it carries none of the engine’s thrust past the load cell.',
  },
  harness: {
    name: 'Control-room cable',
    system: S.cell,
    description: 'Power for the engine control and ignition, and the data link that carries every reading to the control room behind the cell’s wall.',
  },
};
