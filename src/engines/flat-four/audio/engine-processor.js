/* global registerProcessor, sampleRate */

import { EngineProcessor, TWO_PI } from '../../shared/processor.js';

/**
 * Sound of the flat-four, synthesised sample by sample on the audio thread.
 *
 * Nothing here is a recording. The exhaust note is built from the individual
 * exhaust-valve openings the simulation reports: each one fires a pressure
 * pulse, sized by the cylinder pressure at that moment, into a model of that
 * cylinder's exhaust stack (a short echo, as in a pipe) and then the muffler.
 * A misfire is therefore heard as a missing beat, and a rough engine sounds
 * rough. Propeller, intake, starter, fuel pump and detonation are added on top.
 */

class FlatFourProcessor extends EngineProcessor {
  constructor() {
    super({ figures: { rpm: 0, air: 0, load: 0, thrust: 0, stall: 0, starter: 0, pump: 0 }, seed: 22222, lag: 0.03 });
    this.rings = [];
    // one echoing pipe per cylinder: the stacks have different lengths
    this.stacks = [0.0031, 0.0027, 0.0022, 0.0019].map((seconds) => this.line(seconds));
    this.muffler = this.line(0.0058);
    this.cylIn = new Float32Array(4);
    this.heal();
  }

  /** Clear every filter and echo, after which the sound rebuilds from silence. */
  heal() {
    super.heal();
    this.clear(...this.stacks, this.muffler);
    this.rings.length = 0;
    this.lp1 = this.lp2 = this.env = 0;
    this.hissLp = this.hissHp = this.propNoise = 0;
    this.intakeLp = this.intakeHp = this.mechHp = this.mechPrev = 0;
    this.starterLp = this.pumpA = this.pumpB = 0;
    this.propPhase = this.firePhase = this.starterPhase = this.pumpPhase = 0;
  }

  start(ev, offset) {
    const sr = sampleRate;
    const type = ev[0];
    if (type === 0) {
      // exhaust valve opens: [0, time, cylinder, amplitude, fired]
      const load = this.now.load;
      const len = Math.round(sr * (0.0021 + 0.0032 * (1 - load) + (ev[4] ? 0 : 0.002)));
      this.pulses.push({ c: ev[2] | 0, pos: -offset, len, amp: ev[3], noise: ev[4] ? 0.35 + 0.3 * load : 0.15 });
    } else if (type === 1) {
      // detonation: [1, time, cylinder, intensity]
      this.rings.push({ pos: -offset, amp: 0.5 * Math.min(1.5, ev[3]), f1: 4300 + 300 * (ev[2] - 1.5), f2: 6900 });
    } else if (type === 2) {
      // afterfire in the exhaust: [2, time, cylinder, strength]
      this.pulses.push({ c: ev[2] | 0, pos: -offset, len: Math.round(sr * 0.007), amp: 2.2 * ev[3], noise: 1.2 });
      this.thumps.push({ pos: -offset, amp: 0.7 * ev[3], f: 95, decay: 0.05 });
    } else if (type === 3) {
      // starter pinion engages
      this.thumps.push({ pos: -offset, amp: 0.5, f: 170, decay: 0.03 });
    }
  }

  render(left, _right, n) {
    const sr = sampleRate;
    const S = this.now;
    const rate = Math.max(0, S.rate);
    const revs = (S.rpm / 60) * rate; // rev/s as heard
    const cont = rate >= 1 ? 1 : Math.sqrt(rate); // steady sounds fade in slow motion
    const tip = S.rpm * 0.10105; // blade tip speed, m/s
    const tipN = Math.min(1.2, tip / 265);
    const thrustN = Math.min(1.2, Math.abs(S.thrust) / 4000);
    const propTone = cont * 0.5 * Math.pow(tipN, 2.6) * (0.25 + 0.75 * thrustN);
    const propHiss = cont * 0.22 * Math.pow(tipN, 3) * (0.25 + 0.9 * S.stall + 0.3 * thrustN);
    const propStep = (2 * revs) / sr;
    const fireStep = (2 * revs) / sr;
    // air can flow backwards through the carburettor for a moment while cranking
    const intakeGain = cont * 0.3 * Math.pow(Math.min(1, Math.max(0, S.air) / 0.14), 0.8);
    const mechGain = cont * 0.05 * Math.min(1, S.rpm / 900);
    const toneA = 1 - Math.exp((-TWO_PI * (420 + 2700 * S.load)) / sr);
    const starterGain = S.starter * 0.16;
    const starterStep = (Math.max(0.3, S.rpm / 60) * 108 * Math.max(rate, 0.05)) / sr;
    const pumpGain = S.pump * 0.05 * cont;
    const pumpStep = (21 * Math.max(rate, 0.05)) / sr;
    const cylIn = this.cylIn;

    for (let k = 0; k < n; k++) {
      // ── exhaust pulses into their stacks ──
      cylIn.fill(0);
      this.playPulses(cylIn);
      let ex = 0;
      for (let c = 0; c < 4; c++) {
        const st = this.stacks[c];
        const echo = st.buf[st.i];
        st.lp += 0.42 * (echo - st.lp);
        // the open end of a pipe reflects a pressure pulse upside down
        const y = cylIn[c] - 0.6 * st.lp;
        st.buf[st.i] = y;
        if (++st.i >= st.buf.length) st.i = 0;
        ex += y;
      }
      const mu = this.muffler;
      const mEcho = mu.buf[mu.i];
      mu.lp += 0.3 * (mEcho - mu.lp);
      const my = ex + 0.45 * mu.lp;
      mu.buf[mu.i] = my;
      if (++mu.i >= mu.buf.length) mu.i = 0;
      // tone: duller at idle, harder under load
      this.lp1 += toneA * (my - this.lp1);
      this.lp2 += toneA * (this.lp1 - this.lp2);
      let exhaust = this.lp2;
      // rushing gas at the tailpipe, following the pulses
      const mag = Math.abs(exhaust);
      this.env += (mag > this.env ? 0.02 : 0.0015) * (mag - this.env);
      const w = this.rand();
      this.hissLp += 0.25 * (w - this.hissLp);
      this.hissHp += 0.02 * (this.hissLp - this.hissHp);
      exhaust += (this.hissLp - this.hissHp) * this.env * 0.9;

      // ── propeller: blade-passing tone and broadband rush ──
      this.propPhase += propStep;
      if (this.propPhase >= 1) this.propPhase -= 1;
      const ph = this.propPhase * TWO_PI;
      const tone = Math.sin(ph) + 0.55 * Math.sin(2 * ph + 0.4) + 0.32 * Math.sin(3 * ph + 1.1) + 0.2 * Math.sin(4 * ph + 0.2) + 0.12 * Math.sin(5 * ph + 2.0) + 0.08 * Math.sin(6 * ph);
      this.propNoise += 0.09 * (this.rand() - this.propNoise);
      const prop = tone * propTone + this.propNoise * propHiss * (1 + 0.4 * Math.sin(ph));

      // ── induction roar, pulsing with the intake strokes ──
      this.firePhase += fireStep;
      if (this.firePhase >= 1) this.firePhase -= 1;
      this.intakeLp += 0.11 * (this.rand() - this.intakeLp);
      this.intakeHp += 0.012 * (this.intakeLp - this.intakeHp);
      const intake = (this.intakeLp - this.intakeHp) * intakeGain * (0.65 + 0.35 * Math.sin(this.firePhase * TWO_PI * 2));

      // ── valve gear: light clatter, eight closings per cycle ──
      const tick = 1 - ((this.firePhase * 2) % 1);
      const mw = this.rand();
      this.mechHp = 0.85 * (this.mechHp + mw - this.mechPrev);
      this.mechPrev = mw;
      const mech = this.mechHp * mechGain * tick * tick * tick;

      // ── starter: gear whine against the ring gear ──
      let starter = 0;
      if (starterGain > 0.0005) {
        this.starterPhase += starterStep;
        if (this.starterPhase >= 1) this.starterPhase -= 1;
        const saw = 2 * this.starterPhase - 1;
        this.starterLp += 0.25 * (saw + 0.5 * Math.sin(this.starterPhase * TWO_PI * 3) + 0.25 * this.rand() - this.starterLp);
        starter = this.starterLp * starterGain;
      }

      // ── electric fuel pump: fast ticking ──
      let pump = 0;
      if (pumpGain > 0.0005) {
        this.pumpPhase += pumpStep;
        let hit = 0;
        if (this.pumpPhase >= 1) {
          this.pumpPhase -= 1;
          hit = 1;
        }
        // two-pole resonator near 1 kHz
        const r = 0.985;
        const c2 = 2 * r * Math.cos((TWO_PI * 1050) / sr);
        const y = hit + c2 * this.pumpA - r * r * this.pumpB;
        this.pumpB = this.pumpA;
        this.pumpA = y;
        pump = y * pumpGain;
      }

      // ── detonation pings and low thumps ──
      let extra = 0;
      for (let j = this.rings.length - 1; j >= 0; j--) {
        const g = this.rings[j];
        if (g.pos >= 0) {
          const t = g.pos / sr;
          extra += g.amp * (Math.sin(TWO_PI * g.f1 * t) * Math.exp(-t / 0.0045) + 0.6 * Math.sin(TWO_PI * g.f2 * t) * Math.exp(-t / 0.003));
          if (t > 0.03) this.rings.splice(j, 1);
        }
        g.pos++;
      }
      extra += this.playThumps();

      left[k] = exhaust * 0.55 + prop + intake + mech + starter + pump + extra;
    }
  }
}

registerProcessor('flat-four-engine', FlatFourProcessor);
