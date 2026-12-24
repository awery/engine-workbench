/** Initial positions of every control of the Liberty ship's engine: alongside, steam in the boilers, the engine cold and shut. */
export const INPUT_DEFAULTS: Record<string, number> = {
  /** the bridge's order, a place in the TELEGRAPH list */
  telegraph: 3,
  /** main stop valve, between the boilers and the throttle */
  stopValve: 0,
  /** throttle, 0 shut .. 1 wide open */
  throttle: 0,
  /** the reversing gear, 1 full ahead .. -1 full astern */
  gear: 0,
  /** live steam straight into the MP and LP chests, for warming and starting */
  bypass: 0,
  /** drains of the cylinders and chests */
  drains: 1,
  /** the turning engine and its worm: 1 in gear and turning */
  turning: 0,
  /** pump that sends the sea through the condenser */
  circ: 0,
  /** sea water to the guides and bearings */
  service: 0,
  /** 1: the oilers make their rounds by themselves */
  oilers: 1,
  /** 1: the fireman looks after the burners and the feed water by himself */
  fireman: 1,
  /** burners lit, with the fireman in MANUAL */
  burners: 1,
  /** linking-up screws of the three cylinders: 0 the whole reach of the gear, 1 pulled in as far as they go */
  linkHP: 0.45,
  linkMP: 0.25,
  linkLP: 0.1,
  oat: 32, // engine room
  sea: 18,
  hull: 1,
  seaState: 0,
  moored: 0,
  /** the ship answers this many times faster than a real one */
  shipRate: 8,
  /** so do heat and pressure */
  warmup: 12,
};
