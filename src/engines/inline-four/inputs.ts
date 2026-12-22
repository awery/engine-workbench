/** Initial positions of every control of the inline four: a cold, shut-down engine on the dynamometer. */
export const INPUT_DEFAULTS: Record<string, number> = {
  ignition: 0, // 0 OFF, 1 ON, 2 START
  throttle: 0, // accelerator pedal, 0..1
  clutch: 0, // clutch pedal, 0 released (engaged) .. 1 pressed (free)
  dynoMode: 0, // 0 FREE, 1 BRAKE (set torque), 2 HOLD (set speed), 3 ROAD (a car in gear)
  brake: 0, // brake load, 0..1 of the dynamometer's capacity; the car's foot brake in ROAD mode
  holdRpm: 3000,
  gear: 0, // ROAD mode: 0 neutral, 1..6
  sparkTrim: 0, // degrees added to the control unit's ignition advance
  boostTrim: 0, // bar added to the control unit's boost target
  camMode: 0, // 0 the control unit's map, 1 held retarded, 2 held advanced
  altitude: 0,
  oat: 15,
  warmup: 5,
};
