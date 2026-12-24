import type { PartText } from '../shared/rigkit';

/**
 * What the operator is told about each part of the Olympus when pointing at
 * it. Kept apart from the 3D code so the text can be read and edited as text.
 */

const S = {
  intake: 'Intake',
  lp: 'Low-pressure compressor',
  hp: 'High-pressure compressor',
  combustion: 'Combustion chamber',
  turbines: 'Turbines',
  exhaust: 'Exhaust',
  reheat: 'Reheat',
  primary: 'Primary nozzle',
  secondary: 'Secondary nozzle',
  rotors: 'Rotors',
  fuel: 'Fuel system',
  starting: 'Starting and ignition',
  air: 'Bleed air',
  oil: 'Lubrication',
  accessories: 'Accessories and control',
  stand: 'Test stand',
};

export const PART_TEXT: Record<string, PartText> = {
  // ── intake ──
  intakeWalls: {
    name: 'Intake side walls',
    system: S.intake,
    description:
      'They close the intake at the sides. Their front edges slope back from the roof to the lip along the line of the first shock at Mach 2, so that no compressed air escapes sideways ahead of the mouth. On the aircraft two of these intakes stand side by side under each wing, with a wall between them.',
  },
  wedge: {
    name: 'Roof and wedge',
    system: S.intake,
    description:
      'The front of the roof slopes down by 7°. Meeting it at Mach 2, the air is turned abruptly and a shock wave springs from the edge. Because it slants, it is gentle: it slows the air to Mach 1.77 and raises its pressure by half, and wastes less than one per cent. Behind the wedge the roof is hollow, to house the ramps and their machinery.',
  },
  frontRamp: {
    name: 'Front ramp',
    system: S.intake,
    description:
      'A movable part of the roof, hinged at its front edge. From Mach 1.6 it is lowered to turn the air further, by up to 12.5°, through a fan of weak shocks that lose almost nothing. It leaves the last shock air at Mach 1.4, whatever the speed of flight. On the real intake its surface is slightly curved; here it is drawn flat.',
  },
  rearRamp: {
    name: 'Rear ramp',
    system: S.intake,
    description:
      'It carries the roof on from the front ramp to the engine, and moves with it. Between the throat and the engine the duct widens again, and the air, now slower than sound, slows to half the speed of sound and gains the last of its pressure. The gap in front of the ramp draws off the tired layer of air along the roof, which would otherwise break away from it under the last shock.',
  },
  rampJacks: { name: 'Ramp actuators', system: S.intake, description: 'Two jacks driven together by a shaft across the roof, worked by hydraulics on the order of the intake’s own computer. It reads the Mach number and the pressures in the intake and sets the ramps to match.' },
  lip: {
    name: 'Lower lip',
    system: S.intake,
    description:
      'As thin as a knife: a thick, round lip like an airliner’s would push a strong shock ahead of itself and cost a great deal of drag. At Mach 2 the shock from the wedge falls just ahead of it. The price of sharpness is paid when standing still, when the air has to turn round the edge; that is what the vane behind it is for.',
  },
  spillDoor: {
    name: 'Spill door',
    system: S.intake,
    description:
      'The engine’s appetite falls when the throttle is closed, but at Mach 2 the mouth goes on catching the same air. The door in the floor lets the surplus out backward. Without it the pressure would build up until the shocks were pushed out of the mouth, and the intake would surge.',
  },
  vane: {
    name: 'Auxiliary inlet vane',
    system: S.intake,
    description: 'A free-swinging flap in the spill door. At take-off the engine wants more air than the sharp-lipped mouth lets in easily; the suction in the duct draws the flap open and the rest comes in from below. As the aircraft gathers speed the pressure in the duct blows it shut, by about Mach 0.9.',
  },
  transition: { name: 'Transition duct', system: S.intake, description: 'The last part of the intake changes from square to round without disturbing the air. It arrives at the compressor at half the speed of sound in take-off and cruise alike: the engine hardly knows it is flying.' },

  // ── low-pressure compressor ──
  noseBullet: { name: 'Nose bullet', system: S.lp, description: 'It leads the air smoothly outward to the root of the first blades, and covers the front bearing of the low-pressure shaft. Hot air from the compressor keeps ice off it and off the five struts that hold it.' },
  inletStruts: { name: 'Inlet struts', system: S.lp, description: 'Five struts carry the front bearing across the mouth of the engine. There are no guide vanes behind them: the first row of blades meets the air directly, which saves weight and gives ice nothing to build up on.' },
  lpcBlades: {
    name: 'Low-pressure compressor blades',
    system: S.lp,
    description:
      'Seven rows of titanium blades raise the pressure about four times. The tips of the first row move at 410 m/s, faster than sound. At Mach 2 the air arrives at 120 °C, which to a compressor is thin and slippery: its corrected speed falls to 88 % although the shaft turns at nearly 100 %.',
  },
  lpcVanes: { name: 'Low-pressure compressor vanes', system: S.lp, description: 'Between the rows of blades stand rows of fixed vanes. Each turns the swirl the blades have given the air back into pressure, and delivers it to the next row at the right angle.' },
  lpcCase: { name: 'Low-pressure compressor case', system: S.lp, description: 'It holds the vanes and contains the pressure. Titanium in front; toward the rear, where the air of a Mach 2 cruise is over 330 °C, heat-resisting steel.' },
  lpDrum: { name: 'Low-pressure rotor drum', system: S.rotors, description: 'Seven discs joined at their rims to a drum. Each disc carries the pull of its blades: at full speed, several tonnes for every blade of the first row.' },
  lpShaft: { name: 'Low-pressure shaft', system: S.rotors, description: 'It passes through the middle of the high-pressure rotor and joins the rear turbine to the front compressor. No gears or couplings tie the two shafts together: each finds its own speed.' },
  midCase: { name: 'Intermediate casing', system: S.rotors, description: 'The backbone of the engine, between the two compressors. Its eight struts carry the bearings of both shafts, the drive down to the accessories, and the engine’s front mountings, through which its thrust reaches the aircraft.' },

  // ── high-pressure compressor ──
  hpcBlades: { name: 'High-pressure compressor blades', system: S.hp, description: 'Seven more stages, on their own shaft, raise the pressure another 3.6 times. At Mach 2 the air leaves them at about 580 °C: the last stages are made of the kind of nickel alloy that other engines keep for their turbines.' },
  hpcVanes: { name: 'High-pressure compressor vanes', system: S.hp, description: 'All fixed. Many engines need vanes that turn to keep a long compressor from stalling at low speed; splitting the work between two shafts makes them unnecessary here.' },
  hpcCase: { name: 'High-pressure compressor case', system: S.hp, description: 'It takes the pressure of the compressed air: 15 bar at take-off. The rings outside stand over the rows of vanes.' },
  hpRotor: { name: 'High-pressure rotor', system: S.rotors, description: 'Drum, shaft and turbine disc in one, turning at up to 8,530 rev/min round the low-pressure shaft. This is the spool the starter turns and the throttle governs. If it cools unevenly after a hot stop it bends by a hair’s breadth; the debow run lets it straighten before it is hurried.' },

  // ── combustion chamber ──
  combustorCase: { name: 'Combustion chamber case', system: S.combustion, description: 'The pressure vessel of the engine. Air from the compressor flows between it and the liner, keeps both cool, and enters the liner through its holes.' },
  liner: {
    name: 'Liner',
    system: S.combustion,
    description: 'One ring-shaped flame tube in place of the eight separate cans of earlier Olympus engines. That change, with the vaporising burners, ended the smoke for which the prototypes were known. The flame in it is far hotter than its metal could bear; a film of air along the wall keeps the two apart.',
  },
  burners: {
    name: 'Vaporising burners',
    system: S.combustion,
    description:
      'Sixteen T-shaped tubes standing in the flame. Fuel and a little air enter at the stem; the heat turns the fuel to vapour inside, and the mixture leaves by the two arms, back toward the front wall. Vapour burns completely and without soot. The fuel that passes through also keeps the tubes from melting.',
  },
  manifold: { name: 'Fuel manifold', system: S.fuel, description: 'It shares the fuel out evenly between the sixteen burners.' },
  igniters: { name: 'Igniter plugs', system: S.starting, description: 'Two plugs, low on either side, give a heavy spark about twice a second while the engine is started or relit.' },

  // ── turbines ──
  hptNgv: { name: 'High-pressure turbine vanes', system: S.turbines, description: 'The hottest metal in the engine. They turn the gas to meet the blades at the right angle and speed it up to the speed of sound. Air from the compressor is led through them to cool them.' },
  hptBlades: {
    name: 'High-pressure turbine blades',
    system: S.turbines,
    description: 'One row drives the high-pressure compressor: about 45 MW at take-off. The blades are cast hollow and cooled from inside by compressor air, which at Mach 2 is itself at 580 °C. An airliner’s engine works its turbine hard for the few minutes of take-off; this one does it for three hours of cruise.',
  },
  lptNozzles: { name: 'Low-pressure turbine vanes', system: S.turbines, description: 'They turn the gas leaving the first turbine on to the blades of the second.' },
  lptBlades: { name: 'Low-pressure turbine blades', system: S.turbines, description: 'One row drives the low-pressure compressor through the long inner shaft. How much it draws from the gas depends on the pressure behind it, which the primary nozzle sets: opening the nozzle speeds this spool up and leaves the other alone.' },
  turbineCase: { name: 'Turbine case', system: S.turbines, description: 'It surrounds both turbines and widens behind them, where the gas slows down on its way to the jet pipe. The rear mountings of the engine hold it here.' },
  lptDisc: { name: 'Turbine disc', system: S.rotors, description: 'It holds its blades against their pull and takes their torque into the shaft. Air from the compressor flows over both faces to keep it cool.' },
  rearFrame: { name: 'Exhaust struts', system: S.exhaust, description: 'Eight struts across the exhaust carry the rear bearing and take the last of the swirl out of the gas.' },
  egtProbes: { name: 'Exhaust thermocouples', system: S.exhaust, description: 'Sixteen probes in the gas behind the turbines measure its temperature, the EGT on the panel. The control never lets it pass the limit of the rating.' },
  exhaustCone: { name: 'Exhaust cone', system: S.exhaust, description: 'It fills the space behind the turbine disc so that the ring of gas can close to a round jet without breaking up. The reheat’s spray ring and flame holder ride on its tail.' },
  jetPipe: { name: 'Jet pipe', system: S.exhaust, description: 'It leads the gas to the nozzle, and with the reheat lit it is a second combustion chamber: 1,100 °C and more inside. The gas along the wall is kept cooler by the lining.' },
  jetLining: { name: 'Jet pipe lining', system: S.exhaust, description: 'A thin corrugated sleeve inside the jet pipe. Gas that has not passed through the reheat flame flows behind it and keeps the pipe itself below its limit.' },

  // ── reheat ──
  sprayRing: { name: 'Reheat spray ring', system: S.reheat, description: 'One ring sprays the reheat fuel into the exhaust, which still holds three quarters of its oxygen. Other reheats have several rings to burn all of it; Concorde’s adds only a fifth to the thrust, and one ring does.' },
  flameHolder: { name: 'Flame holder', system: S.reheat, description: 'A gutter of V-shaped section, open side downstream. The gas rushes past at ten times the speed a flame can travel, but in the lee of the gutter it eddies, and there the flame holds and lights the rest.' },
  reheatIgniter: { name: 'Reheat igniter', system: S.reheat, description: 'A single electric igniter lights the reheat behind the flame holder. For the first three seconds the fuel is held at a fixed share of the main fuel; only when the flame is steady is it brought up to its schedule.' },
  reheatPump: { name: 'Reheat fuel pump', system: S.fuel, description: 'Driven by a small turbine on air from the compressor: it needs to run only for the few minutes in which the reheat burns, and stands idle for the rest of the flight.' },

  // ── nozzles ──
  petals: {
    name: 'Primary nozzle petals',
    system: S.primary,
    description:
      'Thirty-six petals form the throat of the nozzle: eighteen are driven, the eighteen between cover the gaps. Its area sets the pressure behind the turbines and with it the speed of the low-pressure spool. It opens when the reheat is lit, so that the hotter, bulkier gas gets out without the compressors feeling anything.',
  },
  jacks: { name: 'Nozzle jacks', system: S.primary, description: 'Eighteen jacks worked by compressor air press rollers on the backs of the driven petals. They can only push the nozzle shut. The gas inside pushes it open whenever they give way, so a failure leaves it wide open, which is the safe side.' },
  secondaryRing: {
    name: 'Secondary nozzle',
    system: S.secondary,
    description: 'At Mach 2 the jet leaves the primary nozzle with eight or nine times the pressure of the air outside. Let loose there, it would burst sideways and waste itself. The secondary nozzle lets it widen gradually and push on the walls as it does: they carry over a fifth of the cruise thrust. Cool air that has come round the engine flows between jet and wall.',
  },
  sideWalls: { name: 'Fixed side walls', system: S.secondary, description: 'They close the nozzle at the sides, between the two buckets, and carry the bucket pivots.' },
  buckets: {
    name: 'Buckets',
    system: S.secondary,
    description:
      'Two shells that do three jobs. In supersonic flight, at 0°, they form the widening nozzle. For take-off they turn to 21°, which narrows the exit to suit the low pressure and lets outside air in ahead of them. After landing they swing to 73°, meet behind the jet and turn it forward, above and below: reverse thrust.',
  },
  bucketJacks: { name: 'Bucket drive', system: S.secondary, description: 'An air motor on top of the nozzle turns flexible shafts round it to four screw jacks. Screws cannot be pushed back by the load on them: the buckets stay where they were put even without air.' },

  // ── bearings ──
  frontBearing: { name: 'Front bearing', system: S.rotors, description: 'A ball bearing in the nose bullet. It holds the front of the low-pressure shaft and takes the difference between the forward pull of its compressor and the backward push on its turbine.' },
  coreBearings: { name: 'Middle bearings', system: S.rotors, description: 'Between the compressors the low-pressure shaft runs in a roller bearing and the high-pressure rotor in a ball bearing that also locates it fore and aft. A second roller bearing carries the high-pressure rotor ahead of its turbine.' },
  rearBearing: { name: 'Rear bearing', system: S.rotors, description: 'A roller bearing inside the exhaust cone carries the turbine end of the low-pressure shaft and lets it grow in length as it heats up. It lives in the hottest place in the engine that oil can go to.' },

  // ── accessories ──
  radialDrive: { name: 'Accessory drive', system: S.accessories, description: 'A bevel gear on the front of the high-pressure rotor drives a shaft down through a strut to the gearbox. When the engine is started, the starter drives the rotor the other way through it.' },
  gearbox: { name: 'Accessory gearbox', system: S.accessories, description: 'It shares the drive out between the starter, the generator and the pumps under the engine.' },
  starter: { name: 'Air starter', system: S.starting, description: 'A small turbine that turns the high-pressure rotor on compressed air. Its clutch lets go when the engine outruns it. Concorde carried no auxiliary power unit: the air came from a ground cart, or, for the other three engines, from the one already running.' },
  generator: { name: 'Generator', system: S.accessories, description: 'It makes the electricity for the aircraft, through a constant-speed drive that keeps the frequency steady whatever the engine does.' },
  fuelPump: { name: 'Fuel pump', system: S.fuel, description: 'It raises the fuel to the pressure needed to push it into the combustion chamber. At Mach 2 the fuel is also the aircraft’s coolant: by the time it gets here it has taken up heat from the cabin air, the hydraulics and the oil.' },
  fcu: { name: 'Fuel control unit', system: S.fuel, description: 'A valve moved by an electric motor meters the fuel, on the orders of the electronic control.' },
  oilPump: { name: 'Oil pumps', system: S.oil, description: 'One pump sends oil to the bearings and gears; others suck it back out of the bearing chambers.' },
  oilTank: { name: 'Oil tank', system: S.oil, description: 'Bent round the casing to keep the engine slim: every centimetre of width costs drag at Mach 2.' },
  oilCooler: { name: 'Fuel-cooled oil cooler', system: S.oil, description: 'In air at 120 °C nothing can be cooled by the air outside. The oil gives its heat to the fuel, which carries it into the engine and wins back a little of it as thrust.' },
  eec: {
    name: 'Electronic control',
    system: S.accessories,
    description: 'The Olympus 593 was the first engine in airline service run entirely by electronics, analogue ones, with no mechanical link to the throttle. One box governs the fuel and the primary nozzle; a second stands by to take over.',
  },
  exciter: { name: 'Ignition unit', system: S.starting, description: 'It stores up electric charge and lets it go through the igniter plugs in heavy sparks.' },
  ignitionLeads: { name: 'Ignition leads', system: S.starting, description: 'Screened cables from the ignition unit to the two plugs.' },
  bleedValve: { name: 'Bleed valve', system: S.air, description: 'It takes air from behind the high-pressure compressor for the cabin.' },
  bleedDuct: { name: 'Cabin air duct', system: S.air, description: 'It leads to the wing. At Mach 2 the air in it is far too hot to use: it is cooled by outside air, by a cold-air turbine and by the fuel before it reaches the passengers.' },
  startDuct: { name: 'Starter inlet', system: S.starting, description: 'The elbow through which the starter takes its air, with the start valve inside.' },
  fuelLine: { name: 'Fuel pipes', system: S.fuel, description: 'From the tanks to the pump, on through the oil cooler and the control unit to the sixteen burners, and back along the engine to the reheat.' },
  oilLine: { name: 'Oil pipes', system: S.oil, description: 'Pressure oil to the front, middle and rear bearings, and the return through the cooler to the tank.' },

  // ── the stand ──
  stand: { name: 'Thrust cradle', system: S.stand, description: 'It carries intake, engine and nozzles as they sit in the aircraft, and stands on thin steel plates that bend easily fore and aft. A real test house for Mach 2 has to blow the engine with heated air at the speed and pressure of flight; the bench imagines that part.' },
  loadCell: { name: 'Load cell', system: S.stand, description: 'It holds the cradle back and measures the thrust.' },
  airCart: { name: 'Air cart', system: S.stand, description: 'A compressor on wheels: compressed air for the starter.' },
  airHose: { name: 'Air hose', system: S.stand, description: 'It hangs slack, so that it carries none of the thrust past the load cell.' },
  harness: { name: 'Control cable', system: S.stand, description: 'Power for the electronic control before the engine makes its own, and the signals from the throttle.' },
  figure: { name: 'Fitter', system: S.stand, description: 'For scale: 1.75 m tall. Nobody stands here when the engine runs.' },
};
