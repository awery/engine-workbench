import type { PartText } from '../shared/rigkit';

/**
 * What the operator is told about each part of the turbojet when pointing at
 * it. Kept apart from the 3D code so the text can be read and edited as text.
 */

const S = {
  intake: 'Intake',
  compressor: 'Compressor',
  combustion: 'Combustion chamber',
  turbine: 'Turbine',
  exhaust: 'Exhaust',
  rotor: 'Rotor',
  fuel: 'Fuel system',
  starting: 'Starting and ignition',
  oil: 'Lubrication',
  accessories: 'Accessories',
  stand: 'Test stand',
};

export const PART_TEXT: Record<string, PartText> = {
  intake: {
    name: 'Intake casing',
    system: S.intake,
    description:
      'Leads the air to the compressor. On the test stand it carries a flared lip, so that air drawn in from all sides at standstill enters smoothly. Four hollow struts cross the duct: they hold the nose fairing and carry oil and the accessory drive through the airflow.',
  },
  nose: {
    name: 'Nose fairing',
    system: S.intake,
    description: 'A fixed bullet in the middle of the intake. It parts the air smoothly round the hub and houses the front bearing and the bevel gears that drive the accessories.',
  },
  frontStruts: {
    name: 'Intake struts',
    system: S.intake,
    description: 'Four streamlined struts hold the nose fairing in the middle of the intake. They are hollow: the bottom one carries the shaft that drives the accessory gearbox, the others oil pipes.',
  },
  igv: {
    name: 'Inlet guide vanes',
    system: S.compressor,
    description: 'A ring of fixed vanes that gives the air a slight swirl in the direction of rotation, so that it meets the first row of rotor blades at the right angle.',
  },
  drum: {
    name: 'Compressor rotor',
    system: S.compressor,
    description:
      'A drum built up from eight discs, each carrying a row of blades. It grows in diameter toward the back: as the air is squeezed it needs less room, so the passage narrows. The drum turns on the front bearing and is driven by the turbine through the main shaft.',
  },
  rotorBlades: {
    name: 'Rotor blades',
    system: S.compressor,
    description:
      'Each row of moving blades is a ring of small wings. They speed the air up and push it against rising pressure. One stage can only raise the pressure by about a quarter before the flow breaks away from the blades, which is why there are eight in a row.',
  },
  statorVanes: {
    name: 'Stator vanes',
    system: S.compressor,
    description: 'Fixed vanes behind every row of rotor blades. They slow the air down again, which turns the speed it was given into pressure, and they straighten it for the next row.',
  },
  compressorCasing: {
    name: 'Compressor casing',
    system: S.compressor,
    description: 'Holds the eight rings of stator vanes round the rotor. The gap between the blade tips and the casing is a fraction of a millimetre: air that leaks over the tips is work lost.',
  },
  bleedValve: {
    name: 'Bleed valve',
    system: S.compressor,
    description:
      'At low speed the front stages deliver more air than the rear stages can swallow, and the flow stalls: the compressor surges. This valve lets some air escape from the middle of the compressor, which gets the front stages moving. It closes by itself at about 80 % rpm, when the stages match again.',
  },
  diffuser: {
    name: 'Diffuser struts',
    system: S.compressor,
    description: 'Behind the last stage the passage widens and the air slows from about 150 m/s to a pace at which a flame can survive. Six struts cross it here and hold the inner casing with the centre bearing.',
  },
  mainCasing: {
    name: 'Combustion chamber casing',
    system: S.combustion,
    description:
      'The backbone of the engine: one casing that holds the diffuser, the combustion chamber and the turbine nozzle. It carries the full compressor pressure, and the engine hangs in the stand by the two trunnions on its sides.',
  },
  innerCasing: {
    name: 'Inner casing',
    system: S.combustion,
    description: 'The inner wall of the combustion chamber. It forms a tunnel round the main shaft, keeping the heat away from it, and carries the centre and rear bearings.',
  },
  flameTube: {
    name: 'Flame tube',
    system: S.combustion,
    description:
      'A ring-shaped sheet-metal can inside the chamber, where the burning takes place. Only about a quarter of the air enters at the front and burns with the fuel, at over 2000 °C. The rest flows along the outside, cooling the metal, and enters through the rows of holes: first to complete the burning, then to dilute the gas to a temperature the turbine can stand.',
  },
  burners: {
    name: 'Burners',
    system: S.combustion,
    description: 'Twelve nozzles spray the fuel as a fine cone into the front of the flame tube. Round each nozzle a ring of swirl vanes spins the air, which makes a pocket of returning hot gas that keeps the flame lit.',
  },
  manifold: {
    name: 'Fuel manifold',
    system: S.fuel,
    description: 'A ring pipe round the engine that shares the fuel out to the twelve burners.',
  },
  igniters: {
    name: 'Igniter plugs',
    system: S.starting,
    description: 'Two plugs reach into the flame tube. During the start they give heavy sparks, about two a second. Once the flame is burning it keeps itself alight and they are switched off.',
  },
  ignitionUnit: {
    name: 'High-energy ignition unit',
    system: S.starting,
    description: 'Charges a capacitor from the battery and discharges it through an igniter plug: a spark of several joules, strong enough to light cold kerosene spray in a gale.',
  },
  ignitionLeads: {
    name: 'Ignition leads',
    system: S.starting,
    description: 'Screened cables from the ignition unit to the two igniter plugs.',
  },
  ngv: {
    name: 'Nozzle guide vanes',
    system: S.turbine,
    description:
      'A ring of fixed vanes that turns the hot gas and speeds it up to about the speed of sound, aimed at the turbine blades. They see the hottest gas in the engine. The narrow passages between them also set how much gas the engine can pass, and with it the pressure in the chamber.',
  },
  turbineDisc: {
    name: 'Turbine disc',
    system: S.turbine,
    description: 'Carries the turbine blades. At full speed each blade pulls on it with a force of more than a tonne, while the rim is at several hundred degrees: the most highly stressed part of the engine.',
  },
  turbineBlades: {
    name: 'Turbine blades',
    system: S.turbine,
    description:
      'The gas pushes these round, and they drive the compressor: about three quarters of the energy of the gas is taken out here, some 4500 kW at full power. The blades run red hot. Their temperature is what limits the engine, and a few seconds of too much heat, as in a hot start, shortens their life or ends it.',
  },
  shaft: {
    name: 'Main shaft',
    system: S.rotor,
    description: 'A hollow shaft that joins the turbine to the compressor. Everything that turns in the engine turns together, at up to 13,800 rpm.',
  },
  frontBearing: {
    name: 'Front bearing',
    system: S.rotor,
    description: 'A ball bearing. Besides carrying the front of the rotor, it takes the end load: the compressor pulls the rotor forward and the turbine pushes it back, and the difference ends up here.',
  },
  centreBearing: {
    name: 'Centre bearing',
    system: S.rotor,
    description: 'A roller bearing behind the compressor. Rollers let the shaft slide a little as it grows with heat.',
  },
  rearBearing: {
    name: 'Rear bearing',
    system: S.rotor,
    description: 'A roller bearing just ahead of the turbine disc: the hottest bearing in the engine, kept alive by a steady flow of oil that carries the heat away.',
  },
  exhaustCone: {
    name: 'Exhaust cone',
    system: S.exhaust,
    description: 'Behind the turbine the gas flows in a ring. The cone lets the ring close gently into a full round jet and shields the back of the turbine disc from the hot gas.',
  },
  jetPipe: {
    name: 'Jet pipe and nozzle',
    system: S.exhaust,
    description:
      'The gas leaves the turbine at about 2.3 bar and 680 °C. The pipe narrows toward the nozzle, and in it that pressure turns into speed: about 560 m/s at full power. The thrust is the mass of gas thrown out each second times the speed it has gained.',
  },
  exhaustStruts: {
    name: 'Exhaust struts',
    system: S.exhaust,
    description: 'Hold the exhaust cone in the middle of the jet pipe and take out what swirl the turbine has left in the gas.',
  },
  egtProbes: {
    name: 'Exhaust thermocouples',
    system: S.exhaust,
    description: 'Six probes in the jet pipe, joined in a ring, measure the exhaust gas temperature. The turbine blades are too hot to measure directly, so this reading, a little further back, stands in for them.',
  },
  gearbox: {
    name: 'Accessory gearbox',
    system: S.accessories,
    description: 'Hangs under the intake casing and is driven from the front of the rotor through bevel gears and a shaft inside the bottom strut. On it sit the starter-generator, the fuel pump, the oil pump and the tachometer generator.',
  },
  radialDrive: {
    name: 'Accessory drive',
    system: S.accessories,
    description: 'A pair of bevel gears on the front of the rotor turns the drive through a right angle, and a shaft takes it down through the bottom intake strut to the gearbox.',
  },
  starter: {
    name: 'Starter-generator',
    system: S.starting,
    description:
      'One electric machine with two jobs. For the start it is a motor that spins the rotor up from the battery. It keeps helping until about 38 % rpm, by which time the turbine can drive the compressor on its own. After that the engine drives it, and it works as a generator.',
  },
  fuelPump: {
    name: 'High-pressure fuel pump',
    system: S.fuel,
    description: 'A gear-driven pump that raises the fuel to several tens of bar, enough to make a fine spray at the burners.',
  },
  fcu: {
    name: 'Fuel control unit',
    system: S.fuel,
    description:
      'Decides how much fuel the burners get. A governor holds the rpm asked for by the thrust lever. An acceleration control, which feels the compressor delivery pressure, holds the fuel back when the lever is moved quickly: too much fuel too soon would surge the compressor and overheat the turbine. In DIRECT mode these safeguards are out of action.',
  },
  fcuLever: {
    name: 'Thrust lever input',
    system: S.fuel,
    description: 'The lever on the fuel control unit that the thrust lever moves.',
  },
  senseLine: {
    name: 'Pressure sensing line',
    system: S.fuel,
    description: 'A small pipe that carries compressor delivery pressure to the fuel control unit. The more air the engine is pumping, the more fuel it may have.',
  },
  hpCock: {
    name: 'High-pressure cock',
    system: S.fuel,
    description: 'The last tap before the burners. It is opened during the start, once the rotor is turning fast enough to blow the flame the right way, and closing it is how the engine is stopped.',
  },
  fuelLine: {
    name: 'Fuel line',
    system: S.fuel,
    description: 'Carries kerosene from the tank through the pump, the control unit, the oil cooler and the high-pressure cock to the burner manifold.',
  },
  oilPump: {
    name: 'Oil pump',
    system: S.oil,
    description: 'A pressure pump that feeds the three bearings and the gearbox, with scavenge pumps in the same housing that draw the oil back out of the bearing chambers.',
  },
  oilTank: {
    name: 'Oil tank',
    system: S.oil,
    description: 'Nine litres of thin synthetic oil. A turbine burns none of it: the oil only has to lubricate and cool three bearings and a few gears, so it lasts.',
  },
  oilCooler: {
    name: 'Fuel-cooled oil cooler',
    system: S.oil,
    description: 'The oil on its way to the hot bearings gives its heat to the fuel on its way to the burners. The more fuel the engine burns, the better the oil is cooled.',
  },
  oilLine: {
    name: 'Oil pipe',
    system: S.oil,
    description: 'Feed pipes take oil under pressure to the bearings; scavenge pipes bring it back to the tank.',
  },
  tacho: {
    name: 'Tachometer generator',
    system: S.accessories,
    description: 'A small generator whose frequency gives the rpm gauge its reading.',
  },
  trunnions: {
    name: 'Trunnions',
    system: S.stand,
    description: 'The engine hangs by two pins on the sides of the main casing. All of the thrust passes through them into the stand.',
  },
  stand: {
    name: 'Test stand',
    system: S.stand,
    description: 'A steel frame that holds the engine by its trunnions and is braced against the thrust: up to a tonne and a half pushing forward.',
  },
  standLinks: {
    name: 'Front support links',
    system: S.stand,
    description: 'Swinging links that steady the front of the engine. They let it grow: the casing is some millimetres longer when hot.',
  },
  tank: {
    name: 'Fuel tank',
    system: S.fuel,
    description: 'Six hundred litres of kerosene. At full power the engine empties it in under twenty minutes.',
  },
  tankPump: {
    name: 'Tank pump',
    system: S.fuel,
    description: 'A low-pressure electric pump in the tank. It keeps the engine-driven pump supplied; without it that pump cannot draw enough fuel for much more than idle.',
  },
  fuel: {
    name: 'Kerosene',
    system: S.fuel,
    description: 'Jet fuel: a paraffin that is safer to handle than petrol and holds a little more energy per litre.',
  },
  battery: {
    name: 'Battery cart',
    system: S.starting,
    description: 'A 24 volt battery on wheels. The starter draws several hundred amperes from it for half a minute, which is most of what it has to give: two or three starts and it must be recharged by the generator.',
  },
  starterCable: {
    name: 'Starter cable',
    system: S.starting,
    description: 'Heavy cable from the battery to the starter-generator.',
  },
};
