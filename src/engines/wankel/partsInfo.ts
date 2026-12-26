import type { PartText } from '../shared/rigkit';

/**
 * What the operator is told about each part of the rotary engine when pointing at it.
 * Kept apart from the 3D code so the text can be read and edited as text.
 */

const S = {
  power: 'Power section',
  seals: 'Seals',
  induction: 'Induction',
  turbo: 'Turbocharger',
  fuel: 'Fuel system',
  ignition: 'Ignition',
  oil: 'Lubrication',
  exhaust: 'Exhaust',
  cooling: 'Cooling',
  electrical: 'Electrical',
  bench: 'Test bed',
};

export const PART_TEXT: Record<string, PartText> = {
  // ── housings ──
  rotorHousing: {
    name: 'Rotor housing',
    system: S.power,
    description:
      'An aluminium casting round one rotor. Its bore is not a circle but the path the corners of the rotor follow as it rolls round inside: two wide lobes with a waist between. The spark plugs are screwed in at the waist on one side, and the exhaust port opens through the wall on the other. Every charge burns against the same side of it, so that side runs hot while the intake side stays cool.',
  },
  liner: {
    name: 'Running surface',
    system: S.power,
    description:
      'A sheet of steel cast into the housing and plated with hard chrome, on which the seals at the corners of the rotor slide. A little oil is fed onto it all the time, and is burned with the charge.',
  },
  sideHousing: {
    name: 'Side housing',
    system: S.power,
    description:
      'A flat cast-iron wall that closes the rotor housing at one end. The rotor’s side seals slide on its polished face. The intake port is a window in it: no valve, the flank of the rotor uncovers the window and covers it again.',
  },
  midHousing: {
    name: 'Intermediate housing',
    system: S.power,
    description: 'The wall between the two rotors. It has an intake port on each face, one for the front rotor and one for the rear. These two are the narrow ports that keep the air moving fast at low speed.',
  },
  tensionBolt: { name: 'Tension bolt', system: S.power, description: 'Twelve long bolts run through all five housings from the rear and clamp them together like a sandwich. There is no other joint: no cylinder head, and no head gasket.' },
  frontCover: { name: 'Front cover', system: S.power, description: 'Encloses the front balance weight, the oil pump and its chain. The nose of the shaft passes out through a seal in it.' },

  // ── what turns ──
  rotor: {
    name: 'Rotor',
    system: S.power,
    description:
      'A three-sided cast-iron rotor: it does the work of three pistons. Each flank forms a chamber with the housing, and as the rotor rolls round, all three chambers go through intake, compression, combustion and exhaust at the same time, a third of a cycle apart. It turns at one third of the speed of the shaft, so there is one power stroke for every turn of the shaft. The tub in each flank holds most of the charge at the moment it burns.',
  },
  shaft: {
    name: 'Eccentric shaft',
    system: S.power,
    description:
      'It takes the place of a crankshaft. Two round lobes stand 15 millimetres off its centre, half a turn apart, one in each rotor. The gas presses on a flank of the rotor, the rotor presses on the lobe, and because the lobe is off centre the shaft turns.',
  },
  fixedGear: {
    name: 'Stationary gear',
    system: S.power,
    description:
      'It never turns: it is bolted to the side housing. The rotor’s own gear rolls round it, 51 teeth round 34, and that is what makes the rotor turn once for every three turns of the shaft. It only guides the rotor. The power goes through the lobe.',
  },
  ringGear: { name: 'Rotor gear', system: S.power, description: 'Teeth inside the rotor that roll round the stationary gear and keep the rotor’s corners on the wall of the housing.' },
  rotorBearing: { name: 'Rotor bearing', system: S.power, description: 'A shell of soft bearing metal pressed into the rotor, in which the shaft’s lobe turns. It carries the whole force of the gas, on a film of oil.' },
  mainBearing: { name: 'Main bearing', system: S.power, description: 'The shaft runs in two of these, one inside each stationary gear. A rotary engine has no need of more, however fast it turns.' },
  balance: {
    name: 'Balance weight',
    system: S.power,
    description:
      'The two rotors circle opposite each other and cancel out, but not in the same plane: alone, they would rock the engine end over end. A weight at the front and one at the flywheel cancel that too. Nothing goes up and down in this engine, so once balanced it hardly shakes at all.',
  },
  flywheel: { name: 'Flywheel', system: S.power, description: 'It evens out the power strokes, carries the ring gear for the starter, and has the rear balance weight in it: one side is drilled lighter.' },
  pulley: { name: 'Shaft pulley', system: S.power, description: 'Drives the belt for the water pump and the alternator. The marks on its rim are for setting the ignition.' },

  // ── seals ──
  apexSeal: {
    name: 'Apex seal',
    system: S.seals,
    description:
      'A blade of iron in a slot at each corner of the rotor, pressed against the housing by a spring and by the gas itself. It parts two chambers, so when one leaks, two of the three chambers of that rotor lose compression. It slides at up to thirty-five metres a second and always was the weak point of the rotary engine: it wears when it lacks oil, and breaks when the engine detonates.',
  },
  sideSeal: {
    name: 'Side seals and oil seals',
    system: S.seals,
    description: 'Thin strips along the edges of the flanks keep the gas in the chambers. The rings further in scrape the oil off the side housing and keep it out of the chambers.',
  },

  // ── ignition ──
  leadingPlug: {
    name: 'Leading spark plug',
    system: S.ignition,
    description:
      'The lower of the two, ahead in the direction the charge is moving. It lights most of the mixture: with this plug dead the engine loses far more power than with the other. It fires first.',
  },
  trailingPlug: {
    name: 'Trailing spark plug',
    system: S.ignition,
    description:
      'It fires some ten degrees after the leading plug, into the part of the charge that lags behind. The chamber is long and thin, and one flame would not reach the end of it in time. Its hole in the housing is kept small, because the pressure on the two sides of a passing seal differs most here.',
  },
  coil: { name: 'Ignition coils', system: S.ignition, description: 'One for each of the four plugs, switched by the control unit.' },
  lead: { name: 'Plug lead', system: S.ignition, description: 'Carries some twenty-five thousand volts from its coil to a plug.' },

  // ── induction ──
  airBox: { name: 'Air box', system: S.induction, description: 'Holds the filter and takes its air from the front through a snorkel, away from the heat of the engine.' },
  airFilter: { name: 'Air filter', system: S.induction, description: 'Pleated paper element that keeps grit out of the compressor and off the seals.' },
  airMeter: {
    name: 'Air flow meter',
    system: S.induction,
    description: 'Measures the air on its way to the compressor. Air that is lost after it, through a leak in the charge pipes, has been counted all the same: the control unit fuels for it and the mixture goes rich.',
  },
  inletHose: { name: 'Compressor inlet hose', system: S.induction, description: 'From the air box down to the eye of the compressor.' },
  chargePipe: { name: 'Charge-air pipe', system: S.induction, description: 'Carries the compressed air from the compressor to the intercooler, and on to the throttle.' },
  intercooler: {
    name: 'Intercooler',
    system: S.induction,
    description: 'A radiator for the compressed air. Cooler air is denser, so more of it fills the chambers, and it is less prone to detonate: for the seals of a rotary engine that matters a great deal.',
  },
  throttle: { name: 'Throttle body', system: S.induction, description: 'The plate that meters the air, worked by the accelerator pedal.' },
  manifold: {
    name: 'Intake manifold',
    system: S.induction,
    description: 'A plenum with four runners, one to each side port. The two in the middle are narrow and the outer two wide. With no valves in the way, the ports are open for four fifths of a turn of the shaft.',
  },

  // ── turbocharger ──
  turbine: {
    name: 'Turbine housing',
    system: S.turbo,
    description:
      'The exhaust of both rotors swirls inward here through the turbine wheel. The rotary engine suits a turbocharger well: its exhaust leaves hot, all at once, and through a port that opens suddenly, so there is plenty of energy left in it.',
  },
  compressor: { name: 'Compressor housing', system: S.turbo, description: 'Air enters at the eye of the wheel, is flung outward by its blades and gathered in the spiral round it, where its speed becomes pressure.' },
  bearingHousing: { name: 'Bearing housing', system: S.turbo, description: 'Carries the turbocharger’s shaft in bearings fed with engine oil. Let the engine idle for a minute before switching off after a hard run, or the oil left in it bakes.' },
  turboRotor: { name: 'Turbocharger rotor', system: S.turbo, description: 'Turbine wheel and compressor wheel on one shaft. It turns at well over a hundred thousand rpm: the speed is shown slowed down.' },
  wastegate: { name: 'Wastegate', system: S.turbo, description: 'A flap in the turbine housing that lets exhaust gas past the turbine. By opening it the control unit keeps the boost from rising further. Stuck shut, the boost climbs until the fuel is cut.' },
  wastegateActuator: { name: 'Wastegate actuator', system: S.turbo, description: 'A diaphragm in a can that pushes the wastegate open by a rod and lever, worked by boost pressure through a solenoid valve.' },

  // ── fuel ──
  tank: { name: 'Fuel tank', system: S.fuel, description: 'Sixty litres of petrol. The long thin chambers of a rotary engine lose a lot of heat and leave some fuel unburned, so it is thirsty.' },
  fuelPump: { name: 'Fuel pump', system: S.fuel, description: 'Electric pump standing in the tank. It holds the rail at about three bar.' },
  fuelLine: { name: 'Fuel line', system: S.fuel, description: 'Carries fuel from the tank to the rail.' },
  rail: { name: 'Fuel rail', system: S.fuel, description: 'Feeds the four injectors, at a steady pressure above that in the manifold.' },
  injector: {
    name: 'Fuel injector',
    system: S.fuel,
    description:
      'Sprays into the runner just ahead of the port. In a cold engine much of that fuel settles on the walls and does not burn: the control unit adds more, and an engine cranked too long without starting ends up flooded.',
  },
  fuel: { name: 'Petrol', system: S.fuel, description: 'Pump petrol. With poor fuel the engine detonates sooner, and a rotary engine does not forgive that: the seals break.' },

  // ── exhaust ──
  exhaustManifold: { name: 'Exhaust manifold', system: S.exhaust, description: 'A short, thick casting from the two exhaust ports to the turbine. It carries the hottest exhaust of any petrol engine, about a thousand degrees at full load, and glows.' },
  downPipe: { name: 'Down pipe', system: S.exhaust, description: 'Takes the gas from the turbine, and from the wastegate, down under the engine.' },
  lambdaSensor: { name: 'Oxygen sensor', system: S.exhaust, description: 'Tells the control unit whether the mixture was rich or lean, so that it can trim the fuel.' },
  converter: { name: 'Catalytic converter', system: S.exhaust, description: 'Burns what fuel is left in the exhaust. In a rotary engine it has a lot to do, and it does not like the oil.' },
  exhaustPipe: { name: 'Exhaust pipe', system: S.exhaust, description: 'From the converter back past the dynamometer to the silencer.' },
  silencer: { name: 'Silencer', system: S.exhaust, description: 'The ports open suddenly and there is no valve to soften the pulse, so a rotary engine is loud. Blue smoke from here is oil, white smoke is coolant.' },

  // ── cooling ──
  waterPump: { name: 'Water pump', system: S.cooling, description: 'Belt-driven pump on top of the front housing. It sends the coolant first to the hot side of the housings, by the spark plugs.' },
  thermostat: { name: 'Thermostat', system: S.cooling, description: 'Cold, it is shut and the coolant only goes round inside the engine, which warms up quickly. Above about 82 degrees it opens the way to the radiator.' },
  hose: { name: 'Radiator hose', system: S.cooling, description: 'Hot coolant goes to the top of the radiator through the upper hose, and comes back cooled through the lower one.' },
  radiator: { name: 'Radiator', system: S.cooling, description: 'Thin tubes and fins that pass the heat of the coolant to the air.' },
  fan: { name: 'Radiator fan', system: S.cooling, description: 'Electric fan that draws air through the coolers and the radiator. On the test bed there is no wind of travel, so it does all the work.' },
  bottle: { name: 'Expansion bottle', system: S.cooling, description: 'Takes up the coolant as it expands with heat. If the engine boils, this is where the steam escapes and the level falls.' },
  coolant: {
    name: 'Coolant',
    system: S.cooling,
    description:
      'It runs lengthwise through all five housings: from the front to the rear past the hot side, and back again along the cool one. A rubber ring in each joint keeps it out of the chambers. When a ring fails, coolant is burned with the charge and leaves as white smoke.',
  },

  // ── lubrication ──
  pan: { name: 'Oil pan', system: S.oil, description: 'A flat pan bolted under the housings that holds the oil.' },
  oil: {
    name: 'Engine oil',
    system: S.oil,
    description:
      'It carries the load in the bearings, and cools the rotors from the inside: it is squirted into them from the shaft and flung out again, and takes away some two fifths of all the heat the engine has to lose. Some of it is burned on purpose, to lubricate the apex seals: check the level often.',
  },
  oilPump: { name: 'Oil pump', system: S.oil, description: 'Driven by a chain from the shaft. It draws oil from the pan and sends it through the oil cooler and the filter to the shaft, and from there into the rotors.' },
  oilPickup: { name: 'Oil pick-up', system: S.oil, description: 'Strainer near the floor of the pan, and the tube from there up to the pump.' },
  oilFilter: { name: 'Oil filter', system: S.oil, description: 'Stands on top of the rear housing. All the oil passes through it before it reaches a bearing.' },
  oilCooler: { name: 'Oil cooler', system: S.oil, description: 'A radiator for the oil, which in this engine cools the rotors. If it is blocked, the oil thins and the bearings fail long before the coolant boils.' },
  oilHose: { name: 'Oil hose', system: S.oil, description: 'To the oil cooler in front and back to the filter.' },
  meteringPump: {
    name: 'Oil metering pump',
    system: S.oil,
    description:
      'A tiny pump that measures out drops of oil and sends them into the rotor housings, the more the harder the engine works. The oil lubricates the apex seals and is then burned. If the pump fails, nothing seems wrong for a while; then the compression goes.',
  },
  meteringLine: { name: 'Metering oil line', system: S.oil, description: 'Thin tube from the metering pump to a nozzle in the rotor housing, just past the intake port.' },

  // ── electrical ──
  alternator: { name: 'Alternator', system: S.electrical, description: 'Belt-driven generator. Once the engine runs it supplies everything electrical and recharges the battery.' },
  belt: { name: 'Drive belt', system: S.electrical, description: 'From the shaft pulley round the water pump and the alternator.' },
  starter: { name: 'Starter motor', system: S.electrical, description: 'A solenoid throws its small pinion into the teeth of the flywheel and switches on the motor. The pinion springs back out once the engine fires.' },
  rearPlate: { name: 'Rear plate', system: S.electrical, description: 'Carries the starter motor beside the flywheel.' },
  battery: { name: 'Battery', system: S.electrical, description: '12 volt battery. A rotary engine needs to be cranked briskly: turned slowly, the seals leak too much for it to fire.' },
  cable: { name: 'Battery cable', system: S.electrical, description: 'Carries the cranking current.' },
  ecu: {
    name: 'Engine control unit',
    system: S.electrical,
    description:
      'Decides how much fuel to inject, when to fire each plug, how much oil to meter to the seals and how much boost to allow. It cuts the fuel when the pedal is floored during cranking, which is how a flooded engine is cleared, and it cuts it again when the engine is revved too far.',
  },
  loom: { name: 'Wiring loom', system: S.electrical, description: 'Wires from the control unit to the coils, injectors, throttle and sensors.' },

  // ── test bed ──
  bed: { name: 'Test bed', system: S.bench, description: 'Steel frame that carries the engine, the dynamometer and everything a car would otherwise provide.' },
  mount: { name: 'Engine mount', system: S.bench, description: 'Rubber blocks that carry the engine. They have little to do: the engine hardly shakes.' },
  dyno: {
    name: 'Dynamometer',
    system: S.bench,
    description:
      'An electric brake that takes the place of the car. Field coils in its housing drag on the iron rotor, and the power is turned into heat. The housing hangs in bearings, so the only thing that stops it turning with the rotor is the torque arm: the pull on that arm is the torque of the engine.',
  },
  dynoRotor: { name: 'Dynamometer rotor', system: S.bench, description: 'Toothed iron wheel on the shaft from the engine. The field of the coils sets up currents in it that resist its turning.' },
  loadCell: { name: 'Load cell', system: S.bench, description: 'Measures the pull on the torque arm. That force times the length of the arm is the torque, and torque times speed is the power.' },
  driveShaft: { name: 'Drive shaft', system: S.bench, description: 'From the flywheel to the dynamometer, through two rubber couplings that forgive a little misalignment.' },
  guard: { name: 'Shaft guard', system: S.bench, description: 'Hoops over the spinning shaft.' },
};
