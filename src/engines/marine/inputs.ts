/** Initial positions of every control of the marine diesel: a cold engine in port, turning gear in, everything shut. */
export const INPUT_DEFAULTS: Record<string, number> = {
  oilPump: 0, // main lubricating oil pump (bearings, crossheads, piston cooling)
  waterPump: 0, // jacket cooling water pump
  preheat: 0, // jacket water preheater
  fuelPump: 0, // fuel supply and circulating pumps
  blowers: 0, // auxiliary blowers: 0 OFF, 1 AUTO, 2 ON
  turningGear: 1, // 1 = engaged: the engine cannot be started
  airValve: 0, // main starting air valve
  direction: 0, // 0 AHEAD, 1 ASTERN
  start: 0, // 0 released, 1 START held
  lever: 0, // speed setting, rpm; below 15 is STOP
  limiters: 1, // the governor's torque and scavenge-air limiters
  timing: 0, // injection timing trim, degrees of crank (positive = earlier)
  oat: 25, // engine room air
  sea: 18, // sea water
  hull: 1, // resistance of the hull against the clean, loaded ship in calm water
  seaState: 0, // 0 calm .. 1 the propeller comes half out of the water on every wave
  moored: 0, // tied to the quay: the ship cannot move
  shipRate: 10, // the ship answers this many times faster than a real one
  warmup: 10, // heating and cooling, likewise
};
