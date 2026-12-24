/** Initial positions of every control of the steam locomotive: in the shed after a night with the fire banked, some steam still in the boiler. */
export const INPUT_DEFAULTS: Record<string, number> = {
  /** ashpan dampers, 0 shut .. 1 open */
  damper: 0,
  /** fire hole door, 0 shut .. 1 open */
  door: 0,
  /** steam jet in the chimney that draws the fire when the exhaust does not */
  blower: 0,
  /** 1: the fireman looks after fire and water by himself */
  fireman: 1,
  /** coal put on the fire, kg/min, with the fireman in MANUAL */
  firing: 0,
  /** the two injectors, with the fireman in MANUAL */
  injector: 0,
  exhaustInjector: 0,
  /** regulator, 0 shut .. 1 wide open */
  regulator: 0,
  /** the driver's cut-off scale: 0.65 full forward, 0 middle, -0.65 full reverse */
  cutoff: 0,
  /** drain cocks of the six cylinder ends */
  cocks: 1,
  sand: 0,
  /** brake, 0 off .. 1 full */
  brake: 1,
  /** mass of the train behind the tender, t */
  train: 400,
  /** gradient, in thousandths: 10 climbs one metre in a hundred */
  grade: 0,
  /** state of the rail: 1 dry, 0.55 wet and greasy */
  rail: 1,
  oat: 15,
  /** how many times faster than life the boiler lives */
  warmup: 15,
  /** how many times lighter the train is to get moving */
  haste: 4,
};
