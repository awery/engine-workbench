const TWO_PI = Math.PI * 2;
export const RHO_SEA = 1025;

export interface ScrewLoad {
  /** N, positive pushing the ship ahead */
  thrust: number;
  /** N m, positive resisting ahead rotation */
  torque: number;
}

export interface ScrewDesign {
  /** m */
  diameter: number;
  /** effective pitch angle of the blades at 0.7 of the radius, rad */
  pitch: number;
  /** the point it is made for: revolutions a minute, power it takes there, W, and speed of the water through its disc, m/s */
  rpm: number;
  power: number;
  advance: number;
  /** share of that power that becomes thrust times speed */
  efficiency: number;
}

/**
 * A fixed-pitch propeller in all four combinations of turning ahead or astern
 * in water that meets it from ahead or from astern. Its blades are treated as
 * one inclined plate at 0.7 of the radius: what matters is the angle at which
 * the water meets that plate. The plate is made to take the engine's rated
 * power at rated speed with the ship at its service speed.
 */
export class Screw {
  /** N, at the design point */
  readonly designThrust: number;
  private kDrag: number;
  private kTorque: number;
  private kThrust: number;
  private sinP: number;
  private cosP: number;
  private D: number;

  constructor(d: ScrewDesign) {
    const D = (this.D = d.diameter);
    const n = d.rpm / 60;
    const u = 0.7 * Math.PI * n * D;
    const va = d.advance;
    const v2 = u * u + va * va;
    const v = Math.sqrt(v2);
    const sinA = Math.sin(d.pitch - Math.atan2(va, u));
    const q = d.power / (TWO_PI * n);
    const thrust = (d.efficiency * TWO_PI * n * q) / va;
    this.kDrag = (0.1 * q) / (RHO_SEA * D ** 3 * v2 * (u / v));
    this.kTorque = (0.9 * q) / (RHO_SEA * D ** 3 * v2 * sinA);
    this.kThrust = thrust / (RHO_SEA * D ** 2 * v2 * sinA);
    this.designThrust = thrust;
    this.sinP = Math.sin(d.pitch);
    this.cosP = Math.cos(d.pitch);
  }

  /**
   * @param n revolutions per second, positive ahead
   * @param va speed of the water through the propeller disc, m/s, positive when the ship moves ahead
   */
  load(n: number, va: number, out: ScrewLoad): void {
    const D = this.D;
    const u = 0.7 * Math.PI * n * D;
    const v2 = u * u + va * va;
    if (v2 < 1e-8) {
      out.thrust = out.torque = 0;
      return;
    }
    const v = Math.sqrt(v2);
    const cosB = u / v;
    const sinB = va / v;
    const sinA = this.sinP * cosB - this.cosP * sinB;
    // the backs of the blades make a poorer propeller than the faces
    out.thrust = RHO_SEA * D * D * v2 * this.kThrust * (sinA < 0 ? 0.8 * sinA : sinA);
    out.torque = RHO_SEA * D ** 3 * v2 * (this.kTorque * sinA + this.kDrag * cosB);
  }
}
