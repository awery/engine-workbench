import { TAU } from '../../core/mathx';
import type { FrameInfo } from '../../core/types';

/** Signed shortest difference on a circle of the given size. */
function wrapSigned(d: number, period: number): number {
  d %= period;
  if (d > period / 2) d -= period;
  else if (d < -period / 2) d += period;
  return d;
}

/**
 * Decides which shaft angle to draw. Slow enough, the view follows the
 * simulation exactly. Too fast for the eye (and for a 60 Hz screen), it
 * free-runs at a comfortable speed instead, like a stroboscope, and eases back
 * onto the true angle when the shaft slows down again.
 */
export class Stroboscope {
  /** the angle to draw, rad, within [0, period) */
  angle = 0;
  /** true while the motion shown is slower than the real thing */
  strobing = false;
  /** revolutions per second as drawn */
  shownRevPerSec = 0;
  enabled = true;
  /** while easing back onto the true angle: how far the drawing still is from it, rad */
  private lag: number | null = null;

  /**
   * @param period the angle after which the mechanism repeats, rad (4 pi for a four-stroke)
   * @param limit fastest motion shown true to life, rev/s
   * @param curve speed to show, rev/s, for a true speed above the limit; by default it creeps up with the logarithm of the true speed
   */
  constructor(
    private period: number,
    private limit = 1.6,
    private curve: (revs: number) => number = (a) => limit + 0.9 * Math.log(1 + (a - limit) / limit),
  ) {}

  advance(simAngle: number, simOmega: number, frame: FrameInfo): number {
    const P = this.period;
    const ts = frame.paused ? 0 : frame.timeScale;
    const revs = (simOmega / TAU) * ts; // rev/s as it would appear on screen
    const limit = this.enabled ? this.limit : Infinity;
    if (Math.abs(revs) <= limit) {
      // the difference is carried from frame to frame: measured afresh it would include the shaft's own motion, and never die away
      let err = this.strobing ? (this.lag ?? wrapSigned(this.angle - simAngle, P)) : 0;
      if (this.strobing && Math.abs(err) > 0.03 && frame.dtReal > 0) {
        err *= Math.exp(-frame.dtReal / 0.1);
        this.lag = err;
      } else {
        err = 0;
        this.strobing = false;
        this.lag = null;
      }
      this.angle = (((simAngle + err) % P) + P) % P;
      this.shownRevPerSec = revs;
    } else {
      this.strobing = true;
      this.lag = null;
      const a = Math.abs(revs);
      const shown = this.curve(a) * Math.sign(revs);
      this.shownRevPerSec = shown;
      this.angle = (((this.angle + shown * TAU * frame.dtReal) % P) + P) % P;
    }
    return this.angle;
  }

  /** "Stroboscope: 2700 rpm shown at 280 rpm", or nothing when the view is true to life. */
  statusText(simOmega: number): string {
    if (!this.strobing) return '';
    const real = Math.abs(simOmega) * 9.5493;
    const shown = Math.abs(this.shownRevPerSec) * 60;
    return `Stroboscope: ${Math.round(real / 10) * 10} rpm shown at ${Math.round(shown / 10) * 10} rpm`;
  }
}
