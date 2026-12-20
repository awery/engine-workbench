/** Initial positions of every control of the turbojet: a cold, shut-down engine on the test stand. */
export const INPUT_DEFAULTS: Record<string, number> = {
  master: 0,
  generator: 0,
  lpPump: 0,
  /** high-pressure fuel cock: the tap between the fuel control and the burners */
  hpCock: 0,
  throttle: 0,
  /** 0 GOVERNED, 1 DIRECT */
  fuelControl: 0,
  /** 0 OFF, 1 MOTOR (starter only), 2 START (starter and igniters) */
  starter: 0,
  /** igniters on continuously, for a relight in flight */
  igniters: 0,
  airspeed: 0,
  altitude: 0,
  oat: 15,
  warmup: 5,
};
