import type { PartText } from '../shared/rigkit';

/** What the operator is told about each part when pointing at it. */

const ROOF = 'From the wire';
const HV = 'Transformer';
const POWER = 'Power electronics';
const MOTOR = 'Motors';
const DRIVE = 'Drive';
const BOGIE = 'Bogie';
const BRAKE = 'Brakes';
const COOL = 'Cooling';
const AUX = 'Air and battery';
const BODY = 'Body';
const CAB = 'Cab';
const PLANT = 'Testing plant';

export const PART_TEXT: Record<string, PartText> = {
  // ── roof ──
  pantoAc: { name: 'Pantograph for 25 kV', system: ROOF, description: 'Air pressure stretches its springs, and they press two strips of carbon against the wire with some 70 newtons. The wire moves up and down between its masts, and the pan has to follow it at 72 metres a second. On the new line only the rear power car has its pantograph up; a cable along the roofs of the train feeds the one in front.' },
  pantoDc: { name: 'Pantograph for 1500 V', system: ROOF, description: 'The old main line gives direct current at 1500 volts: seventeen times less voltage, and so many times more current for the same power. That takes a wider, heavier pan, and both power cars raise their own.' },
  insulators: { name: 'Insulators', system: ROOF, description: 'Porcelain between what is at 25,000 volts and the roof, which is at none. The sheds make the way along the surface long, so that rain and dirt do not lead the current across.' },
  roofLine: { name: 'Roof bar, 25 kV', system: ROOF, description: 'Bare bar along the roof from the pantograph to the main breaker and on to the transformer. Nobody climbs up here before the wire is dead and earthed.' },
  hvBreaker: { name: 'Main breaker', system: ROOF, description: 'Everything on the train that takes power hangs behind this one switch, and every protection works by opening it. It breaks the current in a blast of compressed air, within a few hundredths of a second. Two bangs mean it has closed or opened.' },
  bushing: { name: 'Bushing', system: HV, description: 'Leads the 25,000 volts through the roof and the lid of the tank to the winding inside.' },

  // ── transformer ──
  tank: { name: 'Transformer tank', system: HV, description: 'The heaviest thing in the car sits in the middle of it, low between the bogies. The tank is full of oil that insulates the windings and carries their heat away. Under the 1500 V wire it rides along for nothing: direct current cannot pass a transformer.' },
  core: { name: 'Iron core', system: HV, description: 'Thousands of thin sheets of steel. The current in the outer winding makes them a magnet that changes its poles a hundred times a second, and that change is what drives the current in the inner ones. The sheets stretch and shrink a little with it: this is the hum.' },
  primary: { name: 'Winding of the wire', system: HV, description: 'Many turns of thin copper for 25,000 volts and little current, wound in flat discs with oil between them.' },
  secondary: { name: 'Windings of the motors', system: HV, description: 'A few turns of thick copper, a separate winding for each bogie: about 1500 volts, and close to a thousand amperes. If one circuit fails, the others go on.' },
  barrier: { name: 'Insulation between the windings', system: HV, description: 'Pressed board soaked in oil. On one side of it are 25,000 volts, on the other 1500.' },
  terminals: { name: 'Terminals', system: HV, description: 'Two for each bogie, on the lid of the tank.' },
  cooler: { name: 'Oil cooler', system: COOL, description: 'A pump drives the hot oil from the top of the tank through this radiator and back in below, while a fan blows air through the fins.' },

  // ── power electronics ──
  rack: { name: 'Traction rack', system: POWER, description: 'All that one bogie needs to run by itself: its bridge of thyristors and diodes, the contactors that turn its motors from pulling to braking, and the electronics that tell the thyristors when. The train has six of these circuits.' },
  thyristors: { name: 'Thyristors', system: POWER, description: 'Discs of silicon as wide as a saucer, pressed between cooling fins. A thyristor blocks the current until it gets a short pulse; then it conducts until the current stops by itself, a hundredth of a second later. Firing it earlier or later in each half wave sets the voltage of the motors without any steps. Before, locomotives did this with a switch of many contacts on the transformer. A row lights up while it conducts.' },
  diodes: { name: 'Diodes', system: POWER, description: 'Valves without a trigger: current goes through one way and never the other. When no thyristor conducts, the coil keeps its current going round through them.' },
  heatSinks: { name: 'Cooling fins', system: POWER, description: 'Each cell loses about a volt and a half, and with a thousand amperes that is more heat than a fan heater makes, from a disc the size of a hand. The fins on both of its faces carry it into the wind.' },
  contactors: { name: 'Contactors', system: POWER, description: 'Large switches worked by air. They connect the motors to the bridge for pulling or to the resistors for braking, and turn the current round for running backwards. The electronics take the current to zero first, so that they never have to break any.' },
  capacitors: { name: 'Capacitors for the chopper', system: POWER, description: 'Direct current never stops by itself, so a thyristor that has started to conduct would never stop either. These give it a kick of current the wrong way, and it goes out: three hundred times a second.' },
  gate: { name: 'Control electronics', system: POWER, description: 'Compares the current that flows with the current that is asked for, and moves the firing of the thyristors until they agree. Boards full of transistors, in the seventies the newest thing on the train.' },
  common: { name: 'Line filter and fast breaker', system: POWER, description: 'For running under 1500 volts. The capacitors give and take the pulses of the choppers so that the wire, and the signals that use the rails, see a steady current. The breaker beside them is built to stop a direct current, which has no zero to wait for.' },
  coil: { name: 'Smoothing coil', system: POWER, description: 'The bridge gives voltage in humps, a hundred a second. A coil resists every change of the current, and lets the motors have it nearly steady. Without it they would jerk and spark.' },
  cables: { name: 'Power cables', system: POWER, description: 'Copper as thick as a thumb, for five hundred amperes and more, in pairs so that their magnetic fields cancel.' },

  // ── motors ──
  motorFrame: { name: 'Traction motor', system: MOTOR, description: 'Direct current, type TAB 676: 535 kW at 1100 volts and 530 amperes, 1560 kg. Twelve of them drive the train. They do not ride on the bogie but hang from the body, on springs, which was the great idea of this train: a light bogie runs quietly at 300 km/h, a heavy one hammers the track.' },
  poles: { name: 'Poles', system: MOTOR, description: 'Four electromagnets round the armature, and between them four narrow ones. Those undo the field of the armature just where the brushes stand, so that the current can turn round there without sparks.' },
  fieldCoils: { name: 'Field coils', system: MOTOR, description: 'In a series motor the same current goes through the armature and through these coils: a strong current makes a strong field, and the pull grows with the product of both. Near full speed part of the current is led past them. When braking they are fed from the battery, and the motor is a generator.' },
  armature: { name: 'Armature', system: MOTOR, description: 'Iron sheets on a shaft, with copper bars in their slots. In the field of the poles every bar with current in it is pushed sideways, and all the pushes together turn the shaft. Turning, the bars also make a voltage against the current, more of it the faster they go. That is what the motor has to be fed against.' },
  commutator: { name: 'Commutator', system: MOTOR, description: 'A drum of copper bars, each joined to the winding. The brushes slide on it, and as it turns it keeps changing over which bars of the armature carry the current which way. It sets the limits of this kind of motor: too much voltage from bar to bar, and an arc runs round. The next TGV had motors without one.' },
  brushes: { name: 'Brushes', system: MOTOR, description: 'Blocks of carbon, pressed on the turning copper by springs. They wear away, and are changed every few months.' },
  bellows: { name: 'Bellows', system: COOL, description: 'Cooling air comes from the body into the motor through these. A motor of this size has to be blown through all the time: the heat in its windings would ruin them within minutes.' },

  // ── drive ──
  bodyCase: { name: 'Gear case on the motor', system: DRIVE, description: 'The first pair of gears, 34 teeth to 37, hanging from the body with the motor. Its large wheel is hollow, with the first joint of the sliding shaft inside.' },
  tripod: { name: 'Sliding shaft with tripod joints', system: DRIVE, description: 'The motor moves with the body, the axle with the track, by centimetres up, down and sideways, and between them go 535 kW. This shaft does it: at each end three rollers sit in the grooves of a cup, and can slide and tilt while they turn it. Cars with front-wheel drive have the same joint.' },
  gears: { name: 'Gears', system: DRIVE, description: '34 teeth drive 37, and on the same shaft 36 drive 64 on the axle: the motor turns 1.93 times for each turn of the wheels, 2900 times a minute at 260 km/h.' },
  axleCase: { name: 'Gear case on the axle', system: DRIVE, description: 'The second pair of gears, riding on the axle. An arm to the frame of the bogie keeps it from turning round with the wheels.' },

  // ── bogie ──
  wheelset: { name: 'Driving wheels', system: BOGIE, description: 'Each wheel is 920 mm across when new and carries 8 tonnes. The treads are almost flat: a stronger cone would steer better in curves but start the bogie weaving at high speed.' },
  bogieFrame: { name: 'Bogie frame', system: BOGIE, description: 'Two beams joined by two tubes, with 3 metres between the axles. With no motors to carry, it is light. In 1981 one of these ran at 380 km/h.' },
  axleBoxes: { name: 'Axle boxes', system: BOGIE, description: 'The bearings of the axles, held fore and aft by rods with rubber in their joints. How stiff these are decides at which speed the bogie would begin to weave from side to side.' },
  springs: { name: 'Springs', system: BOGIE, description: 'Small coil springs between axle boxes and frame, a large one under each side of the body.' },
  dampers: { name: 'Dampers', system: BOGIE, description: 'The long ones, lying along the bogie, resist its turning under the body. They are what keeps it from weaving at speed.' },
  pivot: { name: 'Pivot', system: BOGIE, description: 'The bogie pulls the body along by this pin, low down, so that pulling hard does not take weight off the front axle.' },
  brakeBlocks: { name: 'Brake blocks', system: BRAKE, description: 'Pressed on the treads of the wheels. They serve for the last metres and in an emergency. There is no room for brake discs on an axle with a motor: those are under the coaches, four on each axle.' },
  resistors: { name: 'Brake resistors', system: BRAKE, description: 'When the motors brake, their current ends here: ribbons of a metal that can glow red without harm, in a stream of air. 1300 kilowatts for each bogie. All the energy of the train goes into the wind; later trains send it back into the wire.' },
  fairing: { name: 'Raised roof', system: BODY, description: 'Behind the cab the roof rises over the brake resistors. Their hot air leaves through the louvres in its sides.' },

  // ── cooling, air, battery ──
  blower: { name: 'Motor blower', system: COOL, description: 'Sends air through the two motors of a bogie, along a duct in the floor and down through the bellows.' },
  duct: { name: 'Air duct', system: COOL, description: 'Cooling air on its way to the motors.' },
  compressor: { name: 'Compressor and air tanks', system: AUX, description: 'Air for the brakes, the pantographs, the contactors, the doors and the horn, at 8 to 9 bar.' },
  battery: { name: 'Battery', system: AUX, description: '72 volts. Without it the pantograph does not rise and the breaker does not close. It also feeds the fields of the motors when they brake, which is why the electric brake works even when the wire is dead.' },
  charger: { name: 'Charger and auxiliaries', system: AUX, description: 'Makes direct current for the battery, and what the fans and the compressor need.' },

  // ── body ──
  hull: { name: 'Body', system: BODY, description: 'Steel, 22 metres long, 2.81 wide. Jacques Cooper gave the train its shape, and the orange that nobody had seen on a railway before. Trials in the wind tunnel went before it: at 260 km/h three quarters of the resistance is air.' },
  nose: { name: 'Coupler cover', system: BODY, description: 'A cap in two halves. Behind it is a coupler to join two trains into one, or to be towed by.' },
  windows: { name: 'Windscreen and cab windows', system: BODY, description: 'Glass in many layers, tested by firing a one-kilogram aluminium cylinder at it: at this speed a bird hits like a shell.' },
  lamps: { name: 'Headlamps', system: BODY, description: 'More to be seen by than to see by: at 260 km/h the train needs over three kilometres to stop, and no lamp reaches that far.' },
  plough: { name: 'Plough', system: BODY, description: 'Keeps whatever lies on the track from getting under the first axle, and the air from getting under the train.' },
  floor: { name: 'Floor and walls', system: BODY, description: 'The motors hang below this floor.' },
  driver: { name: 'Driver', system: CAB, description: 'Sits in the middle, alone. A pedal or the rim of the wheel has to be touched and let go every minute; otherwise the train takes it that the driver is not well, and stops.' },
  desk: { name: 'Desk', system: CAB, description: 'The handwheel sets the traction or the speed. The speed that is allowed is shown here, sent through the rails: beyond 200 km/h signals beside the track go by too fast to be read.' },

  // ── plant ──
  rollers: { name: 'Rollers', system: PLANT, description: 'In place of the track. They turn under the wheels, and a machine on each shaft holds them back as the weight and the air resistance of the whole train would.' },
  machines: { name: 'Roller brakes', system: PLANT, description: 'Generators that take the power of the wheels. The forces and the time to gather speed are those of the whole train of 418 tonnes.' },
  plant: { name: 'Foundation', system: PLANT, description: 'What the rollers stand on.' },
  catenary: { name: 'Overhead wire', system: PLANT, description: 'The contact wire, hard copper as thick as a finger, 5.08 m above the rail, and the rope that carries it. A pull of 1.4 tonnes keeps the wire straight. The faster the train, the tighter it has to be: the wave that the pantograph pushes along must run ahead of it.' },
  drawbar: { name: 'Measured drawbar', system: PLANT, description: 'Holds the car to a post and weighs its pull: that of its four motors, less what the car itself takes to move.' },
  figure: { name: 'Somebody 1.75 m tall', system: PLANT, description: 'To show how big it is.' },
};
