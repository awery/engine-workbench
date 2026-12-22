import type { PartText } from '../shared/rigkit';

/** What the operator is told about each part of the rocket engine and its stand when pointing at it. */
export const PART_TEXT: Record<string, PartText> = {
  // ───────────── thrust chamber ─────────────
  injector: {
    name: 'Injector',
    system: 'Thrust chamber',
    description:
      'A thick plate drilled with hundreds of small holes in rings, oxygen and kerosene alternating, aimed so that the jets strike each other and break up into a spray. How finely and evenly it mixes the two decides how much of the propellant burns before it reaches the throat, and how steadily.',
  },
  baffles: {
    name: 'Injector baffles',
    system: 'Thrust chamber',
    description:
      'Blades standing out from the injector face, a hub and spokes. They split the space next to the injector into compartments, so that a pressure wave cannot run round the chamber and build itself up: the cure for high-frequency instability, which can burn through an injector in a fraction of a second.',
  },
  dome: {
    name: 'Oxygen dome',
    system: 'Thrust chamber',
    description: 'The cap over the injector. Liquid oxygen from the main oxygen valve fills it and is spread evenly over the back of the injector plate. The gimbal block sits on top: the whole push of the engine goes through this dome into the stand.',
  },
  loxInDome: {
    name: 'Liquid oxygen',
    system: 'Thrust chamber',
    description: 'Oxygen at about −180 °C, waiting in the dome to be injected. During the oxygen lead it trickles into the chamber ahead of the fuel.',
  },
  liner: {
    name: 'Chamber liner',
    system: 'Thrust chamber',
    description:
      'The inner wall of the chamber and the bell: a copper alloy, which conducts heat far better than steel, with channels milled into its outside. Gas at some 3,400 °C flows past one face at the speed of sound, kerosene flows through the channels behind the other. At the throat the heat going through it is over 40 megawatts per square metre. Drawn here many times thicker than it is: the real hot wall is about a millimetre.',
  },
  coolant: {
    name: 'Kerosene in the cooling channels',
    system: 'Thrust chamber',
    description:
      'All the fuel for the main chamber passes through these channels before it is burned, running up from near the exit to the injector. It carries the heat of the wall back into the chamber with it: regenerative cooling. If the flow is too small, or the channels are fouled with coke, the copper overheats in seconds.',
  },
  closeout: {
    name: 'Closeout',
    system: 'Thrust chamber',
    description: 'A nickel shell built up over the lands between the cooling channels, closing them. It carries the pressure of the coolant, some 130 bar, and the loads of the nozzle.',
  },
  hatbands: {
    name: 'Stiffening bands',
    system: 'Thrust chamber',
    description: 'Rings round the bell that keep its shape against the side loads of a flow that separates unevenly inside it, which happens at sea level at deep throttle.',
  },
  inletManifold: {
    name: 'Fuel inlet manifold',
    system: 'Thrust chamber',
    description: 'A ring round the bell near its exit, where the kerosene from the main fuel valve enters the cooling channels. From here it runs up the wall, toward the hottest part at the throat and on to the injector.',
  },
  outletManifold: {
    name: 'Fuel outlet manifold',
    system: 'Thrust chamber',
    description: 'Gathers the kerosene at the top of the cooling channels, now some hundred degrees warmer, and feeds it into the fuel rings of the injector.',
  },
  gimbal: {
    name: 'Gimbal',
    system: 'Thrust chamber',
    description: 'A pivot on top of the dome that lets the engine swing a few degrees to steer a vehicle. On the stand it is pinned straight; the thrust passes through it into the thrust beam.',
  },
  extension: {
    name: 'Vacuum nozzle extension',
    system: 'Thrust chamber',
    description:
      'A long skirt of a refractory alloy, bolted to the end of the bell, taking the area ratio from 16 to 45. No coolant flows through it: it gets rid of its heat by glowing, at well over a thousand degrees. In a vacuum it adds some 5 % to the thrust; at sea level the flow tears away from its wall and it does nothing but shake.',
  },

  // ───────────── turbopump ─────────────
  loxPump: {
    name: 'Oxygen pump',
    system: 'Turbopump',
    description:
      'Draws liquid oxygen down from the run tank through an inducer, a screw that raises the pressure just enough for the impeller behind it not to cavitate, and throws it out into the spiral casing at some 120 bar. It must be chilled down before a start: liquid oxygen meeting warm metal boils, and a pump full of vapour does not pump.',
  },
  fuelPump: {
    name: 'Fuel pump',
    system: 'Turbopump',
    description: 'On the same shaft, below the oxygen pump: kerosene in from the side, out at some 140 bar, enough to push it through the cooling channels and the injector into a chamber at 97 bar.',
  },
  pumpHousings: {
    name: 'Seal and bearing housings',
    system: 'Turbopump',
    description: 'Between the two pumps a housing with a chain of seals, purged with helium, keeps oxygen and kerosene from ever meeting along the shaft. Below the fuel pump, the bearing housing that separates the pumps from the hot turbine.',
  },
  turbineHousing: {
    name: 'Turbine casing',
    system: 'Turbopump',
    description: 'Holds the single row of turbine blades at the bottom of the shaft. Gas from the gas generator enters through the nozzle ring round its top and leaves downward into the exhaust collector.',
  },
  turbineManifold: {
    name: 'Turbine inlet manifold',
    system: 'Turbopump',
    description: 'A ring that spreads the gas generator’s gas round the nozzles of the turbine. Helium for the spin start is blown in here too.',
  },
  turbineNozzles: {
    name: 'Turbine nozzles',
    system: 'Turbopump',
    description: 'A ring of vanes that speeds the gas up to over a thousand metres a second and aims it at the blades.',
  },
  exhaustDuct: {
    name: 'Turbine exhaust duct',
    system: 'Gas generator',
    description: 'Takes the spent turbine gas down past the nozzle and throws it overboard. It is still fuel-rich and hot, and burns where it meets the air: the dark, sooty second plume of a gas-generator engine. That gas is the price of the cycle: some 3 % of the propellant that gives almost no thrust.',
  },
  shaft: {
    name: 'Turbopump shaft',
    system: 'Turbopump',
    description: 'One shaft for both pumps and the turbine, at 30,000 revolutions a minute: the turbine’s five megawatts all go into the pumps.',
  },
  loxImpeller: {
    name: 'Oxygen inducer and impeller',
    system: 'Turbopump',
    description: 'The inducer, three long helical blades at the top, raises the pressure a little and gently; the impeller under it does the real work, flinging the oxygen outward into the volute.',
  },
  fuelImpeller: { name: 'Fuel impeller', system: 'Turbopump', description: 'Centrifugal, like the oxygen impeller. Kerosene is lighter than liquid oxygen, so the same speed gives it less pressure, yet the fuel pump must deliver more: enough to push the fuel through the cooling channels as well as the injector.' },
  turbineDisc: { name: 'Turbine disc', system: 'Turbopump', description: 'Carries the turbine blades on the end of the shaft. It turns at the speed at which its rim would fly apart a third faster: the overspeed redline is set well short of that.' },
  turbineBlades: {
    name: 'Turbine blades',
    system: 'Turbopump',
    description: 'A single row of impulse blades, deeply curved, which turn the jets from the nozzles almost right round. They stand gas at about 700 °C; much hotter, from a gas generator running short of fuel, and they soften and fly apart.',
  },
  bearings: {
    name: 'Turbopump bearings',
    system: 'Turbopump',
    description: 'Ball bearings cooled and lubricated by the propellants themselves: there is no oil in a rocket engine. A bearing that loses its coolant wears in seconds at this speed, and the turbopump shakes itself apart.',
  },

  // ───────────── gas generator ─────────────
  gasGenerator: {
    name: 'Gas generator',
    system: 'Gas generator',
    description:
      'A small combustion chamber that drives the turbine. It burns the same oxygen and kerosene as the main chamber, but about three times as much fuel as oxygen: that rich, the gas comes out at around 700 °C instead of 3,400 °C. The turbine speeds up the pumps, which feed the gas generator more: the engine bootstraps itself up to power.',
  },
  ggHead: { name: 'Gas generator injector', system: 'Gas generator', description: 'Where the gas generator’s oxygen and fuel come in. Its own igniter cartridge lights it with the same green-burning fluid as the main chamber.' },
  ggControl: {
    name: 'Gas generator control valve',
    system: 'Gas generator',
    description: 'The throttle: by letting more or less propellant through to the gas generator, it sets the turbine’s power, the pump speed, the flow, and so the chamber pressure. The controller moves it to hold the pressure the throttle asks for.',
  },
  ggLoxValve: { name: 'Gas generator oxygen valve', system: 'Gas generator', description: 'Opened first at the start and shut first at cutoff, so that the gas generator only ever runs fuel-rich. Oxygen-rich, its gas would be hot enough to burn the turbine.' },
  ggFuelValve: { name: 'Gas generator fuel valve', system: 'Gas generator', description: 'Opened after the oxygen valve: the fuel pushes the igniter fluid in ahead of it, and the gas generator lights.' },
  ggLines: { name: 'Gas generator lines', system: 'Gas generator', description: 'Oxygen and kerosene teed off the main lines just downstream of the pumps, to the control valve and on to the gas generator.' },

  // ───────────── main propellant lines ─────────────
  mov: {
    name: 'Main oxygen valve',
    system: 'Propellant feed',
    description: 'Opens in two steps: first a little, for the oxygen lead, which fills the dome and trickles into the chamber; then wide once the chamber has lit. At cutoff it shuts before the main fuel valve, so the chamber ends fuel-rich.',
  },
  mfv: { name: 'Main fuel valve', system: 'Propellant feed', description: 'Lets the kerosene into the cooling channels. It takes it a moment to fill them and reach the injector, pushing the igniter fluid in ahead of it.' },
  loxFeed: { name: 'Oxygen feed line', system: 'Propellant feed', description: 'From the bottom of the oxygen run tank to the inlet of the oxygen pump. It frosts over once cold oxygen has been through it.' },
  loxMain: { name: 'Oxygen discharge line', system: 'Propellant feed', description: 'From the oxygen pump, at some 120 bar, through the main oxygen valve and the trim valve into the dome.' },
  fuelFeed: { name: 'Fuel feed line', system: 'Propellant feed', description: 'From the kerosene run tank to the side inlet of the fuel pump.' },
  fuelMain: { name: 'Fuel discharge line', system: 'Propellant feed', description: 'From the fuel pump through the main fuel valve, down the back of the bell to the inlet manifold near the exit.' },
  struts: { name: 'Turbopump mounts', system: 'Propellant feed', description: 'Struts that hang the turbopump on the thrust chamber, so that engine and pumps move together.' },

  // ───────────── start and shutdown ─────────────
  cartridgeMain: {
    name: 'Main igniter cartridge',
    system: 'Start system',
    description:
      'A slug of igniter fluid, a mix of two metal alkyls that catches fire the moment it touches oxygen, held in the fuel line between two burst discs. The first kerosene pushes it into the chamber, where it meets the oxygen of the lead and burns with a vivid green flash. It works once; then the stand must fit a new one.',
  },
  cartridgeGG: { name: 'Gas generator igniter cartridge', system: 'Start system', description: 'The same igniter fluid, a smaller slug, in the gas generator’s fuel line.' },
  spinLine: { name: 'Spin-start line', system: 'Start system', description: 'Helium from the stand to the turbine manifold. Blown through the turbine it spins the pumps up before there is any hot gas.' },
  spinValve: { name: 'Spin-start valve', system: 'Start system', description: 'On the stand: lets helium at 30 bar into the spin-start line.' },
  chillLine: { name: 'Chill-down bleed', system: 'Start system', description: 'A small line from the oxygen pump’s casing, through a valve, overboard. With it open, liquid oxygen runs through the pump and out, cooling the metal down to its own temperature, and boils off in a white cloud.' },
  chillValve: { name: 'Chill-down valve', system: 'Start system', description: 'Opened half a minute before a start, shut just before it.' },
  purgeLine: { name: 'Purge line', system: 'Start system', description: 'Dry nitrogen into the oxygen dome and out through the injector and the nozzle. It clears the manifolds and the chamber of propellant after a cutoff or a failed start.' },

  // ───────────── stand ─────────────
  stand: { name: 'Test stand', system: 'Test stand', description: 'A steel tower over a concrete pad: four columns, braced on three sides and open at the front, carrying a deck with the run tanks. The engine hangs under the deck, firing straight down.' },
  deck: { name: 'Deck', system: 'Test stand', description: 'Steel plate over the main beams. The opening in the middle lets the feed lines down to the engine.' },
  rails: { name: 'Handrail', system: 'Test stand', description: 'Round the open edges of the deck. Nobody stands on the deck during a firing.' },
  thrustBeam: { name: 'Thrust beam', system: 'Test stand', description: 'The beam the engine hangs from by its gimbal. The engine pushes it up against the load cells.' },
  loadCells: { name: 'Load cells', system: 'Test stand', description: 'Two force transducers between the thrust beam and the main beams. Together they weigh the engine’s thrust: the readout on the console.' },
  loxTank: { name: 'Oxygen run tank', system: 'Test stand', description: 'Twenty-three cubic metres of liquid oxygen, enough for about a minute and a half at full thrust. Insulated, white, and always gently boiling until it is pressurised with helium.' },
  fuelTank: { name: 'Kerosene run tank', system: 'Test stand', description: 'Fourteen cubic metres of rocket-grade kerosene, a narrow cut of it, with the sulphur and the compounds that leave gum and coke taken out.' },
  helium: { name: 'Helium bank', system: 'Test stand', description: 'Bottles at 300 bar: they pressurise the run tanks and give the spin start. Helium because it neither freezes nor dissolves in liquid oxygen.' },
  pressLine: { name: 'Pressurisation line', system: 'Test stand', description: 'Helium from the bottles to the tops of the run tanks, through regulators that hold 3.5 bar over the oxygen and 3 bar over the kerosene.' },
  deflector: { name: 'Flame deflector', system: 'Test stand', description: 'A curved steel ramp under the engine that turns the exhaust through a right angle and sends it out behind the stand. On a real stand it is flooded with water during a firing.' },
  walls: { name: 'Flame trench walls', system: 'Test stand', description: 'Concrete walls either side of the deflector that keep the exhaust in the trench.' },
  figure: { name: 'Figure for scale', system: 'Test stand', description: 'A person 1.75 m tall.' },
};
