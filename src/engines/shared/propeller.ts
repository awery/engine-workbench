import { DEG, clamp, smoothstep } from '../../core/mathx';

/**
 * Blade-element model of a variable-pitch propeller, sized by the engine that
 * carries it.
 *
 * The blade is cut into radial stations. At each station the local airflow is
 * the vector sum of the rotation speed and the axial inflow (flight speed plus
 * the air the propeller itself pulls in). The angle between the blade chord and
 * that flow is the angle of attack, which gives lift and drag from an aerofoil
 * polar including stall. Summing the components gives thrust and shaft torque.
 * The induced inflow comes from momentum theory and is carried as a state with
 * a short lag, which is cheap and keeps the solution stable.
 */

const N_STATIONS = 12;
const R_ROOT = 0.2;
const R_TIP = 0.985;

/** Reference pitch at 75 % radius for which the twist distribution gives uniform geometric pitch. */
const TWIST_REF = 20 * DEG;

interface Station {
  /** radius, m */
  r: number;
  /** width of the annulus, m */
  dr: number;
  /** chord, m */
  chord: number;
  /** blade angle relative to the 75 % station, rad */
  twist: number;
}

/** Chord as a fraction of the radius, at a radial fraction x. A typical metal blade planform. */
export function chordFraction(x: number): number {
  const body = 0.068 + 0.085 * Math.sin(Math.PI * clamp((x - 0.12) / 0.95, 0, 1)) ** 1.15;
  const tip = Math.sqrt(clamp((1.005 - x) / 0.14, 0, 1));
  const root = 0.75 + 0.25 * smoothstep(0.15, 0.3, x);
  return body * Math.min(1, tip) * root * 1.12;
}

/** Twist relative to the 75 % station, rad, at radial fraction x. */
export function bladeTwist(x: number): number {
  const pitchOverR = Math.tan(TWIST_REF) * 0.75;
  return Math.atan(pitchOverR / Math.max(0.12, x)) - TWIST_REF;
}

/** Lift and drag coefficients of the blade section, including stall on both sides. */
export function sectionPolar(alpha: number, out: { cl: number; cd: number }): void {
  // cambered section: zero-lift angle about -3 deg
  const a0 = -3 * DEG;
  const stallPos = 13 * DEG;
  const stallNeg = -10 * DEG;
  const clLin = 5.9 * (alpha - a0);
  const cdLin = 0.0095 + 0.0105 * (clLin - 0.35) * (clLin - 0.35);
  // fully separated flow behaves like a flat plate
  const s = Math.sin(alpha);
  const c = Math.cos(alpha);
  const clSep = 1.05 * 2 * s * c;
  const cdSep = 0.03 + 1.85 * s * s;
  let sep: number;
  if (alpha >= 0) sep = smoothstep(stallPos - 2.5 * DEG, stallPos + 5 * DEG, alpha);
  else sep = smoothstep(stallNeg + 2.5 * DEG, stallNeg - 5 * DEG, alpha);
  out.cl = clLin * (1 - sep) + clSep * sep;
  out.cd = cdLin * (1 - sep) + cdSep * sep;
}

export interface PropResult {
  /** thrust along the shaft, N (negative when the airflow drives the propeller) */
  thrust: number;
  /** torque the propeller asks of the shaft, N m (negative when windmilling) */
  torque: number;
  /** induced axial velocity at the disc, m/s */
  induced: number;
  /** average angle of attack over the outer half of the blade, deg */
  alpha: number;
  /** fraction of the blade that is stalled, 0..1 */
  stalled: number;
}

export interface PropellerSize {
  /** tip radius, m */
  radius: number;
  blades: number;
  /** blade chord relative to the standard planform (wide paddle blades are above 1) */
  chordScale?: number;
}

const polar = { cl: 0, cd: 0 };

export class BladeElementPropeller {
  readonly radius: number;
  readonly blades: number;
  private readonly stations: Station[];
  private readonly discArea: number;

  constructor(size: PropellerSize) {
    this.radius = size.radius;
    this.blades = size.blades;
    const scale = size.chordScale ?? 1;
    this.stations = [];
    const dx = (R_TIP - R_ROOT) / N_STATIONS;
    for (let i = 0; i < N_STATIONS; i++) {
      const x = R_ROOT + (i + 0.5) * dx;
      this.stations.push({ r: x * size.radius, dr: dx * size.radius, chord: chordFraction(x) * size.radius * scale, twist: bladeTwist(x) });
    }
    this.discArea = Math.PI * size.radius * size.radius;
  }

  /**
   * @param omega shaft speed, rad/s
   * @param V axial flight speed, m/s
   * @param beta75 blade angle at 75 % radius, rad
   * @param rho air density
   * @param induced induced velocity from the previous call (state)
   * @param dt time since the previous call, for the inflow lag
   */
  aero(omega: number, V: number, beta75: number, rho: number, induced: number, dt: number, out: PropResult): PropResult {
    const R = this.radius;
    const B = this.blades;
    let thrust = 0;
    let torque = 0;
    let alphaSum = 0;
    let alphaW = 0;
    let stalled = 0;
    const va = V + induced;
    for (let i = 0; i < N_STATIONS; i++) {
      const st = this.stations[i];
      const ut = omega * st.r;
      const w2 = ut * ut + va * va;
      if (w2 < 1e-6) continue;
      const phi = Math.atan2(va, ut);
      const alpha = beta75 + st.twist - phi;
      sectionPolar(alpha, polar);
      // compressibility: drag rises sharply as the section approaches Mach 0.85
      const mach = Math.sqrt(w2) / 340;
      const cd = polar.cd * (1 + 6 * smoothstep(0.8, 1.0, mach));
      const q = 0.5 * rho * w2 * st.chord * st.dr * B;
      const sp = Math.sin(phi);
      const cp = Math.cos(phi);
      // Prandtl tip loss
      let F = 1;
      const sAbs = Math.abs(sp);
      if (sAbs > 1e-3) {
        const f = (B / 2) * ((R - st.r) / (st.r * sAbs));
        F = (2 / Math.PI) * Math.acos(Math.min(1, Math.exp(-f)));
      }
      thrust += q * (polar.cl * cp - cd * sp) * F;
      torque += q * (polar.cl * sp + cd * cp) * st.r * (0.5 + 0.5 * F);
      if (st.r > 0.5 * R) {
        alphaSum += alpha * st.dr;
        alphaW += st.dr;
      }
      if (alpha > 13 * DEG || alpha < -10 * DEG) stalled += 1 / N_STATIONS;
    }

    // momentum theory: T = 2 rho A (V + vi) vi
    const k = Math.abs(thrust) / (2 * rho * this.discArea);
    let target = 0.5 * (-Math.abs(V) + Math.sqrt(V * V + 4 * k));
    if (thrust < 0) target = -Math.min(target, 0.45 * Math.abs(V));
    const tau = 0.06;
    const a = dt > 0 ? 1 - Math.exp(-dt / tau) : 1;
    out.induced = induced + (target - induced) * a;
    out.thrust = thrust;
    out.torque = torque;
    out.alpha = alphaW > 0 ? alphaSum / alphaW / DEG : 0;
    out.stalled = stalled;
    return out;
  }

  /** Steady solution, iterating the inflow to convergence. Used for curves and tests. */
  steady(omega: number, V: number, beta75: number, rho: number): PropResult {
    const out: PropResult = { thrust: 0, torque: 0, induced: 0, alpha: 0, stalled: 0 };
    let vi = 0;
    for (let i = 0; i < 200; i++) {
      this.aero(omega, V, beta75, rho, vi, 0.01, out);
      vi = out.induced;
    }
    return out;
  }
}
