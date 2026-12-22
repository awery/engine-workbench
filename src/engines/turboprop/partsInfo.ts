import type { PartText } from '../shared/rigkit';

/**
 * What the operator is told about each part of the turboprop when pointing at
 * it. Kept apart from the 3D code so the text can be read and edited as text.
 */

const S = {
  intake: 'Intake',
  compressor: 'Compressor',
  combustion: 'Combustion',
  turbines: 'Turbines',
  exhaust: 'Exhaust',
  gearbox: 'Reduction gearbox',
  propeller: 'Propeller',
  controls: 'Engine controls',
  fuel: 'Fuel system',
  starting: 'Starting and ignition',
  oil: 'Lubrication',
  accessories: 'Accessories',
  stand: 'Test stand',
};

export const PART_TEXT: Record<string, PartText> = {
  // ── intake ──
  screen: {
    name: 'Inlet screen',
    system: S.intake,
    description:
      'A wire mesh all round the inlet. In the aircraft the air arrives through a duct under the engine and fills the space behind this screen; on the stand it is drawn straight in from the room. The screen keeps out anything big enough to damage the compressor blades.',
  },
  inletCase: {
    name: 'Inlet case',
    system: S.intake,
    description:
      'The rear casting of the engine. Its back wall carries the accessory gearbox, its centre body carries the front bearing of the gas generator, and its front wall is shaped as a bellmouth that turns the air, coming in from all round, forward into the compressor. The oil tank is cast into it.',
  },

  // ── compressor ──
  axialBlades: {
    name: 'Axial compressor rotor',
    system: S.compressor,
    description:
      'Three rows of small blades on a drum, ahead of the centrifugal impeller. Each row speeds the air up and its stator turns that speed into pressure. Together the three rows roughly double the pressure before the impeller takes over.',
  },
  axialStators: {
    name: 'Axial compressor stators',
    system: S.compressor,
    description: 'Fixed vanes behind each row of rotor blades. They slow the air down, which raises its pressure, and straighten it for the next row.',
  },
  impeller: {
    name: 'Centrifugal impeller',
    system: S.compressor,
    description:
      'The last and largest stage of the compressor: a disc with curved vanes that takes the air in near the shaft and flings it outward at the rim, at more than five hundred metres a second. Half its vanes start a third of the way out (splitter vanes), so the passages do not become too wide toward the rim.',
  },
  diffuser: {
    name: 'Diffuser',
    system: S.compressor,
    description:
      'A ring of wedge-shaped vanes round the impeller tip. The air leaves the impeller very fast and the vanes slow it down in widening passages, which turns most of that speed into pressure: about eight times atmospheric at full power. From here the air fills the gas generator case.',
  },
  compressorCase: {
    name: 'Compressor case',
    system: S.compressor,
    description: 'Surrounds the axial stages and the impeller, with a small clearance over the blade tips. Behind the impeller it forms the rear wall of the diffuser.',
  },
  bleedValve: {
    name: 'Compressor bleed valve',
    system: S.compressor,
    description:
      'A valve on the gas generator case that lets some compressed air out to the room at low gas generator speed. The axial stages and the impeller are only matched near full speed; below about 80 % Ng the front stages would stall without it. A capsule inside feels the pressure ratio and closes the valve as the speed rises.',
  },

  // ── shafts and bearings ──
  ggShaft: {
    name: 'Gas generator shaft',
    system: S.compressor,
    description:
      'Ties the compressor turbine to the compressor, and at its rear end drives the accessory gearbox. It turns at 37,500 rpm at 100 % Ng. It has no mechanical connection to the propeller at all.',
  },
  no1Bearing: {
    name: 'No. 1 bearing',
    system: S.oil,
    description: 'Ball bearing at the front of the gas generator, in the centre body of the inlet case. It takes the thrust of the compressor as well as its weight.',
  },
  no2Bearing: {
    name: 'No. 2 bearing',
    system: S.oil,
    description: 'Roller bearing between the impeller and the compressor turbine, carried on a cone from the diffuser. It sits close to the hot section and its oil is the hottest in the engine.',
  },

  // ── combustion ──
  ggCase: {
    name: 'Gas generator case',
    system: S.combustion,
    description:
      'The pressure vessel round the combustion section. Air from the diffuser fills it at compressor delivery pressure and runs forward along the outside of the flame tube, cooling it, before entering it through rows of holes. The engine mount ring clamps round its rear.',
  },
  flameTube: {
    name: 'Flame tube',
    system: S.combustion,
    description:
      'An annular combustion chamber of thin heat-resisting sheet. Its closed end, the dome, faces forward. Air enters through the rows of holes: the first rows feed the flame, the large holes further back mix in cold air so the gas reaches the turbine below its temperature limit. The gas runs backward inside it, and at the rear the exit duct turns it right round and inward to the compressor turbine.',
  },
  fuelNozzles: {
    name: 'Fuel nozzles',
    system: S.fuel,
    description: 'Fourteen nozzles enter the flame tube through its outer wall near the dome. Each sprays a fine cone of fuel, which the swirling air breaks up and carries into the flame.',
  },
  manifold: {
    name: 'Fuel manifold',
    system: S.fuel,
    description: 'A ring of pipe round the gas generator case that shares the fuel from the fuel control unit between the fourteen nozzles.',
  },
  igniters: {
    name: 'Igniter plugs',
    system: S.starting,
    description:
      'Two spark igniters low in the flame tube, one each side. They fire only for starting, or continuously when the ignition is switched on in icing, heavy rain or turbulence, so that a flame-out relights at once. Once the flame is established it keeps itself alight.',
  },
  exciter: {
    name: 'Ignition exciter',
    system: S.starting,
    description: 'Stores energy from the aircraft battery in a capacitor and discharges it across the igniter plugs several times a second. A weak battery means weak sparks and a slow light-up.',
  },
  ignitionLeads: {
    name: 'Ignition leads',
    system: S.starting,
    description: 'Screened high-tension leads from the exciter to the two plugs.',
  },

  // ── turbines ──
  ctVanes: {
    name: 'Compressor turbine vanes',
    system: S.turbines,
    description:
      'The vane ring at the entry to the compressor turbine. It speeds the gas up and aims it at the blades. It meets the hottest gas in the engine, over 1000 °C at full power, and is the part that suffers first from a hot start.',
  },
  ctRotor: {
    name: 'Compressor turbine',
    system: S.turbines,
    description:
      'A single-stage turbine on the gas generator shaft. It takes from the gas just the power the compressor needs, a little over half of the energy available, and nothing for the propeller.',
  },
  ittProbes: {
    name: 'ITT probes',
    system: S.turbines,
    description:
      'Eight thermocouples between the compressor turbine and the power turbine, wired together so that their reading is an average. The gas entering the compressor turbine is too hot to measure reliably; this temperature, interturbine temperature or ITT, follows it closely and is the one the pilot watches against its limit.',
  },
  ptVanes: {
    name: 'Power turbine vanes',
    system: S.turbines,
    description: 'The vane ring that turns the gas leaving the compressor turbine and aims it at the power turbine blades.',
  },
  ptRotor: {
    name: 'Power turbine',
    system: S.turbines,
    description:
      'A turbine on a shaft of its own, free of the gas generator: the gas is the only thing that couples them. It drives the propeller through the reduction gearbox at 30,000 rpm at 100 %. Because it is free, the propeller can be governed at its own speed whatever the gas generator is doing, and the starter only has to turn the gas generator.',
  },
  turbineShroud: {
    name: 'Turbine shroud',
    system: S.turbines,
    description: 'The ring round both turbines, with a fine clearance over the blade tips. With the inner platforms of the vane rings it forms the annulus the gas flows through.',
  },

  // ── exhaust ──
  exhaustDuct: {
    name: 'Exhaust duct',
    system: S.exhaust,
    description:
      'Collects the gas leaving the power turbine and slows it down, then lets it out sideways through two stacks. The gas still has some energy here; the stacks are angled back so that it adds a little thrust. The housing in the middle carries the power turbine shaft on two bearings.',
  },
  stacks: {
    name: 'Exhaust stacks',
    system: S.exhaust,
    description: 'Two short pipes, one each side, that turn the exhaust back along the nacelle. At full power the gas leaves at about 600 °C and a little over 100 m/s.',
  },
  exhaustStruts: {
    name: 'Exhaust duct struts',
    system: S.exhaust,
    description: 'Four struts across the exhaust duct hold the bearing housing of the power turbine shaft. They stand between the stack openings.',
  },
  ptShaft: {
    name: 'Power turbine shaft',
    system: S.gearbox,
    description: 'Runs forward from the power turbine, through the middle of the exhaust duct, to the sun gear of the first gearbox stage.',
  },
  no3Bearing: {
    name: 'No. 3 bearing',
    system: S.oil,
    description: 'Roller bearing at the rear of the power turbine shaft, in the middle of the exhaust duct.',
  },
  no4Bearing: {
    name: 'No. 4 bearing',
    system: S.oil,
    description: 'Ball bearing at the front of the power turbine shaft. It holds the shaft against the axial push of the power turbine.',
  },

  // ── reduction gearbox ──
  rgbCase: {
    name: 'Reduction gearbox',
    system: S.gearbox,
    description:
      'Turns 30,000 rpm of the power turbine into 2000 rpm at the propeller, 15 : 1, in two planetary stages: 4 : 1 then 3.75 : 1. Planetary stages keep the gearbox short and the propeller shaft in line with the engine, and share the load between three planets each.',
  },
  sun1: {
    name: 'First-stage sun gear',
    system: S.gearbox,
    description: 'On the end of the power turbine shaft. It drives the three first-stage planets at power turbine speed.',
  },
  planets1: {
    name: 'First-stage planet gears',
    system: S.gearbox,
    description: 'Three planets run between the sun gear and the fixed ring gear, carrying their carrier round at a quarter of the sun gear speed.',
  },
  ring1: {
    name: 'First-stage ring gear',
    system: S.gearbox,
    description:
      'Held in the casing by helical splines rather than fixed solid. The reaction to the torque pushes it forward against the torque meter piston, so the torque at the propeller can be read as an oil pressure.',
  },
  carrier1: {
    name: 'First-stage carrier',
    system: S.gearbox,
    description: 'Carries the first-stage planets and turns the second-stage sun gear through a short hollow shaft.',
  },
  sun2: {
    name: 'Second-stage sun gear',
    system: S.gearbox,
    description: 'Driven by the first-stage carrier at 7,500 rpm at 100 %.',
  },
  planets2: {
    name: 'Second-stage planet gears',
    system: S.gearbox,
    description: 'Three larger planets, which carry the full torque of the propeller: about 3,600 N m at the limit.',
  },
  ring2: {
    name: 'Second-stage ring gear',
    system: S.gearbox,
    description:
      'Bolted solid in the gearbox casing. Held still, it makes the second-stage planets walk round it and carry their carrier, and the propeller shaft, round at a quarter of the speed of the sun gear and a little more.',
  },
  carrier2: {
    name: 'Propeller shaft',
    system: S.gearbox,
    description: 'The second-stage carrier and the propeller shaft in one forging, ending in the flange the propeller bolts to. It carries the thrust of the propeller into the casing.',
  },
  torqueMeter: {
    name: 'Torque meter',
    system: S.controls,
    description:
      'A piston and oil chamber behind the first-stage ring gear. The forward push of the ring gear is balanced by oil pressure, and a transmitter on the casing turns that pressure into the torque reading. Torque is one of the three limits of the engine: the gearbox and the propeller are only built for so much, whatever the turbine could give.',
  },
  chipDetector: {
    name: 'Chip detector',
    system: S.oil,
    description: 'A magnetic plug in the bottom of the gearbox. Steel particles shed by a failing gear or bearing collect on it and close an electrical circuit, which lights the CHIP warning.',
  },
  governor: {
    name: 'Propeller governor',
    system: S.controls,
    description:
      'A flyweight governor driven from the propeller shaft, with its own oil pump. It meters oil to the propeller to hold the propeller speed set by the propeller lever, changing blade angle as the power changes. In its body are the beta valve, which takes over blade angle directly when the power lever is in the beta range, and the power turbine governor, which cuts fuel if the propeller runs too fast with the blades at their lowest angle.',
  },
  governorLever: {
    name: 'Governor speed lever',
    system: S.controls,
    description: 'Moved by the propeller lever in the cockpit. Its travel sets the propeller speed, 1600 to 2000 rpm; at the back of its travel it opens the feathering valve.',
  },
  overspeedGovernor: {
    name: 'Overspeed governor',
    system: S.controls,
    description: 'A second, simpler governor that does nothing until the propeller exceeds its speed limit by a few per cent. Then it dumps oil from the hub so the blades coarsen and the propeller slows, whatever the main governor is doing.',
  },
  betaLinkage: {
    name: 'Reversing lever and carbon block',
    system: S.controls,
    description: 'A block riding on the beta ring feels where the blades actually are and feeds that back to the beta valve, so that in the beta range the blade angle follows the power lever directly.',
  },

  // ── propeller ──
  blade: {
    name: 'Propeller blade',
    system: S.propeller,
    description:
      'One of four blades, 2.5 m tip to tip. The blades turn in the hub through a hundred degrees: from about -14 ° in full reverse, through fine pitch on the ground and the flight range, to 86 ° feathered, edge-on to the air, when the engine is stopped in flight.',
  },
  hub: {
    name: 'Propeller hub',
    system: S.propeller,
    description: 'Holds the four blades in bearings that let them turn about their own axes. Links inside the hub turn them together as the servo piston moves.',
  },
  spinner: {
    name: 'Spinner',
    system: S.propeller,
    description: 'The streamlined cover over the hub and the pitch-change mechanism.',
  },
  servo: {
    name: 'Pitch change servo',
    system: S.propeller,
    description:
      'A piston in a cylinder in front of the hub. Oil pressure from the governor pushes it forward and the blades toward fine pitch and reverse. A strong spring inside, and counterweights on the blades, push them the other way, toward feather: if oil is lost, the propeller feathers itself.',
  },
  betaRing: {
    name: 'Beta ring',
    system: S.propeller,
    description: 'A ring behind the hub, joined to the servo piston by rods, so that it moves fore and aft with the blade angle. The carbon block of the reversing linkage rides on it.',
  },

  // ── accessories ──
  agb: {
    name: 'Accessory gearbox',
    system: S.accessories,
    description: 'At the very back of the engine, driven by the gas generator shaft. It turns the starter-generator, the fuel pump and fuel control, the oil pumps and the gas generator speed (Ng) tachometer.',
  },
  starter: {
    name: 'Starter-generator',
    system: S.starting,
    description:
      'One machine for two jobs. For a start it is an electric motor: it turns the gas generator alone, the propeller stays still until the gas begins to drive the power turbine. Above about 50 % Ng the engine accelerates by itself and the starter is switched off. Running, the same machine is the generator that charges the battery.',
  },
  fuelPump: {
    name: 'Engine-driven fuel pump',
    system: S.fuel,
    description: 'A gear pump on the accessory gearbox. It delivers far more fuel than the engine burns; the fuel control unit sends back what is not wanted. Without the boost pump in the tank it can still draw fuel, but less of it.',
  },
  fcu: {
    name: 'Fuel control unit',
    system: S.fuel,
    description:
      'A hydromechanical computer. It governs the gas generator speed asked for by the power lever, limits how fast fuel may be added (acceleration schedule) or taken away (deceleration schedule) against compressor delivery pressure, and contains the cut-off valve worked by the condition lever. Its schedules guard against surge and flame-out, not against a hot start.',
  },
  fcuLever: {
    name: 'Power lever arm',
    system: S.controls,
    description: 'Moved by the power lever. Forward of idle it asks for gas generator speed; behind idle it works the beta valve instead and, further back, raises Ng again to give reverse thrust.',
  },
  cutoffArm: {
    name: 'Condition lever arm',
    system: S.controls,
    description: 'Moved by the condition lever: cut-off shuts the fuel off completely, low idle and high idle set the lowest speed the gas generator may run at.',
  },
  tacho: {
    name: 'Ng tachometer generator',
    system: S.accessories,
    description: 'A small generator whose frequency gives the gas generator speed, Ng, in per cent.',
  },
  oilTank: {
    name: 'Oil tank',
    system: S.oil,
    description: 'The tank is cast into the inlet case and holds about 9 litres. The filler neck and dipstick stand on top of the accessory gearbox.',
  },
  oilFilter: {
    name: 'Oil filter',
    system: S.oil,
    description: 'Cleans the pressure oil before it goes to the bearings, the gearbox and the propeller governor.',
  },
  oilCooler: {
    name: 'Oil cooler',
    system: S.oil,
    description:
      'A radiator in the propeller slipstream under the gearbox. Most of the heat in the oil comes from the reduction gearbox and the hot bearings; with the propeller feathered or stopped on the ground, little air passes and the oil warms up.',
  },
  fuelLine: {
    name: 'Fuel line',
    system: S.fuel,
    description: 'From the tank to the engine-driven pump, and from the fuel control unit forward to the manifold.',
  },
  p3Line: {
    name: 'P3 sensing line',
    system: S.fuel,
    description: 'Carries compressor delivery pressure to the bellows in the fuel control unit. The acceleration and deceleration schedules are set against it, because the air the engine can burn fuel in rises with it.',
  },
  pyLine: {
    name: 'Py air line',
    system: S.controls,
    description:
      'An air signal line between the fuel control unit and the power turbine governor. The governor bleeds this air off to reduce fuel when the propeller overspeeds. A leak in it does the same thing all the time: the fuel control loses its demand and the gas generator rolls back toward idle.',
  },
  oilLine: {
    name: 'Oil lines',
    system: S.oil,
    description: 'Pressure oil from the pump in the accessory gearbox forward to the reduction gearbox, the power turbine bearings and the propeller governor, and through the cooler; scavenge oil back to the tank.',
  },

  // ── test stand ──
  mount: {
    name: 'Engine mount ring',
    system: S.stand,
    description: 'Holds the engine by four pads on the rear of the gas generator case, through rubber isolators. In the aircraft the same ring is carried by a tubular frame from the firewall.',
  },
  stand: {
    name: 'Test stand',
    system: S.stand,
    description: 'A steel frame on the floor that carries the mount ring and a cradle under the accessory gearbox. It takes the propeller thrust and torque.',
  },
  tank: {
    name: 'Fuel tank',
    system: S.stand,
    description: 'Jet fuel for the stand, 380 litres. At full power the engine burns about 270 kg an hour.',
  },
  tankPump: {
    name: 'Boost pump',
    system: S.fuel,
    description: 'An electric pump in the tank that feeds the engine-driven pump under pressure, so that it never runs short of fuel or draws in vapour. Needed for starting and at high power.',
  },
  fuel: {
    name: 'Fuel',
    system: S.stand,
    description: 'Kerosene-type jet fuel, about 0.8 kg a litre: a full tank lasts a little over an hour at full power.',
  },
  battery: {
    name: 'Battery',
    system: S.stand,
    description: '24 V, 42 Ah. It cranks the starter, which draws several hundred amperes at first, and powers the ignition. The voltage sags during the start; a weak battery cranks slowly, sparks weakly and can let the start get too hot.',
  },
  starterCable: {
    name: 'Starter cable',
    system: S.stand,
    description: 'Heavy cable from the battery to the starter-generator, through the starter relay.',
  },
};
