/** Initial positions of every control of the Olympus: a cold, shut-down engine on the stand. */
export const INPUT_DEFAULTS: Record<string, number> = {
  battery: 0,
  generator: 0,
  fuelPumps: 0,
  /** compressed air from the ground cart for the starter: Concorde has no auxiliary power unit */
  startAir: 0,
  /** air-conditioning air drawn from behind the compressor */
  bleed: 0,
  /** start switch: 0 OFF, 1 START (start valve and igniters), 2 RELIGHT (igniters only) */
  startSwitch: 0,
  /** DEBOW holds the engine below idle after light-off until its shafts have straightened */
  debow: 0,
  /** high-pressure fuel valve: 0 shut, 1 open */
  hpValve: 0,
  throttle: 0,
  /** 0 cruise, 1 climb, 2 take-off, 3 contingency */
  rating: 2,
  reheat: 0,
  /** reverse thrust lever: 0 stowed; lifting it swings the buckets, then 0.15 .. 1 is reverse idle to maximum reverse */
  reverse: 0,
  /** intake computer: 1 automatic, 0 manual (the two levers below) */
  intakeAuto: 1,
  /** by hand: ramps 0 up .. 1 down, spill door 0 shut .. 1 open */
  ramp: 0,
  spill: 0,
  mach: 0,
  altitude: 0,
  oat: 15,
  warmup: 5,
};

/** Conditions set by the operator that a reset of the bench leaves alone. */
export const ENVIRONMENT = ['mach', 'altitude', 'oat', 'warmup'] as const;
