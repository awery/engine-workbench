/** Initial positions of every control of the V8: a cold, shut-down engine on the dynamometer. */
export const INPUT_DEFAULTS: Record<string, number> = {
  ignition: 0, // 0 OFF, 1 ON, 2 START
  throttle: 0, // accelerator pedal, 0..1
  dynoMode: 0, // 0 OFF (free), 1 BRAKE (set torque), 2 HOLD (set speed)
  brake: 0, // brake load, 0..1 of the dynamometer's capacity
  holdRpm: 3000,
  sparkTrim: 0, // degrees added to the control unit's ignition advance
  fuelTrim: 0, // fraction added to the control unit's fuel quantity
  altitude: 0,
  oat: 15,
  warmup: 5,
};
