/** Initial positions of every control of the Napier Deltic: a cold, shut-down engine with its generator on the load bank. */
export const INPUT_DEFAULTS: Record<string, number> = {
  battery: 0, // battery switch
  fuelPump: 0, // control circuits and the electric fuel pump
  genField: 0, // excitation of the main generator: without it there is no load
  start: 0, // 0 OFF, 1 PRIME (oil and fuel priming pumps), 2 START
  handle: 0, // power handle, 0 (idle) to 100
  load: 0, // where the current goes: 0 the load bank, 1 the motors of a train
  brake: 0, // train brake, 0 to 1
  coaches: 11,
  gradient: 0, // per mille, positive uphill
  haste: 5, // how much faster than the engine the train lives
  altitude: 0,
  oat: 15,
  warmup: 5,
};
