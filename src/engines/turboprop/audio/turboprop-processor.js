/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

/**
 * Sound of the turboprop, synthesised sample by sample on the audio thread.
 *
 * Nothing here is a recording. Most of what is heard from a turboprop is the
 * propeller: a buzz at the rate at which the blades pass, four times a turn,
 * with a long row of harmonics, louder the harder the blades work. In beta and
 * reverse, with the blades at a steep angle to the air that meets them, the
 * flow over them breaks away and the buzz turns into a rough roar. Behind it,
 * the high whine of the gas generator, heard directly as the rate at which the
 * impeller vanes pass, and a soft rush from the stacks. Starter, igniters,
 * boost pump, bleed valve, light-up and surge are added on top.
 */

const TWO_PI = Math.PI * 2;
/** gas generator revolutions per second at 100 % */
const NG_FULL = 625;
const IMPELLER_VANES = 13;

class TurbopropProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.thumps = [];
    this.bursts = [];
    // targets from the main thread and their smoothed values
    const zero = { n: 0, np: 0, load: 0, stall: 0, air: 0, jet: 0, lit: 0, starter: 0, pump: 0, bleed: 0, ign: 0, torch: 0, rate: 1, gain: 0 };
    this.target = { ...zero };
    this.now = { ...zero };
    this.seed = 24601;
    this.heal();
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

  /** Clear every filter, after which the sound rebuilds from silence. */
  heal() {
    this.phBlade = this.phW1 = this.phW2 = this.phW3 = this.phStart = this.phPump = this.phIgn = 0;
    this.drift = 0;
    this.buzzLp = this.buzzHp = 0;
    this.roar1 = this.roar2 = this.sub = 0;
    this.gust = 0;
    this.rushA = this.rushB = 0;
    this.hiss = 0;
    this.startLp = 0;
    this.tickA = this.tickB = 0;
    this.crackle = 0;
    this.dc = this.dcPrev = 0;
    this.thumps.length = 0;
    this.bursts.length = 0;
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

  start(ev, offset) {
    const type = ev[0];
    if (type === 0) {
      // surge: a bang as the compressor lets go. [0, time, intensity]
      const k = Math.min(1.5, Math.max(0.2, ev[2] || 1));
      this.thumps.push({ pos: -offset, amp: 0.8 * k, f: 60, decay: 0.08 });
      this.bursts.push({ pos: -offset, amp: 0.9 * k, attack: 0.002, decay: 0.1, tone: 0.1, lp: 0 });
    } else if (type === 1) {
      // light-up: a soft whoomp as the flame runs round the flame tube. [1, time, torch]
      const k = Math.min(1, Math.max(0, ev[2] || 0));
      this.thumps.push({ pos: -offset, amp: 0.3 + 0.5 * k, f: 42, decay: 0.15 });
      this.bursts.push({ pos: -offset, amp: 0.4 + 0.6 * k, attack: 0.03, decay: 0.28 + 0.3 * k, tone: 0.025, lp: 0 });
    } else if (type === 2) {
      // flame-out: a puff, then only the whine running down
      this.bursts.push({ pos: -offset, amp: 0.25, attack: 0.01, decay: 0.2, tone: 0.05, lp: 0 });
    } else if (type === 3) {
      // starter relay
      this.thumps.push({ pos: -offset, amp: 0.4, f: 170, decay: 0.03 });
    } else if (type === 4) {
      // bleed valve snaps over
      this.thumps.push({ pos: -offset, amp: 0.2, f: 320, decay: 0.014 });
    }
  }

  process(_inputs, outputs) {
    // the engine has left the bench: let the browser clear this away
    if (this.stopped) return false;
    const out = outputs[0];
    const left = out[0];
    const right = out[1];
    const n = left.length;
    const sr = sampleRate;
    const t0 = currentTime;
    const blockEnd = t0 + n / sr;
    while (this.queue.length && this.queue[0][1] < blockEnd) {
      const ev = this.queue.shift();
      this.start(ev, Math.max(0, Math.round((ev[1] - t0) * sr)));
    }

    const T = this.target;
    const S = this.now;
    const smooth = 1 - Math.exp(-n / (0.04 * sr));
    for (const k in S) S[k] += (T[k] - S[k]) * smooth;

    const rate = Math.min(4, Math.max(0, S.rate));
    const cont = rate >= 1 ? 1 : Math.sqrt(rate); // steady sounds fade in slow motion
    const speed = Math.min(1.2, Math.max(0, S.n));
    const np = Math.max(0, S.np) * rate; // propeller rev/s as heard
    const load = Math.min(1.4, Math.max(0, S.load));
    const stall = Math.min(1, Math.max(0, S.stall));
    const air = Math.min(1.2, Math.max(0, S.air));
    const jet = Math.min(1.2, Math.max(0, S.jet));
    const lit = Math.min(1, Math.max(0, S.lit));
    const torch = Math.min(1, Math.max(0, S.torch));

    // ── propeller: a pulse each time a blade passes, rich in harmonics ──
    const bladeStep = (np * 4) / sr;
    const tip = Math.min(1, np / 33);
    const buzzGain = cont * (0.05 + 0.5 * load) * Math.min(1, np / 3) * (0.35 + 0.65 * tip * tip);
    const sharp = 0.2 + 0.6 * tip;
    const buzzLpA = 1 - Math.exp((-TWO_PI * (300 + 2200 * tip * (0.4 + load))) / sr);
    // ── broken flow over the blades in beta and reverse: a rough roar ──
    const roughGain = cont * stall * Math.min(1, np / 10) * (0.25 + 0.6 * load);
    // ── gas generator whine ──
    const shaft = speed * NG_FULL * rate;
    const whineGain = cont * 0.035 * Math.min(1, speed * 2.2) * (0.5 + 0.5 * speed);
    const stepW1 = (shaft * IMPELLER_VANES) / sr;
    const stepW2 = (shaft * 4) / sr;
    const stepW3 = shaft / sr;
    // ── air drawn in, and the gas leaving the stacks ──
    const rushGain = cont * 0.09 * Math.pow(air, 1.1);
    const rushHi = 1 - Math.exp((-TWO_PI * Math.min(0.45 * sr, 1200 + 3000 * speed)) / sr);
    const rushLo = 1 - Math.exp((-TWO_PI * (300 + 500 * speed)) / sr);
    const roarGain = cont * (0.18 * Math.pow(jet, 0.9) + 0.03 * lit + 0.22 * torch);
    const roarA = 1 - Math.exp((-TWO_PI * (160 + 500 * jet + 300 * torch)) / sr);
    const subA = 1 - Math.exp((-TWO_PI * 70) / sr);
    const gustA = 1 - Math.exp((-TWO_PI * 6 * Math.max(0.05, rate)) / sr);
    // ── bleed valve, starter, boost pump, igniters ──
    const hissGain = cont * 0.07 * Math.min(1, Math.max(0, S.bleed));
    const starterGain = Math.min(1, Math.max(0, S.starter)) * 0.07;
    const startStep = ((150 + 1900 * speed) * Math.max(rate, 0.05)) / sr;
    const pumpGain = Math.min(1, Math.max(0, S.pump)) * 0.02 * cont;
    const pumpStep = (110 * Math.max(rate, 0.05)) / sr;
    const ignGain = Math.min(1, Math.max(0, S.ign)) * 0.45;
    const ignStep = (6 * rate) / sr;
    const tickR = 0.9;
    const tickC = 2 * tickR * Math.cos((TWO_PI * 3300) / sr);

    for (let k = 0; k < n; k++) {
      const w = this.rand();

      // the propeller: a narrow pulse at each blade, smoothed by a low-pass that opens with tip speed
      this.phBlade += bladeStep;
      if (this.phBlade >= 1) this.phBlade -= 1;
      const x = this.phBlade;
      const pulse = Math.exp(-((x - 0.5) * (x - 0.5)) / (0.02 + 0.06 * (1 - sharp))) - 0.35;
      this.buzzLp += buzzLpA * (pulse - this.buzzLp);
      const buzz = this.buzzLp * buzzGain * 1.6;

      // broken flow: low noise, beating with the blade passes
      this.gust += gustA * (this.rand() - this.gust);
      this.roar1 += roarA * (w - this.roar1);
      this.roar2 += roarA * (this.roar1 - this.roar2);
      this.sub += subA * (this.roar2 - this.sub);
      const rough = (this.roar2 * 2.5 + this.sub * 4) * roughGain * (0.6 + 0.8 * Math.max(0, pulse + 0.35));

      // whine, with the slight unsteadiness of a real shaft
      this.drift += 0.0004 * (this.rand() - this.drift);
      const wob = 1 + 3 * this.drift;
      this.phW1 += stepW1 * wob;
      if (this.phW1 >= 1) this.phW1 -= 1;
      this.phW2 += stepW2 * wob;
      if (this.phW2 >= 1) this.phW2 -= 1;
      this.phW3 += stepW3 * wob;
      if (this.phW3 >= 1) this.phW3 -= 1;
      const whine = (Math.sin(this.phW1 * TWO_PI) + 0.6 * Math.sin(this.phW2 * TWO_PI) + 0.35 * Math.sin(this.phW3 * TWO_PI)) * whineGain;

      // air rushing in through the screen
      this.rushA += rushHi * (w - this.rushA);
      this.rushB += rushLo * (this.rushA - this.rushB);
      const rush = (this.rushA - this.rushB) * rushGain;

      // the stacks; burning fuel beyond the turbines crackles
      this.crackle *= 0.9993;
      if (torch > 0.02 && this.rand() > 1 - 0.0016 * torch) this.crackle = 1;
      const roar = (this.roar2 * 2 + this.sub * 4.5) * roarGain * (1 + 2 * this.gust) * (1 + 2.2 * this.crackle * torch);

      const hissLp = (this.hiss += 0.35 * (w - this.hiss));
      const hiss = (w - hissLp) * hissGain;

      let starter = 0;
      if (starterGain > 0.0004) {
        this.phStart += startStep;
        if (this.phStart >= 1) this.phStart -= 1;
        const saw = 2 * this.phStart - 1;
        this.startLp += 0.2 * (saw + 0.4 * Math.sin(this.phStart * TWO_PI * 2) + 0.3 * this.rand() - this.startLp);
        starter = this.startLp * starterGain;
      }

      let pump = 0;
      if (pumpGain > 0.0004) {
        this.phPump += pumpStep;
        if (this.phPump >= 1) this.phPump -= 1;
        const a = this.phPump * TWO_PI;
        pump = (Math.sin(a) + 0.5 * Math.sin(2 * a + 0.6) + 0.25 * Math.sin(3 * a)) * pumpGain;
      }

      // igniters: a sharp crack each time a plug fires
      let tick = 0;
      if (ignGain > 0.003 || this.tickA !== 0) {
        let hit = 0;
        if (ignGain > 0.003) {
          this.phIgn += ignStep;
          if (this.phIgn >= 1) {
            this.phIgn -= 1;
            hit = 1;
          }
        }
        const y = hit + tickC * this.tickA - tickR * tickR * this.tickB;
        this.tickB = this.tickA;
        this.tickA = Math.abs(y) < 1e-6 ? 0 : y;
        tick = y * ignGain * 0.35;
      }

      // one-off events
      let extra = 0;
      for (let j = this.thumps.length - 1; j >= 0; j--) {
        const g = this.thumps[j];
        if (g.pos >= 0) {
          const t = g.pos / sr;
          extra += g.amp * Math.sin(TWO_PI * g.f * t) * Math.exp(-t / g.decay);
          if (t > g.decay * 6) this.thumps.splice(j, 1);
        }
        g.pos++;
      }
      for (let j = this.bursts.length - 1; j >= 0; j--) {
        const g = this.bursts[j];
        if (g.pos >= 0) {
          const t = g.pos / sr;
          const env = Math.min(1, t / g.attack) * Math.exp(-t / g.decay);
          g.lp += g.tone * (this.rand() - g.lp);
          extra += g.amp * env * g.lp * 3;
          if (t > g.decay * 6) this.bursts.splice(j, 1);
        }
        g.pos++;
      }

      let y = buzz + rough + whine + rush + roar + hiss + starter + pump + tick + extra;
      // remove any steady offset, then limit softly
      const dc = y - this.dcPrev + 0.9975 * this.dc;
      this.dcPrev = y;
      this.dc = dc;
      y = Math.tanh(dc * S.gain * 1.1);
      if (y !== y) {
        // a bad number must never get stuck in the filters: start them afresh
        this.heal();
        y = 0;
      }
      left[k] = y;
      if (right) right[k] = y;
    }
    return true;
  }
}

registerProcessor('turboprop-engine', TurbopropProcessor);
