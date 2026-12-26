import * as THREE from 'three';
import { clamp, clamp01 } from '../../core/mathx';
import { burnedGasColor, type GasUniforms } from './cylinderGas';
import { FLOW } from './rigkit';

const AIR = new THREE.Color(0x3b8fe8);
const FUEL = new THREE.Color(FLOW.fuel);

/** What a simulation has recorded of a cylinder over the last cycle, in bins of equal crank angle. */
export interface ChargeTrace {
  trP: ArrayLike<number>;
  trT: ArrayLike<number>;
  /** 0..1, how far the flame has got */
  trFlame: ArrayLike<number>;
  trBurned: ArrayLike<number>;
  /** mixture strength, 1 where there is just enough air for the fuel */
  trPhi: ArrayLike<number>;
  /** a bit for each plug that fired */
  trSpark: ArrayLike<number>;
  trKnock: ArrayLike<number>;
}

/** What it sets of a cylinder's gas, or of whatever else a charge is drawn with. */
export type ChargeLook = Pick<GasUniforms, 'uFresh' | 'uBurned' | 'uResidual' | 'uFlameR' | 'uGlow' | 'uKnock' | 'uAlpha'>;

interface ChargeSpec {
  /** cylinders, or chambers of a rotary engine */
  cylinders: number;
  /** length of the working cycle, deg of crank angle: 720 unless told otherwise */
  cycle?: number;
  /** how far the flame has spread from a plug by the time it has crossed the cylinder, m: lit by one plug, and by both */
  reach: [one: number, both?: number];
  /** size of a spark, m: at its faintest, and what it is larger by when it has just jumped */
  spark: [faint: number, fresh: number];
}

/**
 * The charge in the cylinders of a petrol engine, as the view shows it: the
 * colour of the mixture, the flame spreading from the plugs that fired, their
 * sparks, and the flicker of detonation. All of it is read from the record of
 * the last cycle, at the crank angle that is being drawn.
 */
export class PetrolCharge {
  /** trace bin of each cylinder at the crank angle being shown */
  readonly bins: number[];
  private seen: number[];
  private sparks: number[][];
  private knock: number[];
  private lastTime = 0;

  constructor(private spec: ChargeSpec) {
    this.bins = new Array<number>(spec.cylinders).fill(0);
    this.seen = new Array<number>(spec.cylinders).fill(-1);
    this.knock = new Array<number>(spec.cylinders).fill(0);
    this.sparks = Array.from({ length: spec.cylinders }, () => [0, 0]);
  }

  /** Call once per frame before the cylinders. */
  begin(simTime: number): void {
    // a reset puts the clock back: what has been seen until now belongs to another run
    if (simTime < this.lastTime) this.seen.fill(-1);
    this.lastTime = simTime;
  }

  /**
   * Draw the charge of cylinder `i`.
   * @param cycleDeg where it is in its cycle
   * @param amb what fills it as long as nothing has been recorded
   * @param sprites the sparks, one for each plug
   * @param passed is told every trace bin passed since the last frame
   */
  draw(i: number, cycleDeg: number, trace: ChargeTrace, amb: { p: number; T: number }, u: ChargeLook, sprites: THREE.Sprite[], dt: number, passed?: (bin: number) => void): void {
    const n = trace.trP.length;
    const bin = Math.min(n - 1, Math.floor(cycleDeg / ((this.spec.cycle ?? 720) / n)));
    this.bins[i] = bin;
    let p = trace.trP[bin];
    let T = trace.trT[bin];
    if (!(p > 0)) {
      p = amb.p;
      T = amb.T;
    }
    const flame = trace.trFlame[bin];
    const burned = trace.trBurned[bin];
    const burning = flame > 0.002 && flame < 0.998;
    u.uFresh.value.copy(AIR).lerp(FUEL, clamp01(trace.trPhi[bin] / 1.5) * 0.72);
    // warm the colour of the unburned charge a little as compression heats it
    u.uFresh.value.multiplyScalar(0.8 + 0.5 * clamp01((T - 300) / 500));
    burnedGasColor(burning ? Math.max(T, 2350) : T, u.uBurned.value);
    u.uResidual.value = burning ? clamp01((burned - flame) / (1 - flame)) : clamp01(burned);
    if (burning) {
      const mask = this.lit(trace, bin, sprites.length);
      // from both sides the flames meet in the middle; from one, the flame has the whole bore to cross
      const [one, both = one] = this.spec.reach;
      const reach = (mask === 3 ? both : one) * Math.pow(flame, 0.42);
      u.uFlameR.value.set(mask & 1 ? reach : -1, mask & 2 ? reach : -1);
      u.uGlow.value = Math.pow(Math.sin(Math.PI * flame), 0.35);
    } else {
      u.uFlameR.value.set(-1, -1);
      u.uGlow.value = 0;
    }
    const rho = p / (287 * T);
    u.uAlpha.value = clamp(0.3 + 0.45 * clamp01(rho / 11) + 0.3 * clamp01((T - 900) / 1300) * clamp01(burned * 2), 0.25, 0.95);

    // sparks and detonation: look at every trace bin passed since the last frame
    const level = this.sparks[i];
    const prev = this.seen[i];
    let steps = 1;
    if (prev >= 0) {
      steps = (bin - prev + n) % n;
      if (steps > n / 2) steps = 1; // turning backwards
      // the bin it was in is looked at once more: in slow motion most marks are made while the drawing stands in it
      else if (steps > 0) steps = Math.min(60, steps + 1);
    }
    for (let k = 0; k < steps; k++) {
      const b = (bin - k + n) % n;
      const bits = trace.trSpark[b];
      if (bits & 1) level[0] = 1;
      if (bits & 2) level[1] = 1;
      if (trace.trKnock[b]) this.knock[i] = 1;
      passed?.(b);
    }
    this.seen[i] = bin;
    const [faint, fresh] = this.spec.spark;
    sprites.forEach((sprite, k) => {
      sprite.visible = level[k] > 0.03;
      sprite.material.opacity = level[k];
      sprite.scale.setScalar(faint + fresh * level[k]);
      level[k] *= Math.exp(-dt / 0.07);
    });
    u.uKnock.value = this.knock[i];
    this.knock[i] *= Math.exp(-dt / 0.12);
  }

  /** Which plugs started the flame that is burning now, a bit for each: look back along the trace for their sparks. */
  private lit(trace: ChargeTrace, bin: number, plugs: number): number {
    if (plugs === 1) return 1;
    const n = trace.trSpark.length;
    let mask = 0;
    for (let k = 0; k < 70 && mask !== 3; k++) mask |= trace.trSpark[(bin - k + n) % n];
    return mask || 3;
  }
}
