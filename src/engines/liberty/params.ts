import { STROKE, type Admission } from './linkgear';

/**
 * Main figures of the Liberty ship's engine, from the instruction manual of
 * 1942 as quoted since, in SI units. Where no source gives a figure (what
 * leaks, how fast the iron warms) the value is one that makes the engine do
 * what is recorded of it.
 */

export const PSI = 6894.76;
const INCH = 0.0254;

export const N_CYL = 3;
/** high, medium and low pressure cylinder, from forward to aft */
export const CYL_NAMES = ['High pressure', 'Medium pressure', 'Low pressure'];
export const CYL_SHORT = ['HP', 'MP', 'LP'];
/** the cranks pass the top in the order HP, LP, MP: how far each stands ahead of the HP crank, rad */
export const PHASE = [0, (2 * Math.PI) / 3, (-2 * Math.PI) / 3];

export const BORE = [24.5 * INCH, 37 * INCH, 70 * INCH];
/** one size of piston rod for all three: the pieces are interchangeable */
export const PISTON_ROD = 0.172;
export const AREA_TOP = BORE.map((d) => (Math.PI / 4) * d * d);
export const AREA_BOTTOM = AREA_TOP.map((a) => a - (Math.PI / 4) * PISTON_ROD * PISTON_ROD);
/** room left at the end of the stroke, with the port, as a share of the stroke */
export const CLEARANCE = [0.15, 0.12, 0.09];
export const SWEPT = AREA_TOP.map((a) => a * STROKE);

export interface ValveSpec {
  /** a piston valve that lets the steam in at its middle, or a box slide valve that lets it in at its ends */
  type: Admission;
  /** how far the valve overlaps the port in its middle position: on the steam side, and on the exhaust side (negative: already open) */
  lap: number;
  exhaustLap: number;
  /** height of the port, and its width with what the steam loses in the passage, m */
  port: number;
  width: number;
}
export const VALVES: ValveSpec[] = [
  { type: 'in', lap: 0.0381, exhaustLap: 0.002, port: 0.045, width: 0.52 },
  { type: 'out', lap: 0.036, exhaustLap: 0.0, port: 0.05, width: 0.82 },
  // the thinnest steam needs the widest way
  { type: 'out', lap: 0.034, exhaustLap: -0.003, port: 0.05, width: 2.5 },
];

/** room in the HP chest with the pipe behind the throttle, in the receiver before each of the other two, and in the condenser, m3 */
export const V_CHEST = [0.42, 0.85, 2.1];
export const V_CONDENSER = 7.5;

/** rated at the pistons: 2,500 horsepower at 76 turns a minute */
export const RATED_RPM = 76;
export const RATED_POWER = 2500 * 745.7;
/** working pressure of the boilers, gauge, and the hottest steam they are allowed to send */
export const BOILER_P = 220 * PSI;
export const STEAM_T = 232;
/** 26 inches of mercury below the air outside */
export const VACUUM = 26 * 3386.39;

export const BURNERS = 8;
/** oil that one burner burns, kg/s */
export const BURNER_OIL = 0.046;
export const OIL_HEAT = 42.5e6;

// ── propeller and ship ──
/** 18 ft 6 in across, 16 ft of pitch */
export const PROP_D = 5.64;
export const PROP_PITCH_M = 4.877;
export const PROP_BLADES = 4;
/** share of the ship's speed lost in the wake of the hull, and of the thrust because the screw sucks at the stern */
export const WAKE = 0.32;
export const THRUST_DEDUCTION = 0.21;
export const KNOT = 0.514444;
export const SERVICE_SPEED = 11 * KNOT;
/** 14,245 long tons, and the water that moves with the hull */
export const SHIP_MASS = 14245 * 1016.05 * 1.07;

/** What the bridge can ask for, from full astern to sea speed. */
export const TELEGRAPH = [
  { label: 'Full', rpm: -60 },
  { label: 'Half', rpm: -45 },
  { label: 'Slow', rpm: -30 },
  { label: 'Stop', rpm: 0 },
  { label: 'Slow', rpm: 30 },
  { label: 'Half', rpm: 45 },
  { label: 'Full', rpm: 62 },
  { label: 'Sea speed', rpm: 74 },
];
/** the middle of it */
export const TELEGRAPH_STOP = 3;

/** cylinder volume above and below the piston at a share of the stroke from the top, m3 */
export const volTop = (k: number, t: number): number => AREA_TOP[k] * STROKE * (CLEARANCE[k] + t);
export const volBottom = (k: number, t: number): number => AREA_BOTTOM[k] * STROKE * (CLEARANCE[k] + 1 - t);
