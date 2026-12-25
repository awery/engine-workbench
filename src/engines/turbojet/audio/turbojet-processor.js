/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

/**
 * Sound of the turbojet, synthesised sample by sample on the audio thread.
 *
 * Nothing here is a recording. A jet engine makes two kinds of noise. From the
 * front comes the whine of the compressor: tones at the rate at which the
 * blades of the first rows pass, so their pitch is the shaft speed, heard
 * directly. From the back comes the roar of the jet tearing into still air,
 * which has no pitch at all and grows steeply with the thrust. Starter,
 * igniters, bleed valve, light-up and surge are added on top.
 */

const TWO_PI = Math.PI * 2;
/** shaft revolutions per second at 100 % */
const FULL_SPEED = 230;

class TurbojetProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.thumps = [];
    this.bursts = [];
    // targets from the main thread and their smoothed values
    this.target = { n: 0, air: 0, jet: 0, lit: 0, starter: 0, pump: 0, bleed: 0, ign: 0, torch: 0, rate: 1, gain: 0 };
    this.now = { n: 0, air: 0, jet: 0, lit: 0, starter: 0, pump: 0, bleed: 0, ign: 0, torch: 0, rate: 1, gain: 0 };
    this.seed = 31337;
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
    this.ph1 = this.ph2 = this.ph3 = this.phStart = this.phPump = this.phIgn = 0;
    this.drift = 0;
    this.rushA = this.rushB = 0;
    this.roar1 = this.roar2 = this.sub = 0;
    this.gust = 0;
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
      // surge: the compressor lets go and the air in the engine bursts forward. [0, time, intensity]
      const k = Math.min(1.5, Math.max(0.2, ev[2] || 1));
      this.thumps.push({ pos: -offset, amp: 0.95 * k, f: 52, decay: 0.085 });
      this.bursts.push({ pos: -offset, amp: 1.1 * k, attack: 0.002, decay: 0.11, tone: 0.09, lp: 0 });
    } else if (type === 1) {
      // light-up: the flame runs round the chamber. [1, time, torch]
      const k = Math.min(1, Math.max(0, ev[2] || 0));
      this.thumps.push({ pos: -offset, amp: 0.35 + 0.5 * k, f: 38, decay: 0.16 });
      this.bursts.push({ pos: -offset, amp: 0.5 + 0.7 * k, attack: 0.035, decay: 0.3 + 0.3 * k, tone: 0.022, lp: 0 });
    } else if (type === 2) {
      // flame-out: a soft puff, then only the whine running down
      this.bursts.push({ pos: -offset, amp: 0.3, attack: 0.01, decay: 0.22, tone: 0.05, lp: 0 });
    } else if (type === 3) {
      // starter contactor
      this.thumps.push({ pos: -offset, amp: 0.4, f: 170, decay: 0.03 });
    } else if (type === 4) {
      // bleed valve snaps over
      this.thumps.push({ pos: -offset, amp: 0.22, f: 310, decay: 0.014 });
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
    const air = Math.min(1.2, Math.max(0, S.air));
    const jet = Math.min(1.3, Math.max(0, S.jet));
    const lit = Math.min(1, Math.max(0, S.lit));
    const torch = Math.min(1, Math.max(0, S.torch));

    // ── compressor whine: blade-passing tones of the first rows, and a lower one from the gears ──
    const shaft = speed * FULL_SPEED * rate; // rev/s as heard
    const whineGain = cont * 0.05 * Math.min(1, speed * 2.4) * (0.55 + 0.45 * speed);
    const step1 = (shaft * 23) / sr;
    const step2 = (shaft * 27) / sr;
    const step3 = (shaft * 8) / sr;
    // ── air rushing in ──
    const rushGain = cont * 0.26 * Math.pow(air, 1.15);
    const rushHi = 1 - Math.exp((-TWO_PI * Math.min(0.45 * sr, 900 + 3200 * speed)) / sr);
    const rushLo = 1 - Math.exp((-TWO_PI * (250 + 500 * speed)) / sr);
    // ── the jet ──
    const roarGain = cont * (0.62 * Math.pow(jet, 0.85) + 0.045 * lit + 0.25 * torch);
    const roarA = 1 - Math.exp((-TWO_PI * (240 + 1000 * jet + 300 * torch)) / sr);
    const subA = 1 - Math.exp((-TWO_PI * 85) / sr);
    const gustA = 1 - Math.exp((-TWO_PI * 7 * Math.max(0.05, rate)) / sr);
    // ── bleed air blowing off ──
    const hissGain = cont * 0.11 * Math.min(1, Math.max(0, S.bleed));
    // ── starter, tank pump, igniters ──
    const starterGain = Math.min(1, Math.max(0, S.starter)) * 0.075;
    const startStep = ((180 + 2300 * speed) * Math.max(rate, 0.05)) / sr;
    const pumpGain = Math.min(1, Math.max(0, S.pump)) * 0.022 * cont;
    const pumpStep = (96 * Math.max(rate, 0.05)) / sr;
    const ignGain = Math.min(1, Math.max(0, S.ign)) * 0.5;
    const ignStep = (4.4 * rate) / sr;
    const tickR = 0.9;
    const tickC = 2 * tickR * Math.cos((TWO_PI * 3100) / sr);

    for (let k = 0; k < n; k++) {
      const w = this.rand();

      // whine, with the slight unsteadiness of a real shaft
      this.drift += 0.0004 * (this.rand() - this.drift);
      const wob = 1 + 3 * this.drift;
      this.ph1 += step1 * wob;
      if (this.ph1 >= 1) this.ph1 -= 1;
      this.ph2 += step2 * wob;
      if (this.ph2 >= 1) this.ph2 -= 1;
      this.ph3 += step3 * wob;
      if (this.ph3 >= 1) this.ph3 -= 1;
      const whine = (Math.sin(this.ph1 * TWO_PI) + 0.55 * Math.sin(this.ph2 * TWO_PI) + 0.5 * Math.sin(this.ph3 * TWO_PI)) * whineGain;

      // intake rush: noise between two cut-offs that rise with the speed
      this.rushA += rushHi * (w - this.rushA);
      this.rushB += rushLo * (this.rushA - this.rushB);
      const rush = (this.rushA - this.rushB) * rushGain;

      // jet roar: low noise that swells and sags with the turbulence
      this.gust += gustA * (this.rand() - this.gust);
      this.roar1 += roarA * (w - this.roar1);
      this.roar2 += roarA * (this.roar1 - this.roar2);
      this.sub += subA * (this.roar2 - this.sub);
      // burning fuel in the jet pipe crackles
      this.crackle *= 0.9993;
      if (torch > 0.02 && this.rand() > 1 - 0.0016 * torch) this.crackle = 1;
      const roar = (this.roar2 * 2.2 + this.sub * 5) * roarGain * (1 + 2.5 * this.gust) * (1 + 2.2 * this.crackle * torch);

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

      let y = whine + rush + roar + hiss + starter + pump + tick + extra;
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

registerProcessor('turbojet-engine', TurbojetProcessor);
