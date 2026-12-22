/** Initial positions of every control of the turbofan: a cold, shut-down engine in the test cell. */
export const INPUT_DEFAULTS: Record<string, number> = {
  battery: 0,
  generator: 0,
  /** compressed air from the auxiliary power unit into the bleed duct */
  apuBleed: 0,
  /** the engine's own bleed valve into the duct */
  engineBleed: 0,
  /** what the aircraft takes from the duct: 0 nothing, 1 the air-conditioning packs, 2 packs and wing anti-icing */
  bleedDemand: 0,
  fuelPumps: 0,
  /** start switch: 0 OFF, 1 GRD (start valve open, igniters with fuel), 2 CONT (igniters only) */
  startSwitch: 0,
  /** start lever: 0 CUTOFF, 1 IDLE (fuel on, and the igniters if the start switch calls for them) */
  startLever: 0,
  /** forward thrust lever: 0 idle .. 1 take-off */
  throttle: 0,
  /** reverse thrust lever: 0 stowed; lifting it deploys the reverser, then 0.15 .. 1 is reverse idle to maximum reverse */
  reverse: 0,
  airspeed: 0,
  altitude: 0,
  oat: 15,
  warmup: 5,
};
