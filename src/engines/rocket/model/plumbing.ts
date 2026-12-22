import * as THREE from 'three';
import { v3 } from '../../../core/geom';
import { INLET_RING, OUTLET_RING } from './chamber';
import { CHILL, DOWNCOMER_ANGLE, FUEL_INLET_Y, GG, MFV, MOV, STAND, TP, Y, around } from './layout';

/**
 * The lines that carry the propellants, the helium and the nitrogen, as
 * centre lines. The pipes are swept along them and the flow particles follow
 * them, so the two always agree.
 */

export const GG_CONTROL = v3(1.14, -0.1, 0.03);
export const GG_LOX_VALVE = v3(1.37, -0.2, 0.08);
export const GG_FUEL_VALVE = v3(1.39, -0.41, -0.08);
export const SPIN_VALVE = v3(1.36, 0.36, 0.36);
/** where the chill-down bleed lets the oxygen go, pointing down */
export const CHILL_OUT = v3(0.42, -0.16, 0.7);
/** igniter cartridges: the base of each can, on its fuel line */
export const CARTRIDGE_MAIN = v3(0.47, -0.135, -0.272);
export const CARTRIDGE_GG = v3(1.3, -0.27, -0.115);

const deckTop = Y.deck + STAND.deckThickness;
/** the run tanks stand on legs, their bottoms this high */
export const TANK_BOTTOM = deckTop + 0.45;
const T = STAND.loxTank;
const F = STAND.fuelTank;

export const PATHS = {
  /** liquid oxygen from the run tank, across the deck and down into the pump's inlet */
  loxFeed: [v3(T.x, TANK_BOTTOM + 0.02, T.z), v3(T.x, deckTop + 0.17, T.z), v3(-0.55, deckTop + 0.17, -0.55), v3(0.1, deckTop + 0.17, -0.28), v3(0.6, deckTop + 0.15, -0.1), v3(TP.x, Y.deck - 0.08, 0), v3(TP.x, TP.inletTop + 0.06, 0), v3(TP.x, TP.inletTop + 0.0005, 0)],
  /** from the oxygen pump through the main oxygen valve into the dome */
  loxMain: [v3(0.53, TP.loxImpeller, 0.09), v3(0.44, TP.loxImpeller - 0.002, 0.06), MOV.clone(), v3(0.26, 0.12, 0), v3(0.21, 0.04, 0), v3(0.18, -0.03, 0)],
  /** kerosene from the run tank to the side of the fuel pump */
  fuelFeed: [v3(F.x, TANK_BOTTOM + 0.02, F.z), v3(F.x, deckTop + 0.15, F.z), v3(1.22, deckTop + 0.15, -0.5), v3(1.12, deckTop - 0.02, -0.1), v3(1.07, 0.4, 0.02), v3(1.04, 0.16, 0.02), v3(0.98, 0.0, 0), v3(TP.x + 0.12, 0.0, 0)],
  /** from the fuel pump through the main fuel valve, down the back of the bell to the inlet manifold */
  fuelMain: [
    v3(TP.x + 0.03, TP.fuelImpeller, -0.17),
    v3(0.58, TP.fuelImpeller - 0.04, -0.25),
    MFV.clone(),
    around(0.4, DOWNCOMER_ANGLE, -0.45),
    around(0.36, DOWNCOMER_ANGLE, -0.75),
    around(0.42, DOWNCOMER_ANGLE, -1.1),
    around(0.53, DOWNCOMER_ANGLE, -1.45),
    around(INLET_RING(), DOWNCOMER_ANGLE, FUEL_INLET_Y + 0.12),
    around(INLET_RING(), DOWNCOMER_ANGLE, FUEL_INLET_Y + 0.03),
  ],
  /** oxygen for the gas generator, teed off the main line, through the control valve and the gas generator's own valve */
  ggLox: [v3(0.47, TP.loxImpeller - 0.004, 0.075), v3(0.62, 0.1, 0.24), v3(0.92, 0.02, 0.2), v3(1.08, -0.06, 0.1), GG_CONTROL.clone(), v3(1.27, -0.15, 0.1), GG_LOX_VALVE.clone(), v3(1.34, -0.26, 0.04), v3(GG.x1 + 0.005, GG.y, 0.02)],
  /** kerosene for the gas generator, teed off the main fuel line */
  ggFuel: [v3(0.6, TP.fuelImpeller - 0.035, -0.255), v3(0.9, -0.18, -0.26), v3(1.07, -0.15, -0.08), GG_CONTROL.clone(), v3(1.28, -0.3, -0.12), GG_FUEL_VALVE.clone(), v3(1.34, -0.33, -0.03), v3(GG.x1 + 0.005, GG.y - 0.005, -0.02)],
  /** helium from the stand to the turbine manifold, for the spin start */
  spin: [v3(1.48, Y.deck - 0.002, 0.42), SPIN_VALVE.clone(), v3(1.2, 0.05, 0.34), v3(0.98, -0.2, 0.24), v3(TP.x + 0.15, TP.nozzles, 0.15)],
  /** the chill-down bleed: from the oxygen volute, through its valve, overboard */
  chill: [v3(TP.x - 0.06, TP.loxImpeller, 0.19), CHILL.clone(), v3(0.45, 0.16, 0.42), v3(0.42, 0.03, 0.63), CHILL_OUT.clone()],
  /** nitrogen from the stand into the oxygen dome */
  purge: [v3(-0.46, Y.deck - 0.002, 0.3), v3(-0.3, 0.3, 0.26), v3(-0.19, 0.06, 0.13), v3(-0.13, -0.012, 0.08)],
  /** helium from the bottle rack up the stand to the tops of the run tanks */
  press: [
    v3(-2.82, Y.floor + 1.86, 0.6),
    v3(-2.3, Y.floor + 1.86, 1.42),
    v3(-2.07, Y.floor + 2.2, 1.42),
    v3(-2.07, deckTop + 0.3, 1.42),
    v3(-1.7, deckTop + 0.3, 1.1),
    v3(T.x + 0.2, deckTop + 0.3, T.z + T.r + 0.1),
    v3(T.x + 0.2, TANK_BOTTOM + T.h - 0.4, T.z + T.r + 0.1),
    v3(T.x + 0.1, TANK_BOTTOM + T.h - 0.09, T.z + 0.4),
  ],
  pressFuel: [v3(-1.7, deckTop + 0.3, 1.1), v3(0.2, deckTop + 0.3, 0.9), v3(F.x - 0.2, deckTop + 0.3, F.z + F.r + 0.1), v3(F.x - 0.2, TANK_BOTTOM + F.h - 0.35, F.z + F.r + 0.1), v3(F.x - 0.1, TANK_BOTTOM + F.h - 0.08, F.z + 0.35)],
  /** the kerosene coming out of the cooling channels at the top, into the injector */
  jacketOut: OUTLET_RING,
};

/** The pipes' outside radii. */
export const PIPE_R = { loxFeed: 0.075, loxMain: 0.05, fuelFeed: 0.06, fuelMain: 0.042, gg: 0.016, spin: 0.014, chill: 0.022, purge: 0.01, press: 0.018 };

/** Struts that tie the turbopump to the chamber. */
export const STRUTS: [THREE.Vector3, THREE.Vector3][] = [
  [v3(0.55, 0.1, 0.075), v3(0.19, -0.04, 0.07)],
  [v3(0.55, 0.1, -0.075), v3(0.19, -0.04, -0.07)],
  [v3(0.5, -0.33, 0.1), v3(0.23, -0.38, 0.08)],
  [v3(0.5, -0.33, -0.1), v3(0.23, -0.38, -0.08)],
];
