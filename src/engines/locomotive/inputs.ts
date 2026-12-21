/** Initial positions of every control of the locomotive diesel: a cold, shut-down engine on its test bed. */
export const INPUT_DEFAULTS: Record<string, number> = {
  battery: 0, // battery knife switch
  fuelPump: 0, // control circuits and the electric fuel pump
  engineRun: 0, // lets the throttle raise the engine speed above idle
  genField: 0, // excitation of the traction alternator: without it there is no load
  start: 0, // 0 OFF, 1 PRIME (pre-lubrication and fuel priming), 2 START
  throttle: 0, // notch, 0 (idle) to 8
  limiter: 1, // the governor's fuel limiter, which holds the rack back until the boost has built up
  timing: 0, // injection timing trim, degrees of crank (positive = earlier)
  altitude: 0,
  oat: 15,
  warmup: 5,
};
