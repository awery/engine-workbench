/** Initial positions of every control of the radial: a cold engine that has stood overnight. */
export const INPUT_DEFAULTS: Record<string, number> = {
  throttle: 0,
  mixture: 0, // 0 IDLE CUT-OFF, 1 AUTO LEAN, 2 AUTO RICH
  prop: 1, // propeller lever: 0 full DECREASE RPM (coarse), 1 full INCREASE RPM
  propManual: 0,
  pitchManual: 16,
  carbHeat: 0,
  cowlFlaps: 1,
  master: 0,
  generator: 0,
  starter: 0, // 0 OFF, 1 START, 2 START + BOOST; held while cranking
  fuelValve: 0,
  ignition: 0, // 0 OFF, 1 R, 2 L, 3 BOTH
  airspeed: 0,
  altitude: 0,
  oat: 15,
  humidity: 0.4,
  standHours: 12,
  warmup: 5,
};
