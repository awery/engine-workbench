/** Initial positions of every control of the flat-four: a cold, shut-down engine. */
export const INPUT_DEFAULTS: Record<string, number> = {
  throttle: 0,
  mixture: 0,
  prop: 1,
  propManual: 0,
  pitchManual: 16,
  carbHeat: 0,
  master: 0,
  alternator: 0,
  fuelPump: 0,
  fuelValve: 0,
  ignition: 0, // 0 OFF, 1 R, 2 L, 3 BOTH, 4 START
  airspeed: 0,
  altitude: 0,
  oat: 15,
  humidity: 0.4,
  warmup: 5,
};
