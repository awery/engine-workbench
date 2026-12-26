/** Initial positions of every control of the rotary engine: a cold, shut-down engine on the dynamometer. */
export const INPUT_DEFAULTS: Record<string, number> = {
  ignition: 0, // 0 OFF, 1 ON, 2 START
  throttle: 0, // accelerator pedal, 0..1
  crankTest: 0, // 1: coils and injectors unplugged, for a compression test
  dynoMode: 0, // 0 FREE, 1 BRAKE (set torque), 2 HOLD (set speed)
  brake: 0, // brake load, 0..1 of the dynamometer's capacity
  holdRpm: 3000,
  plugs: 0, // 0 both plugs of each rotor, 1 the leading ones alone, 2 the trailing ones alone
  sparkTrim: 0, // degrees added to the control unit's ignition advance
  boostTrim: 0, // bar added to the control unit's boost target
  altitude: 0,
  oat: 15,
  warmup: 5,
};
