/** Initial positions of every control of the rocket engine: safe on the stand, tanks vented, every valve shut. */
export const INPUT_DEFAULTS: Record<string, number> = {
  /** the automatic cutoffs that watch the engine during a firing: 0 SAFED, 1 ARMED */
  redlines: 1,
  /** helium to the ullage of both run tanks */
  press: 0,
  /** LOX chill-down bleed, which lets liquid oxygen run through the pump and overboard */
  chill: 0,
  /** nitrogen purge of the injector and gas generator manifolds */
  purge: 0,
  /** the igniter fluid cartridges switched into the fuel lines */
  igniters: 0,
  /** helium blown through the turbine to spin the turbopump up */
  spin: 0,
  /** gas generator oxygen and fuel valves */
  gglox: 0,
  ggfuel: 0,
  /** main oxygen and main fuel valves */
  mov: 0,
  mfv: 0,
  /** chamber pressure asked for, as a fraction of rated */
  throttle: 1,
  /** mixture ratio the controller holds in the chamber */
  mixture: 2.4,
  altitude: 0,
  /** temperature of the liquid oxygen in the run tank, deg C */
  loxTemp: -183,
  /** 0 the sea-level bell, 1 with the vacuum extension bolted on */
  nozzle: 0,
};

/** Inputs that describe the surroundings rather than the engine: a reset leaves them where they are. */
export const ENVIRONMENT = ['altitude', 'loxTemp', 'nozzle'];
