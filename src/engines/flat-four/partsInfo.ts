/**
 * What the operator is told about each part of the flat-four when pointing at
 * it. Kept apart from the 3D code so the text can be read and edited as text.
 */
export interface PartText {
  name: string;
  system: string;
  description: string;
}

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
  crankcase: {
    name: 'Crankcase',
    system: S.power,
    description:
      'Cast aluminium housing, split vertically into two halves. It carries the crankshaft in three main bearings and the camshaft above it, and the four cylinders bolt to its sides.',
  },
  sump: {
    name: 'Oil sump',
    system: S.oil,
    description:
      'Wet sump: the oil supply lives here, under the crankcase. The induction plenum is cast into it, so the incoming mixture is warmed by the oil and the oil is cooled a little in return.',
  },
  oil: {
    name: 'Engine oil',
    system: S.oil,
    description: 'About 7.5 litres of oil. Besides lubricating, it carries away roughly a tenth of the waste heat and works the propeller pitch mechanism.',
  },
  plenum: {
    name: 'Induction plenum',
    system: S.induction,
    description: 'Chamber in the sump where the mixture from the carburettor divides into the four intake pipes.',
  },
  accessoryCase: {
    name: 'Accessory housing',
    system: S.power,
    description: 'Covers the gear train on the rear of the engine and carries the magnetos, oil filter, oil pump and fuel pump.',
  },
  crankshaft: {
    name: 'Crankshaft',
    system: S.power,
    description:
      'Turns the push of the pistons into rotation. Each cylinder has its own crank throw; the throws of an opposed pair are half a turn apart, so the two pistons always move in opposite directions and their forces cancel. The propeller bolts straight to the flange at the front: no gearbox.',
  },
  rod: {
    name: 'Connecting rod',
    system: S.power,
    description: 'Links a piston to its crank throw. It is pushed with several tonnes of force on every power stroke.',
  },
  piston: {
    name: 'Piston',
    system: S.power,
    description:
      'Aluminium piston with two compression rings and an oil control ring. Gas pressure on its crown, up to about 60 bar, is what drives the engine. It is cooled by oil thrown up from the crankshaft.',
  },
  barrel: {
    name: 'Cylinder barrel',
    system: S.power,
    description: 'Steel barrel with thin cooling fins machined on the outside. The head is screwed and shrunk onto it permanently.',
  },
  head: {
    name: 'Cylinder head',
    system: S.power,
    description:
      'Cast aluminium head holding two valves and two spark plugs. Deep fins carry the heat of combustion to the cooling air. Its temperature (CHT) is the main health figure of an air-cooled engine.',
  },
  rockerCover: {
    name: 'Rocker cover',
    system: S.valves,
    description: 'Lid of the rocker box. Oil arriving through the push rods collects here and drains back to the crankcase.',
  },
  intakeValve: {
    name: 'Intake valve',
    system: S.valves,
    description: 'Opens to let the fresh mixture in during the intake stroke. It is the larger of the two valves and stays fairly cool, because the incoming charge washes over it.',
  },
  exhaustValve: {
    name: 'Exhaust valve',
    system: S.valves,
    description:
      'Opens near the end of the power stroke to let the burned gas out. It runs red hot: it can only lose heat through its seat while closed and through its stem.',
  },
  valveSpring: {
    name: 'Valve spring',
    system: S.valves,
    description: 'Closes the valve and keeps the valve train in contact with the cam.',
  },
  rocker: {
    name: 'Rocker arm',
    system: S.valves,
    description: 'Lever that reverses the outward push of the push rod into an inward push on the valve stem.',
  },
  pushrod: {
    name: 'Push rod',
    system: S.valves,
    description: 'Carries the motion of the tappet out to the rocker. It is hollow: oil travels up inside it to lubricate the rockers. A thin shroud tube encloses it.',
  },
  tappet: {
    name: 'Hydraulic tappet',
    system: S.valves,
    description: 'Follows the cam lobe. A small oil-filled plunger inside takes up the clearance as the engine heats up and expands, so the valves need no adjustment.',
  },
  camshaft: {
    name: 'Camshaft',
    system: S.valves,
    description: 'Opens the valves. It turns at half crankshaft speed, because each valve opens once in every two turns of the crank (one four-stroke cycle).',
  },
  timingGears: {
    name: 'Timing and accessory gears',
    system: S.valves,
    description:
      'The gear on the crankshaft drives the camshaft at half speed through an idler, and the two magnetos at crankshaft speed. The timing of valves and sparks is fixed by how these gears mesh.',
  },
  oilPump: {
    name: 'Oil pump',
    system: S.oil,
    description: 'Two meshing gears carry oil round the outside of their teeth. Delivery rises with engine speed; a relief valve limits the pressure.',
  },
  drainTube: {
    name: 'Oil drain tube',
    system: S.oil,
    description: 'Returns oil from the rocker box to the crankcase.',
  },
  sparkPlug: {
    name: 'Spark plug',
    system: S.ignition,
    description:
      'Each cylinder has two, fired by different magnetos. Two flame fronts burn the charge faster and more completely, and the engine keeps running if one ignition system fails.',
  },
  magnetoL: {
    name: 'Left magneto',
    system: S.ignition,
    description:
      'A self-contained generator, coil and distributor: it makes sparks from its own rotation and needs no battery. This one has an impulse coupling that snaps it round at cranking speed to give a hot, late spark for starting.',
  },
  magnetoR: {
    name: 'Right magneto',
    system: S.ignition,
    description: 'The second, completely independent ignition system. It fires the other spark plug of every cylinder.',
  },
  ignitionLeads: {
    name: 'Ignition harness',
    system: S.ignition,
    description: 'Shielded high-tension leads from the magnetos to the plugs. Each magneto fires top plugs on one side of the engine and bottom plugs on the other.',
  },
  carburettor: {
    name: 'Carburettor',
    system: S.induction,
    description:
      'Updraught float carburettor. Air speeds up through the venturi, its pressure drops, and that suction draws fuel from the main nozzle in proportion to the airflow. The throttle plate above controls how much mixture reaches the engine; the mixture control trims the fuel for altitude.',
  },
  floatBowl: {
    name: 'Float chamber',
    system: S.fuel,
    description: 'Small reservoir kept at a constant level by a float and needle valve, so the fuel supply to the jets does not depend on pump pressure.',
  },
  throttle: {
    name: 'Throttle plate',
    system: S.induction,
    description: 'Butterfly valve. Nearly closed at idle, it leaves the manifold at a strong vacuum; wide open, the cylinders fill almost to outside pressure.',
  },
  airBox: {
    name: 'Air box',
    system: S.induction,
    description: 'Mixes two sources of air for the carburettor: cold filtered air from the front, or hot unfiltered air from the exhaust shroud when carburettor heat is applied.',
  },
  airFilter: {
    name: 'Air filter',
    system: S.induction,
    description: 'Pleated paper element. A clogged filter starves the engine of air and richens the mixture.',
  },
  carbHeat: {
    name: 'Carburettor heat',
    system: S.induction,
    description:
      'A shroud round the muffler heats air that can be sent to the carburettor to melt or prevent ice. Hot air is thinner, so applying it costs some power and richens the mixture.',
  },
  intakePipe: {
    name: 'Intake pipe',
    system: S.induction,
    description: 'Carries the mixture from the plenum to the intake port of one cylinder.',
  },
  exhaustStack: {
    name: 'Exhaust stack',
    system: S.exhaust,
    description: 'Takes the burned gas from one cylinder to the muffler. The probe near the top measures exhaust gas temperature (EGT), the best guide to mixture strength.',
  },
  muffler: {
    name: 'Muffler',
    system: S.exhaust,
    description: 'Baffled can that smooths the exhaust pulses of the four cylinders. Its hot surface also supplies carburettor heat.',
  },
  tailpipe: { name: 'Tailpipe', system: S.exhaust, description: 'Leads the exhaust overboard.' },
  oilFilter: { name: 'Oil filter', system: S.oil, description: 'Full-flow filter: all the oil from the pump passes through it before it reaches a bearing.' },
  oilCooler: {
    name: 'Oil cooler',
    system: S.oil,
    description: 'Small radiator for the oil. A thermostatic valve bypasses it until the oil is warm.',
  },
  oilFiller: { name: 'Oil filler and dipstick', system: S.oil, description: 'Where oil is added and its level checked before flight.' },
  fuelPump: {
    name: 'Engine-driven fuel pump',
    system: S.fuel,
    description: 'Diaphragm pump worked by the engine. It supplies the carburettor whenever the engine turns; the electric boost pump backs it up.',
  },
  starter: {
    name: 'Starter motor',
    system: S.electrical,
    description:
      'Electric motor whose small pinion slides forward into the ring gear and turns the engine at around 150 rpm. It draws several hundred amperes and overheats if cranked for long.',
  },
  ringGear: {
    name: 'Starter ring gear',
    system: S.electrical,
    description: 'Large gear behind the propeller for the starter. Its rim also carries the groove for the alternator belt.',
  },
  alternator: {
    name: 'Alternator',
    system: S.electrical,
    description: 'Belt-driven generator that recharges the battery and feeds the electrical system once the engine runs. The ignition does not depend on it.',
  },
  governor: {
    name: 'Propeller governor',
    system: S.prop,
    description:
      'Flyweights sense engine speed and meter oil to the propeller hub. More oil pressure moves the blades to a coarser pitch, which loads the engine and slows it; less lets them go finer. The propeller lever sets the speed it holds.',
  },
  propHub: {
    name: 'Propeller hub',
    system: S.prop,
    description: 'Holds the blade roots in bearings so they can turn about their own axes. An oil-operated piston in the front changes the pitch of both blades together.',
  },
  blade: {
    name: 'Propeller blade',
    system: S.prop,
    description:
      'A rotating wing. Its angle to the plane of rotation is the pitch. Thrust comes from the angle at which the blade meets the air, which depends on pitch, rotation speed and forward speed. Too coarse for the conditions and the blade stalls, like a wing.',
  },
  spinner: { name: 'Spinner', system: S.prop, description: 'Streamlined cover over the hub.' },
  firewall: { name: 'Firewall', system: S.stand, description: 'Steel bulkhead that separates the engine from the aircraft behind it.' },
  engineMount: {
    name: 'Engine mount',
    system: S.stand,
    description: 'Welded steel tubes that pass thrust and torque to the airframe. The engine sits in rubber bushes that absorb its vibration.',
  },
  stand: { name: 'Test stand', system: S.stand, description: 'Holds the engine and the airframe systems it needs: fuel tank, battery and controls.' },
  tank: { name: 'Fuel tank', system: S.fuel, description: 'Forty litres of aviation gasoline.' },
  fuel: { name: 'Fuel', system: S.fuel, description: 'Aviation gasoline (avgas 100LL).' },
  fuelValve: { name: 'Fuel selector valve', system: S.fuel, description: 'Shuts off the fuel supply. Closed, the engine runs on for a little while on what is left in the float chamber.' },
  strainer: {
    name: 'Fuel strainer',
    system: S.fuel,
    description: 'The lowest point of the fuel system. Water and dirt settle in its bowl, where they can be drained off before flight.',
  },
  boostPump: {
    name: 'Electric boost pump',
    system: S.fuel,
    description: 'Fills the carburettor before starting and stands by in case the engine-driven pump fails.',
  },
  primer: {
    name: 'Primer',
    system: S.fuel,
    description:
      'Hand pump that squirts neat fuel into the intake ports of three cylinders. A cold engine needs this to start, because fuel from the carburettor will not evaporate well at cranking speed. Too much floods the engine.',
  },
  fuelLine: { name: 'Fuel line', system: S.fuel, description: 'Carries fuel from the tank to the carburettor by way of the selector valve, strainer and pumps.' },
  battery: { name: 'Battery', system: S.electrical, description: '12 volt battery. Its main job is cranking the engine.' },
  contactor: { name: 'Starter contactor', system: S.electrical, description: 'Heavy relay that connects the battery to the starter when the key is turned to START.' },
  starterCable: { name: 'Starter cable', system: S.electrical, description: 'Carries the cranking current, several hundred amperes.' },
};
