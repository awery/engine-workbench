import { meshAngle } from '../../../core/geom';

export { TAU } from '../../../core/mathx';

/**
 * Angle of a gear driven by another, both turning about axes along x and
 * placed by [z, y]. Angles count from a tooth pointing forward (-z), the way
 * the gears of the bogie are drawn.
 */
export const meshAngleOf = (angle: number, teethA: number, teethB: number, a: [number, number], b: [number, number]): number => meshAngle(angle, teethA, teethB, Math.atan2(b[1] - a[1], -(b[0] - a[0])));
