/* global AudioWorkletProcessor, sampleRate, currentTime */

export const TWO_PI = Math.PI * 2;

/**
 * What every sound synthesiser does the same way on the audio thread: taking
 * in what the engine sends, starting each event at its exact sample, following
 * the slowly changing figures smoothly, and handing over a sound that is
 * centred and never too loud.
 *
 * An engine adds `start(event, offset)`, which sets off what an event is to
 * sound like, and `render(left, right, n)`, which writes the next n samples.
 * Its constructor ends with `this.heal()`.
 */
export class EngineProcessor extends AudioWorkletProcessor {
  /**
   * @param {object} o
   * @param {Record<string, number>} o.figures the figures the engine sends, with the values they start from; `rate` and `gain` are always among them
   * @param {number} o.seed of the noise
   * @param {number} o.lag how slowly a figure is followed, s
   * @param {boolean} [o.stereo] the two sides differ; otherwise `render` writes the left one only
   * @param {number} [o.drive] how hard the sound is pushed into the limiter
   * @param {number} [o.keep] how much of a steady offset is left after one sample: the nearer to 1, the lower the notes that pass
   */
  constructor({ figures, seed, lag, stereo = false, drive = 1.1, keep = 0.9975 }) {
    super();
    this.stereo = stereo;
    this.drive = drive;
    this.keep = keep;
    this.lag = lag;
    this.seed = seed;
    // targets from the main thread and their smoothed values
    this.target = { ...figures, rate: 1, gain: 0 };
    this.now = { ...this.target };
    /** events still to come: [type, time, …], the next one first */
    this.queue = [];
    /** low thumps and knocks: { pos, amp, f, decay } */
    this.thumps = [];
    /** puffs of noise: { pos, amp, attack, decay, tone, lp: 0 } */
    this.bursts = [];
    /** pulses of exhaust gas: { pos, len, amp, noise, c }, c being where they come in */
    this.pulses = [];
    // the two sides before they are finished, in full precision
    this.mix = [new Float64Array(128), new Float64Array(128)];
    this.sides = [
      { last: 0, level: 0 },
      { last: 0, level: 0 },
    ];
    this.stopped = false;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.stop) this.stopped = true;
      if (d.p) for (const k in d.p) if (Number.isFinite(d.p[k])) this.target[k] = d.p[k];
      if (d.ev) {
        for (const ev of d.ev) this.queue.push(ev);
        this.queue.sort((a, b) => a[1] - b[1]);
      }
      if (d.flush) this.queue.length = 0;
    };
  }

  /** Clear every filter and echo, after which the sound rebuilds from silence. An engine clears its own as well. */
  heal() {
    this.thumps.length = 0;
    this.bursts.length = 0;
    this.pulses.length = 0;
    for (const s of this.sides) s.last = s.level = 0;
    for (const k in this.now) if (this.now[k] !== this.now[k]) this.now[k] = 0;
  }

  rand() {
    // xorshift: cheap white noise, -1..1
    let x = this.seed | 0;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    this.seed = x;
    return x / 2147483648;
  }

  /** A pipe or a room that answers after so many seconds. */
  line(seconds) {
    return { buf: new Float32Array(Math.ceil(seconds * sampleRate) + 1), i: 0, lp: 0 };
  }

  clear(...lines) {
    for (const l of lines) {
      l.buf.fill(0);
      l.lp = 0;
    }
  }

  /** The walls of the testing plant, which only a whistle or a horn is loud enough to wake. */
  walls() {
    return [0.0437, 0.0531, 0.0617, 0.0713].map((s) => this.line(s));
  }

  /** One sample sent to the four walls. Each passes on what the others send it, duller every time; what comes back is their `lp`. */
  echo(walls, voice) {
    let sum = 0;
    for (const l of walls) {
      l.lp += 0.45 * (l.buf[l.i] - l.lp);
      sum += l.lp;
    }
    for (const l of walls) {
      l.buf[l.i] = 0.24 * voice + 0.8 * (l.lp - 0.5 * sum);
      if (++l.i >= l.buf.length) l.i = 0;
    }
  }

  process(_inputs, outputs) {
    // the engine has left the bench: let the browser clear this away
    if (this.stopped) return false;
    const left = outputs[0][0];
    const right = outputs[0][1] ?? left;
    const n = left.length;
    const end = currentTime + n / sampleRate;
    while (this.queue.length && this.queue[0][1] < end) {
      const ev = this.queue.shift();
      this.start(ev, Math.max(0, Math.round((ev[1] - currentTime) * sampleRate)));
    }

    const smooth = 1 - Math.exp(-n / (this.lag * sampleRate));
    for (const k in this.now) this.now[k] += (this.target[k] - this.now[k]) * smooth;

    if (this.mix[0].length !== n) this.mix = [new Float64Array(n), new Float64Array(n)];
    this.render(this.mix[0], this.mix[1], n);
    this.finish(this.mix[0], left, this.sides[0]);
    if (this.stereo) this.finish(this.mix[1], right, this.sides[1]);
    else if (right !== left) right.set(left);

    if (left[n - 1] !== left[n - 1] || right[n - 1] !== right[n - 1]) {
      // a bad number must never get stuck in the filters: start them afresh
      left.fill(0);
      right.fill(0);
      this.heal();
    }
    return true;
  }

  /** Remove any steady offset, set the volume, then limit softly. */
  finish(from, to, side) {
    const gain = this.now.gain;
    const { drive, keep } = this;
    let { last, level } = side;
    for (let k = 0; k < to.length; k++) {
      level = from[k] - last + keep * level;
      last = from[k];
      to[k] = Math.tanh(level * gain * drive);
    }
    side.last = last;
    side.level = level;
  }

  // ── sounds more than one engine makes, each one sample at a time ──

  /** @param until how many times its decay a thump is followed before it is dropped */
  playThumps(until = 6) {
    let y = 0;
    for (let j = this.thumps.length - 1; j >= 0; j--) {
      const g = this.thumps[j];
      if (g.pos >= 0) {
        const t = g.pos / sampleRate;
        y += g.amp * Math.sin(TWO_PI * g.f * t) * Math.exp(-t / g.decay);
        if (t > g.decay * until) this.thumps.splice(j, 1);
      }
      g.pos++;
    }
    return y;
  }

  playBursts() {
    let y = 0;
    for (let j = this.bursts.length - 1; j >= 0; j--) {
      const g = this.bursts[j];
      if (g.pos >= 0) {
        const t = g.pos / sampleRate;
        const env = Math.min(1, t / g.attack) * Math.exp(-t / g.decay);
        g.lp += g.tone * (this.rand() - g.lp);
        y += g.amp * env * g.lp * 3;
        if (t > g.decay * 6) this.bursts.splice(j, 1);
      }
      g.pos++;
    }
    return y;
  }

  /** Exhaust pulses: a steep rise and a long fall, with the hiss of the gas in it. Each is added to `into` at the place it comes in. */
  playPulses(into) {
    const pulses = this.pulses;
    for (let j = pulses.length - 1; j >= 0; j--) {
      const p = pulses[j];
      if (p.pos >= 0) {
        const x = p.pos / p.len;
        const fall = (1 - x) * (1 - x);
        into[p.c] += p.amp * (Math.sin(Math.PI * Math.sqrt(x)) * fall * 1.7 + p.noise * this.rand() * fall * x * 4);
      }
      if (++p.pos >= p.len) pulses.splice(j, 1);
    }
  }
}
