import { R_AIR } from '../../core/atmosphere';
import { gammaOf, orifice } from './gasdyn';

/**
 * One cylinder of a diesel engine, four-stroke or two-stroke: the gas in it,
 * what flows in and out through whatever openings the engine gives it, and
 * fuel that ignites by the heat of compression alone.
 *
 * The cylinder knows nothing about valves, ports or crank angles. Each step
 * the engine hands it the new volume and the openings as they stand (an area
 * and what is on the other side), and reads back how much went where.
 *
 * Combustion follows the fuel through three stages. Injected fuel first
 * waits: the ignition delay, which is short in hot dense air and long in a
 * cold engine turning slowly. What has gathered by then burns almost at once
 * (the premixed burn, and the knock of a cold diesel); the rest burns as fast
 * as it can find air (the mixing-controlled burn). Fuel that has found none by
 * the time the exhaust opens leaves as smoke.
 */

/** Lower heating value of diesel fuel, J/kg. */
export const LHV_DIESEL = 42.7e6;
/** Air needed to burn one kilogram of it. */
export const AF_ST = 14.5;

const CP_AIR = 1005;
const CP_EXHAUST = 1100;

export interface DieselTune {
  /** the premixed burn: gone to 1/e in this crank angle (rad), or in this time (s), whichever is sooner */
  premixAngle: number;
  premixTime: number;
  /** the mixing-controlled burn, likewise */
  diffusionAngle: number;
  diffusionTime: number;
  /** share of the fuel injected during the delay that goes off at once on ignition */
  premixShare: number;
  /** multiplier on the ignition delay: above 1 for fuel that is slow to light */
  delayK: number;
  /** multiplier on the heat lost to the walls */
  heatK: number;
  /** how the cylinder is cleared while fresh air comes in: 1 = old and new gas mix completely, higher = the new pushes the old out ahead of it */
  scavExp: number;
  /** share of the heat of the burned fuel that is released */
  eta: number;
}

/** What the engine gives the cylinder for one step, and what it gets back. */
export class CylinderStep {
  // ── in ──
  /** length of the step, s */
  h = 0;
  /** crank angle turned in it, rad, always positive */
  dAngle = 0;
  /** volume at the end of the step, m3 */
  Vnew = 0;
  /** the air side: effective area, and the pressure, temperature and burned share of what stands outside */
  aIn = 0;
  pIn = 101325;
  TIn = 288;
  xIn = 0;
  /** the exhaust side, likewise */
  aEx = 0;
  pEx = 101325;
  TEx = 288;
  xEx = 1;
  /** compressed air let in to turn the engine (starting air) */
  aAir = 0;
  pAir = 101325;
  TAir = 288;
  /** leakage past the rings */
  aLeak = 0;
  pLeak = 101325;
  TLeak = 288;
  /** wall temperature (K), wall area (m2) and the gas-velocity term of the heat transfer */
  Tw = 288;
  wallArea = 0;
  speedTerm = 1;

  // ── out ──
  /** work done by the gas on the piston, J */
  W = 0;
  /** mass that came in from the air side, kg; negative when the cylinder blew back into it */
  mIn = 0;
  /** burned gas carried back into the air side, kg */
  mInBurned = 0;
  /** mass that left to the exhaust side, kg; negative when the exhaust ran back in */
  mEx = 0;
  /** of that, burned gas */
  mExBurned = 0;
  /** temperature of what left, K */
  TExOut = 288;
  /** starting air admitted, kg */
  mAirIn = 0;
  /** heat given to the walls, J */
  qWall = 0;
  /** fuel burned, kg */
  burned = 0;
  /** fuel that went off together when the charge ignited in this step, kg (0 otherwise) */
  premixNow = 0;
}

export class DieselCylinder {
  // gas
  mAir = 0;
  mBurned = 0;
  T = 288;
  p = 101325;
  V = 1;

  // fuel
  /** still to come out of the nozzle, kg, and at what rate per radian of crank */
  injLeft = 0;
  injRate = 0;
  /** injected and waiting to ignite */
  mSpray = 0;
  mPremix = 0;
  mDiff = 0;
  delayInt = 0;
  ignited = false;
  /**
   * Fuel left behind by injections that never lit, 0..1. It hangs in the
   * cylinder as vapour and makes the next charge easier to ignite, which is
   * why a cold engine fires after some turns and not at once.
   */
  wet = 0;
  /** fuel burned per radian of crank in the last step: how bright the flame is */
  heatRate = 0;

  // this cycle so far
  injected = 0;
  burnedFuel = 0;
  workAcc = 0;
  peakP = 0;
  exhH = 0;
  exhM = 0;
  qWallAcc = 0;

  // the last complete cycle
  /** fuel injected, kg */
  lastInjected = 0;
  /** share of it that left unburned although the charge had ignited: black smoke */
  lastSoot = 0;
  /** share of it that left without ever igniting: white smoke */
  lastRaw = 0;
  lastFired = false;
  /** crank angle between the start of injection and ignition, rad (0 when it never lit) */
  lastDelay = 0;
  delayAngle = 0;

  get mass(): number {
    return this.mAir + this.mBurned;
  }

  get burnedShare(): number {
    return this.mBurned / (this.mAir + this.mBurned);
  }

  /** Fill with still air: a cold, stopped engine. */
  fill(p: number, T: number, V: number): void {
    this.V = V;
    this.p = p;
    this.T = T;
    this.mAir = (p * V) / (R_AIR * T);
    this.mBurned = 0;
    this.injLeft = this.injRate = 0;
    this.mSpray = this.mPremix = this.mDiff = 0;
    this.delayInt = 0;
    this.ignited = false;
    this.wet = 0;
    this.heatRate = 0;
    this.injected = this.burnedFuel = 0;
    this.workAcc = this.peakP = 0;
    this.exhH = this.exhM = 0;
    this.qWallAcc = 0;
    this.lastInjected = this.lastSoot = this.lastRaw = 0;
    this.lastFired = false;
    this.lastDelay = this.delayAngle = 0;
  }

  /** The pump delivers: `mass` kg of fuel over `angle` rad of crank, starting now. */
  inject(mass: number, angle: number): void {
    if (mass <= 0) return;
    this.injLeft += mass;
    this.injRate = this.injLeft / Math.max(1e-3, angle);
    this.injected += mass;
    this.delayAngle = 0;
  }

  /**
   * The exhaust opens: the cycle's fuel account is closed. Whatever has not
   * burned by now goes out with the gas.
   */
  closeCycle(): void {
    const left = this.injLeft + this.mSpray + this.mPremix + this.mDiff;
    const inj = this.injected;
    this.lastInjected = inj;
    if (inj > 0) {
      this.lastFired = this.ignited && this.burnedFuel > 0.4 * inj;
      this.lastSoot = this.ignited ? left / inj : 0;
      this.lastRaw = this.ignited ? 0 : left / inj;
      this.lastDelay = this.ignited ? this.delayAngle : 0;
      if (!this.ignited) this.wet += 0.08 * (1 - this.wet);
      else this.wet *= 0.85;
    } else {
      this.lastFired = false;
      this.lastSoot = this.lastRaw = 0;
      this.lastDelay = 0;
    }
    this.injLeft = this.mSpray = this.mPremix = this.mDiff = 0;
    this.injected = this.burnedFuel = 0;
    this.delayInt = 0;
    this.ignited = false;
    this.heatRate = 0;
  }

  step(io: CylinderStep, tune: DieselTune): void {
    const h = io.h;
    const R = R_AIR;
    const Vold = this.V;
    const Vnew = io.Vnew;
    let m = this.mAir + this.mBurned;
    const xb = this.mBurned / m;
    const gam = gammaOf(this.T, xb);

    // ── the piston moves: the gas is squeezed or expands without exchanging heat ──
    const pOld = (m * R * this.T) / Vold;
    let T = Vnew === Vold ? this.T : this.T * Math.pow(Vold / Vnew, gam - 1);
    let p = (m * R * T) / Vnew;
    io.W = 0.5 * (pOld + p) * (Vnew - Vold);
    this.workAcc += io.W;
    this.V = Vnew;

    const cv = R / (gam - 1);
    const cp = cv + R;
    const mcvT = m * cv * T;
    /** energy added to the gas in this step, J */
    let dE = 0;

    // ── the air side ──
    io.mIn = io.mInBurned = 0;
    if (io.aIn > 0) {
      if (io.pIn >= p) {
        let dm = orifice(io.pIn, io.TIn, p, io.aIn) * h;
        // never more than would bring the two pressures halfway together
        const lim = (0.5 * (io.pIn - p) * Vnew) / (1.38 * R * io.TIn);
        if (dm > lim) dm = lim;
        this.mAir += dm * (1 - io.xIn);
        this.mBurned += dm * io.xIn;
        dE += dm * CP_AIR * io.TIn;
        io.mIn = dm;
      } else {
        const mNow = this.mAir + this.mBurned;
        let dm = orifice(p, T, io.pIn, io.aIn) * h;
        const lim = (0.5 * (p - io.pIn) * Vnew) / (gam * R * T);
        if (dm > lim) dm = lim;
        if (dm > 0.5 * mNow) dm = 0.5 * mNow;
        const f = dm / mNow;
        io.mInBurned = this.mBurned * f;
        this.mAir *= 1 - f;
        this.mBurned *= 1 - f;
        dE -= dm * cp * T;
        io.mIn = -dm;
      }
    }

    // ── the exhaust side ──
    io.mEx = io.mExBurned = 0;
    io.TExOut = T;
    if (io.aEx > 0) {
      const mNow = this.mAir + this.mBurned;
      if (p >= io.pEx) {
        let dm = orifice(p, T, io.pEx, io.aEx) * h;
        const lim = (0.5 * (p - io.pEx) * Vnew) / (gam * R * T);
        if (dm > lim) dm = lim;
        if (dm > 0.5 * mNow) dm = 0.5 * mNow;
        const xNow = this.mBurned / mNow;
        // while fresh air is coming in at the other end, it is mostly the old gas that leaves
        let xOut = xNow;
        if (io.mIn > 0 && tune.scavExp > 1) xOut = 1 - Math.pow(1 - xNow, tune.scavExp);
        let db = dm * xOut;
        if (db > this.mBurned) db = this.mBurned;
        let da = dm - db;
        if (da > this.mAir) da = this.mAir;
        this.mBurned -= db;
        this.mAir -= da;
        dm = db + da;
        dE -= dm * cp * T;
        io.mEx = dm;
        io.mExBurned = db;
        this.exhH += dm * T;
        this.exhM += dm;
      } else {
        // the exhaust pipe is at the higher pressure: a neighbour has just blown down into it
        const Tex = io.TEx > 320 ? io.TEx : 320;
        let dm = orifice(io.pEx, Tex, p, io.aEx) * h;
        const lim = (0.5 * (io.pEx - p) * Vnew) / (1.33 * R * Tex);
        if (dm > lim) dm = lim;
        this.mBurned += dm * io.xEx;
        this.mAir += dm * (1 - io.xEx);
        dE += dm * CP_EXHAUST * Tex;
        io.mEx = -dm;
        io.mExBurned = -dm * io.xEx;
      }
    }

    // ── starting air ──
    io.mAirIn = 0;
    if (io.aAir > 0 && io.pAir > p) {
      let dm = orifice(io.pAir, io.TAir, p, io.aAir) * h;
      const lim = (0.5 * (io.pAir - p) * Vnew) / (1.4 * R * io.TAir);
      if (dm > lim) dm = lim;
      this.mAir += dm;
      dE += dm * CP_AIR * io.TAir;
      io.mAirIn = dm;
    }

    // ── past the rings ──
    if (io.aLeak > 0) {
      if (p > io.pLeak) {
        const mNow = this.mAir + this.mBurned;
        let dm = orifice(p, T, io.pLeak, io.aLeak) * h;
        if (dm > 0.3 * mNow) dm = 0.3 * mNow;
        const k = 1 - dm / mNow;
        this.mAir *= k;
        this.mBurned *= k;
        dE -= dm * cp * T;
      } else {
        const dm = orifice(io.pLeak, io.TLeak, p, io.aLeak) * h;
        this.mAir += dm;
        dE += dm * CP_AIR * io.TLeak;
      }
    }

    // ── fuel ──
    io.burned = 0;
    io.premixNow = 0;
    const dA = io.dAngle;
    if (this.injLeft > 0 && dA > 0) {
      let dm = this.injRate * dA;
      if (dm > this.injLeft) dm = this.injLeft;
      this.injLeft -= dm;
      this.mSpray += dm;
    }
    if (!this.ignited) {
      if (this.mSpray > 0) {
        // ignition delay of diesel fuel in hot compressed air (Wolfer), summed up as the conditions change
        const tau = tune.delayK * (1 - 0.55 * this.wet) * 0.44e-3 * Math.pow(p / 101325, -1.19) * Math.exp(4650 / T);
        this.delayInt += h / tau;
        this.delayAngle += dA;
        if (this.delayInt >= 1) {
          this.ignited = true;
          this.mPremix = tune.premixShare * this.mSpray;
          this.mDiff = this.mSpray - this.mPremix;
          this.mSpray = 0;
          io.premixNow = this.mPremix;
        }
      }
    } else if (this.mSpray > 0) {
      // the flame is established: what comes out of the nozzle now burns as it mixes
      this.mDiff += this.mSpray;
      this.mSpray = 0;
    }
    if (this.ignited && (this.mPremix > 0 || this.mDiff > 0)) {
      const mNow = this.mAir + this.mBurned;
      // as the fresh air in the charge is used up, the fuel takes longer and longer to find any
      const xAir = this.mAir / mNow;
      const air = xAir >= 0.34 ? 1 : xAir / 0.34;
      const stepP = Math.max(dA / tune.premixAngle, h / tune.premixTime);
      const stepD = Math.max(dA / tune.diffusionAngle, h / tune.diffusionTime) * air * air;
      const df = this.mPremix * (1 - Math.exp(-stepP));
      const dd = this.mDiff * (1 - Math.exp(-stepD));
      let burn = df + dd;
      const byAir = this.mAir / AF_ST;
      if (burn > byAir) burn = byAir;
      const k = df + dd > 0 ? burn / (df + dd) : 0;
      this.mPremix -= df * k;
      this.mDiff -= dd * k;
      this.mAir -= burn * AF_ST;
      this.mBurned += burn * (1 + AF_ST);
      dE += burn * LHV_DIESEL * tune.eta;
      this.burnedFuel += burn;
      io.burned = burn;
      this.heatRate = dA > 0 ? burn / dA : 0;
    } else {
      this.heatRate = 0;
    }

    // ── the new state, and heat to the walls (Hohenberg) ──
    m = this.mAir + this.mBurned;
    T = (mcvT + dE) / (m * cv);
    if (T < 200) T = 200;
    else if (T > 3200) T = 3200;
    p = (m * R * T) / Vnew;
    {
      const hc = tune.heatK * 130 * Math.pow(Vnew, -0.06) * Math.pow(p * 1e-5, 0.8) * Math.pow(T, -0.4) * io.speedTerm;
      let q = hc * io.wallArea * (T - io.Tw) * h;
      // never more than the gas can give in one step
      const qMax = 0.2 * m * cv * Math.abs(T - io.Tw);
      if (q > qMax) q = qMax;
      else if (q < -qMax) q = -qMax;
      T -= q / (m * cv);
      this.qWallAcc += q;
      io.qWall = q;
    }
    this.T = T;
    this.p = p = (m * R * T) / Vnew;
    if (p > this.peakP) this.peakP = p;
  }
}
