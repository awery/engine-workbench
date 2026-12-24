/** Initial positions of every control of the TGV: parked for the night, pantographs down, brake on. */
export const INPUT_DEFAULTS: Record<string, number> = {
  /** battery switch: without it nothing on the train can be told to do anything */
  battery: 0,
  /** pantograph: 0 down, 1 the one for 25 kV, 2 the one for 1500 V */
  panto: 0,
  /** main breaker */
  breaker: 0,
  /** 1 forward, 0 middle, -1 reverse */
  reverser: 0,
  /** how much of the pull is asked for, 0..1 */
  traction: 0,
  /** brake handle, 0 off .. 1 full */
  brake: 1,
  /** hold the speed that is set */
  cruise: 0,
  /** km/h */
  setSpeed: 260,
  /** electric brake in use */
  ebrake: 1,
  /** field weakening left to the control */
  shunt: 1,
  /** wheel slip protection */
  antislip: 1,

  /** the wire overhead: 0 none, 1 25 kV 50 Hz, 2 1500 V direct current */
  wire: 1,
  /** its voltage, as a share of the nominal */
  wireLevel: 1,
  /** gradient, in thousandths */
  grade: 0,
  /** state of the rail: 1 dry */
  rail: 1,
  /** mass of the train, t */
  mass: 418,
  oat: 15,
  /** how many times faster than life the train gathers speed, slows down, warms and cools */
  haste: 6,
};
