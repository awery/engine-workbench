/** Initial positions of every control of the turboprop: a cold, shut-down engine on the test stand with its propeller feathered. */
export const INPUT_DEFAULTS: Record<string, number> = {
  master: 0,
  generator: 0,
  boostPump: 0,
  /** 0 OFF, 1 MOTOR (starter only), 2 START (starter and igniters) */
  starter: 0,
  /** 0 AUTO (igniters only while starting), 1 ON (continuous) */
  ignition: 0,
  /** 0 FUEL CUT-OFF, 1 LOW IDLE, 2 HIGH IDLE */
  condition: 0,
  /** -1 full reverse .. 0 flight idle .. 1 maximum; the stretch just below idle is the beta range */
  power: 0,
  /** 0 FEATHER; above the feather detent the speed the governor holds, from minimum to maximum */
  propLever: 0,
  /** 0 NORMAL, 1 BYPASS: the inertial separator's vanes lowered to throw ice and debris out */
  separator: 0,
  airspeed: 0,
  altitude: 0,
  oat: 15,
  warmup: 5,
};
