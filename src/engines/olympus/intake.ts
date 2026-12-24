import { clamp, clamp01, smoothstep } from '../../core/mathx';
import { R_GAS } from '../shared/gasTurbine';

/**
 * The supersonic intake.
 *
 * No compressor can swallow air that arrives faster than sound. The intake has
 * to slow it to half the speed of sound before it reaches the engine, and to
 * turn the lost speed into pressure on the way. It does this with shock waves.
 * A single one standing square across the mouth would do it at Mach 2, but
 * would waste more than a quarter of the pressure as heat. So the roof of the
 * intake slopes down in a fixed wedge followed by a movable ramp: the wedge
 * sets off a slanting shock, the curved ramp a fan of weak ones, and the last,
 * square shock is left with air at only Mach 1.4, where it costs next to
 * nothing. At Mach 2 the intake delivers over seven times the pressure of the
 * air outside with no moving part but the ramps.
 *
 * The flow must also match. The mouth catches a fixed tube of air; the engine
 * takes what its speed asks for. What is left over must go out through the
 * spill door in the floor. If it cannot, the shocks are pushed out of the
 * mouth and the intake surges ("buzz"), and the engine usually surges with it.
 *
 * All the shock relations are the exact ones for air; the losses in the duct
 * behind them are estimates.
 */

/** angle of the fixed wedge at the front of the roof, degrees */
export const WEDGE = 7;
/** how far the movable ramp turns the air beyond the wedge when fully down, degrees */
export const RAMP_TRAVEL = 12.5;
/** Mach number the ramps leave for the last shock */
const TERMINAL_MACH = 1.4;
/** area of the tube of air the mouth catches at the design Mach number, m2 */
export const CAPTURE_AREA = 1.19;
/** throat area with the ramps up and with them fully down, m2 */
const THROAT_UP = 1.06;
const THROAT_DOWN = 0.79;
/** share of the captured air that goes round the engine, to cool it and its bay, and out through the secondary nozzle */
export const SECONDARY_SHARE = 0.05;
/** share of the captured air the intake can push aside round its lip before the shocks become unstable, at Mach 2 */
const LIP_SPILL = 0.09;
/** The same at any Mach number: the slower the stream, the more of it the shocks ahead of the lip can lead past. */
const lipSpill = (M: number): number => LIP_SPILL + 0.45 * (1 - smoothstep(1.2, 1.75, M));
/** most the spill door can pass, as a share of what the mouth catches */
const DOOR_SHARE = 0.62;

const RAD = Math.PI / 180;
const G = 1.4;

/** Prandtl-Meyer angle in degrees: how far a supersonic stream has been turned in expanding from Mach 1. */
export function prandtlMeyer(M: number): number {
  if (M <= 1) return 0;
  const k = Math.sqrt((G + 1) / (G - 1));
  const b = Math.sqrt(M * M - 1);
  return (k * Math.atan(b / k) - Math.atan(b)) / RAD;
}

/** Mach number at a Prandtl-Meyer angle in degrees. */
export function machAt(nu: number): number {
  if (nu <= 0) return 1;
  let lo = 1;
  let hi = 5;
  for (let k = 0; k < 40; k++) {
    const mid = 0.5 * (lo + hi);
    if (prandtlMeyer(mid) < nu) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Share of the total pressure that survives a shock wave whose square-on Mach number is Mn. */
export function shockRecovery(Mn: number): number {
  if (Mn <= 1) return 1;
  const m2 = Mn * Mn;
  const a = Math.pow(((G + 1) * m2) / ((G - 1) * m2 + 2), G / (G - 1));
  return a * Math.pow((G + 1) / (2 * G * m2 - (G - 1)), 1 / (G - 1));
}

/** Angle in degrees of the weak shock from a wedge of `delta` degrees at Mach M, or null if it stands off the wedge. */
export function shockAngle(M: number, delta: number): number | null {
  if (M <= 1) return null;
  const mu = Math.asin(1 / M);
  const turn = (b: number) => Math.atan((2 / Math.tan(b)) * ((M * M * Math.sin(b) ** 2 - 1) / (M * M * (G + Math.cos(2 * b)) + 2)));
  // the turning angle rises from nothing at the Mach angle to a greatest value: look for that first
  let top = mu;
  let best = 0;
  for (let k = 1; k <= 60; k++) {
    const b = mu + ((Math.PI / 2 - mu) * k) / 60;
    const t = turn(b);
    if (t > best) {
      best = t;
      top = b;
    }
  }
  const want = delta * RAD;
  if (want >= best) return null;
  let lo = mu;
  let hi = top;
  for (let k = 0; k < 40; k++) {
    const mid = 0.5 * (lo + hi);
    if (turn(mid) < want) lo = mid;
    else hi = mid;
  }
  return (0.5 * (lo + hi)) / RAD;
}

/** Mach number behind an oblique shock at `beta` degrees that turns the stream by `delta` degrees. */
export function machBehind(M: number, beta: number, delta: number): number {
  const mn = M * Math.sin(beta * RAD);
  const m2 = Math.sqrt((1 + 0.2 * mn * mn) / (G * mn * mn - 0.2));
  return m2 / Math.sin((beta - delta) * RAD);
}

export interface ShockSystem {
  /** angle of the shock from the wedge, degrees to the stream; 0 when there is none or it stands off */
  beta: number;
  /** Mach numbers behind the wedge, and in front of the last shock */
  M1: number;
  M2: number;
  /** total pressure left after all of them, as a share of the free stream's */
  recovery: number;
}

/** The shocks in the mouth of the intake at Mach M with the ramp turned down by `ramp` degrees. */
export function shocks(M: number, ramp: number): ShockSystem {
  if (M <= 1) return { beta: 0, M1: M, M2: M, recovery: 1 };
  const beta = shockAngle(M, WEDGE);
  // too slow for the wedge: one shock stands in front of the whole mouth
  if (beta === null) return { beta: 0, M1: M, M2: M, recovery: shockRecovery(M) };
  const M1 = machBehind(M, beta, WEDGE);
  // the ramp is curved, so its compression costs almost nothing
  const nu = prandtlMeyer(M1) - Math.max(0, ramp);
  const M2 = nu > 0.05 ? machAt(nu) : 1.02;
  return { beta, M1, M2, recovery: shockRecovery(M * Math.sin(beta * RAD)) * shockRecovery(M2) * (1 - 0.0008 * Math.max(0, ramp)) };
}

/** Ramp angle the intake computer asks for at Mach M: as much compression as leaves the last shock at Mach 1.4. Nothing below about Mach 1.6. */
export function rampSchedule(M: number): number {
  if (M <= 1.3) return 0;
  const s = shocks(M, 0);
  if (s.beta === 0) return 0;
  return clamp(prandtlMeyer(s.M1) - prandtlMeyer(TERMINAL_MACH), 0, RAMP_TRAVEL);
}

export interface IntakeInput {
  mach: number;
  /** ambient static pressure and temperature */
  p: number;
  T: number;
  /** ramp angle, degrees, and spill door, 0 shut .. 1 open */
  ramp: number;
  door: number;
  /** air the engine is taking, kg/s, and the total pressure at its face for which that is so */
  W2: number;
  P2: number;
}

export interface IntakeState extends ShockSystem {
  /** pressure at the engine face as a share of the free stream's total */
  total: number;
  /** air the mouth catches, what goes out of the spill door, what is pushed aside round the lip, kg/s */
  caught: number;
  spilled: number;
  /** air left over that neither the door nor the lip can take, as a share of what is caught: the intake surges on it */
  excess: number;
  /** what is left over before anything is spilled: the door is opened by this much */
  surplus: number;
  /** small inward-opening vane in the floor that lets in extra air while the aircraft is slow, 0 .. 1 */
  vane: number;
  /** drag of the air taken in and thrown out again, N */
  spillDrag: number;
}

export function solveIntake(i: IntakeInput): IntakeState {
  const M = Math.max(0, i.mach);
  const s = shocks(M, i.ramp);
  const x = clamp01(i.ramp / RAMP_TRAVEL);
  const ratio = Math.pow(1 + 0.2 * M * M, 3.5);
  const T2 = i.T * (1 + 0.2 * M * M);
  const free = i.p * ratio;
  const v0 = M * Math.sqrt(G * R_GAS * i.T);

  // the vane is sucked open while the engine wants more than the slow stream brings, and blown shut as it speeds up
  const vane = 1 - smoothstep(0.55, 0.93, M);
  // the duct: losses grow with the square of the flow, and steeply as the throat nears the speed of sound
  const area = THROAT_UP + (THROAT_DOWN - THROAT_UP) * x + 0.12 * vane;
  const flowShare = i.P2 > 100 ? ((i.W2 * (1 + SECONDARY_SHARE) * Math.sqrt(T2)) / i.P2 / 0.0404) / area : 0;
  let total = s.recovery * (1 - 0.015 * flowShare * flowShare - 0.04 * Math.pow(Math.min(1.2, flowShare), 8));
  // standing still, the air has to be drawn round the sharp lip from all sides
  total *= 1 - 0.018 * vane * flowShare * flowShare;

  let caught = 0;
  let spilled = 0;
  let surplus = 0;
  let excess = 0;
  let spillDrag = 0;
  if (M > 1) {
    // below the design speed the shocks stand ahead of the lip and lead some of the air past it
    const onLip = 1 - 0.3 * clamp01((2.02 - M) / 0.85);
    caught = (i.p / (R_GAS * i.T)) * v0 * CAPTURE_AREA * onLip;
    // the demand goes with the pressure: ask what the engine would take at the pressure the intake can give
    const demand = i.P2 > 100 ? i.W2 * (1 + SECONDARY_SHARE) * ((total * free) / i.P2) : 0;
    surplus = (caught - demand) / Math.max(1e-6, caught);
    if (surplus < 0) {
      // the engine draws more than the mouth catches: the last shock is sucked down the duct and grows stronger
      total *= Math.max(0.3, 1 / (1 - surplus));
    } else {
      const lip = lipSpill(M);
      const out = Math.min(i.door * DOOR_SHARE, surplus);
      spilled = out * caught;
      excess = Math.max(0, surplus - out - lip);
      // air sent out of the door leaves downward, having lost most of its forward speed; what goes round the lip loses less
      spillDrag = v0 * (0.5 * spilled + 0.25 * Math.max(0, surplus - out) * caught);
    }
  } else {
    // slower than sound the surplus simply flows round the outside
    caught = i.W2 * (1 + SECONDARY_SHARE);
    spilled = 0;
    // an open door leaks pressure out of the duct
    total *= 1 - 0.05 * i.door * smoothstep(0.2, 0.8, M);
  }
  return { ...s, total, caught, spilled, excess, surplus: Math.max(0, surplus), vane, spillDrag };
}

/** Spill door opening the intake computer asks for: what is left over, less what the lip can take with something in hand. */
export function doorSchedule(M: number, surplus: number): number {
  if (M < 1.3) return 0;
  return clamp01((surplus - 0.55 * lipSpill(M)) / DOOR_SHARE);
}
