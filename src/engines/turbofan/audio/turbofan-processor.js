/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

/**
 * Sound of the turbofan, synthesised sample by sample on the audio thread.
 *
 * Nothing here is a recording. Most of a turbofan's noise comes from the
 * front: the fan blades passing make a tone at twenty-four times the fan's
 * speed, and once their tips run faster than sound each carries a little
 * shock wave ahead of it. No two blades are quite alike, so the shocks are
 * uneven and the fan buzzes at every multiple of its shaft speed: the
 * buzz-saw. Over it sits the thin whine of the core compressor, at the much
 * higher speed of the second shaft. From the back comes the roar of the two
 * jets, much softer than a turbojet's because the fan air leaves slowly.
 * Starter, igniters, valves and the reverser are added on top.
 */

const TWO_PI = Math.PI * 2;
/** shaft revolutions per second at 100 % */
const FULL_LP = 5200 / 60;
const FULL_HP = 14460 / 60;
const FAN_BLADES = 24;
const HPC_BLADES = 38;

class TurbofanProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.thumps = [];
    this.bursts = [];
    // targets from the main thread and their smoothed values
    const zero = { n1: 0, n2: 0, air: 0, core: 0, jetBy: 0, jetCore: 0, lit: 0, starter: 0, duct: 0, pump: 0, ign: 0, torch: 0, vbv: 0, rev: 0, revMove: 0, rate: 1, gain: 0 };
    this.target = { ...zero };
    this.now = { ...zero };
    this.seed = 20271;
    // each blade's shock is a little different: a fixed pattern of strengths round the fan
    this.saw = new Float32Array(FAN_BLADES);
    for (let i = 0; i < FAN_BLADES; i++) this.saw[i] = 0.55 + 0.9 * Math.abs(this.rand());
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
    this.phFan = this.phShaft = this.phCore = this.phCore2 = this.phStart = this.phPump = this.phIgn = this.phRev = 0;
    this.drift = 0;
    this.buzzLp = this.buzzLp2 = 0;
    this.rushA = this.rushB = 0;
    this.roar1 = this.roar2 = this.sub = 0;
    this.byA = this.byB = 0;
    this.gust = 0;
    this.hiss = this.duct = 0;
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
      // a core compressor surge: the air in the core bursts forward with a bang. [0, time, intensity]
      const k = Math.min(1.5, Math.max(0.2, ev[2] || 1));
      this.thumps.push({ pos: -offset, amp: 1.0 * k, f: 46, decay: 0.09 });
      this.bursts.push({ pos: -offset, amp: 1.2 * k, attack: 0.002, decay: 0.12, tone: 0.08, lp: 0 });
    } else if (type === 1) {
      // a booster stall: a softer pop. [1, time, intensity]
      const k = Math.min(1.2, Math.max(0.2, ev[2] || 1));
      this.thumps.push({ pos: -offset, amp: 0.5 * k, f: 70, decay: 0.05 });
      this.bursts.push({ pos: -offset, amp: 0.55 * k, attack: 0.002, decay: 0.07, tone: 0.12, lp: 0 });
    } else if (type === 2) {
      // light-off: the flame runs round the annulus. [2, time, torch]
      const k = Math.min(1, Math.max(0, ev[2] || 0));
      this.thumps.push({ pos: -offset, amp: 0.3 + 0.5 * k, f: 36, decay: 0.18 });
      this.bursts.push({ pos: -offset, amp: 0.45 + 0.7 * k, attack: 0.04, decay: 0.35 + 0.3 * k, tone: 0.02, lp: 0 });
    } else if (type === 3) {
      // flame-out: a soft puff, then only the spools running down
      this.bursts.push({ pos: -offset, amp: 0.3, attack: 0.01, decay: 0.25, tone: 0.05, lp: 0 });
    } else if (type === 4) {
      // a valve or a lock: a short metallic clunk. [4, time, pitch]
      this.thumps.push({ pos: -offset, amp: 0.3, f: ev[2] || 220, decay: 0.018 });
    } else if (type === 5) {
      // the starter's turbine flies apart
      this.thumps.push({ pos: -offset, amp: 0.8, f: 140, decay: 0.05 });
      this.bursts.push({ pos: -offset, amp: 1.0, attack: 0.001, decay: 0.2, tone: 0.3, lp: 0 });
    } else if (type === 6) {
      // a bearing seizes: a grinding crash
      this.thumps.push({ pos: -offset, amp: 0.9, f: 60, decay: 0.3 });
      this.bursts.push({ pos: -offset, amp: 1.0, attack: 0.005, decay: 0.6, tone: 0.25, lp: 0 });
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

    const c01 = (x) => Math.min(1, Math.max(0, x));
    const rate = Math.min(4, Math.max(0, S.rate));
    const cont = rate >= 1 ? 1 : Math.sqrt(rate); // steady sounds fade in slow motion
    const n1 = Math.min(1.15, Math.max(0, S.n1));
    const n2 = Math.min(1.15, Math.max(0, S.n2));
    const air = Math.min(1.2, Math.max(0, S.air));
    const core = Math.min(1.2, Math.max(0, S.core));
    const jetBy = Math.min(1.3, Math.max(0, S.jetBy));
    const jetCore = Math.min(1.3, Math.max(0, S.jetCore));
    const lit = c01(S.lit);
    const torch = c01(S.torch);
    const rev = c01(S.rev);

    // ── the fan: blade-passing tone, and the buzz-saw once the tips are supersonic ──
    const shaft = n1 * FULL_LP * Math.max(rate, 0); // rev/s as heard
    const fanStep = (shaft * FAN_BLADES) / sr;
    const shaftStep = shaft / sr;
    const toneGain = cont * 0.06 * Math.min(1, n1 * 3) * (0.4 + 0.6 * n1);
    const buzz = cont * 0.13 * Math.pow(c01((n1 - 0.8) / 0.16), 1.5);
    const buzzA = 1 - Math.exp((-TWO_PI * Math.min(0.45 * sr, 2600)) / sr);
    // ── the core compressor's whine, and a lower tone from the accessory gears ──
    const coreShaft = n2 * FULL_HP * Math.max(rate, 0);
    const coreStep = (coreShaft * HPC_BLADES) / sr;
    const core2Step = (coreShaft * 7) / sr;
    const whineGain = cont * 0.03 * Math.min(1, n2 * 2.2) * (0.6 + 0.4 * n2);
    // ── air rushing into the intake ──
    const rushGain = cont * 0.22 * Math.pow(air, 1.1);
    const rushHi = 1 - Math.exp((-TWO_PI * Math.min(0.45 * sr, 700 + 2600 * n1)) / sr);
    const rushLo = 1 - Math.exp((-TWO_PI * (180 + 400 * n1)) / sr);
    // ── the two jets: the core's lower and harsher, the fan air's a broad hush; reversed, the fan air roars out forward ──
    const roarGain = cont * (0.42 * Math.pow(jetCore, 0.85) + 0.04 * lit + 0.25 * torch);
    const roarA = 1 - Math.exp((-TWO_PI * (200 + 800 * jetCore + 300 * torch)) / sr);
    const subA = 1 - Math.exp((-TWO_PI * 75) / sr);
    const byGain = cont * (0.3 * Math.pow(jetBy, 1.2) + 0.5 * rev * Math.pow(air, 1.3));
    const byHi = 1 - Math.exp((-TWO_PI * (500 + 1200 * jetBy + 1500 * rev)) / sr);
    const byLo = 1 - Math.exp((-TWO_PI * 120) / sr);
    const gustA = 1 - Math.exp((-TWO_PI * 6 * Math.max(0.05, rate)) / sr);
    // ── valves blowing off: the variable bleed valves dumping into the bypass, start air in the duct ──
    const hissGain = cont * 0.12 * c01(S.vbv);
    const ductGain = cont * 0.05 * c01(S.duct);
    // ── starter, fuel pumps, igniters, the reverser's hydraulics ──
    const starterGain = c01(S.starter) * 0.06;
    const startStep = ((300 + 3400 * n2) * Math.max(rate, 0.05)) / sr;
    const pumpGain = c01(S.pump) * 0.018 * cont;
    const pumpStep = (118 * Math.max(rate, 0.05)) / sr;
    const ignGain = c01(S.ign) * 0.5;
    const ignStep = (4.4 * rate) / sr;
    const tickR = 0.9;
    const tickC = 2 * tickR * Math.cos((TWO_PI * 3100) / sr);
    const revGain = c01(S.revMove) * 0.05 * cont;
    const revStep = (420 * Math.max(rate, 0.05)) / sr;

    for (let k = 0; k < n; k++) {
      const w = this.rand();
      this.drift += 0.0004 * (this.rand() - this.drift);
      const wob = 1 + 3 * this.drift;

      // fan tone at the blade-passing rate
      this.phFan += fanStep * wob;
      if (this.phFan >= 1) this.phFan -= 1;
      this.phShaft += shaftStep * wob;
      if (this.phShaft >= 1) this.phShaft -= 1;
      let fan = Math.sin(this.phFan * TWO_PI) * toneGain;
      if (buzz > 0.0004) {
        // one jagged pulse per blade, each blade its own strength: every multiple of the shaft speed sounds
        const pos = this.phShaft * FAN_BLADES;
        const blade = pos | 0;
        const frac = pos - blade;
        const raw = this.saw[blade] * (1 - 2 * frac);
        this.buzzLp += buzzA * (raw - this.buzzLp);
        this.buzzLp2 += buzzA * (this.buzzLp - this.buzzLp2);
        fan += this.buzzLp2 * buzz;
      }

      // core whine
      this.phCore += coreStep * wob;
      if (this.phCore >= 1) this.phCore -= 1;
      this.phCore2 += core2Step * wob;
      if (this.phCore2 >= 1) this.phCore2 -= 1;
      const whine = (Math.sin(this.phCore * TWO_PI) + 0.7 * Math.sin(this.phCore2 * TWO_PI)) * whineGain * (0.5 + 0.5 * Math.min(1, core * 2));

      // intake rush: noise between two cut-offs that rise with the fan speed
      this.rushA += rushHi * (w - this.rushA);
      this.rushB += rushLo * (this.rushA - this.rushB);
      const rush = (this.rushA - this.rushB) * rushGain;

      // the jets: low noise that swells and sags with the turbulence
      this.gust += gustA * (this.rand() - this.gust);
      this.roar1 += roarA * (w - this.roar1);
      this.roar2 += roarA * (this.roar1 - this.roar2);
      this.sub += subA * (this.roar2 - this.sub);
      this.crackle *= 0.9993;
      if (torch > 0.02 && this.rand() > 1 - 0.0016 * torch) this.crackle = 1;
      const roar = (this.roar2 * 2.2 + this.sub * 5) * roarGain * (1 + 2.2 * this.gust) * (1 + 2.2 * this.crackle * torch);
      this.byA += byHi * (w - this.byA);
      this.byB += byLo * (this.byA - this.byB);
      const bypass = (this.byA - this.byB) * byGain * (1 + 1.2 * this.gust);

      // valve hiss: white noise less its lows
      const lp = (this.hiss += 0.35 * (w - this.hiss));
      const hiss = (w - lp) * hissGain;
      this.duct += 0.12 * (w - this.duct);
      const duct = (w - this.duct) * ductGain;

      // the air turbine starter: a rising whine of its own
      let starter = 0;
      if (starterGain > 0.0004) {
        this.phStart += startStep;
        if (this.phStart >= 1) this.phStart -= 1;
        const saw = 2 * this.phStart - 1;
        this.startLp += 0.15 * (saw + 0.5 * Math.sin(this.phStart * TWO_PI * 3) + 0.25 * this.rand() - this.startLp);
        starter = this.startLp * starterGain;
      }

      let pump = 0;
      if (pumpGain > 0.0004) {
        this.phPump += pumpStep;
        if (this.phPump >= 1) this.phPump -= 1;
        const a = this.phPump * TWO_PI;
        pump = (Math.sin(a) + 0.5 * Math.sin(2 * a + 0.6) + 0.25 * Math.sin(3 * a)) * pumpGain;
      }

      // the reverser's hydraulic motors while the sleeve travels
      let hyd = 0;
      if (revGain > 0.0004) {
        this.phRev += revStep;
        if (this.phRev >= 1) this.phRev -= 1;
        hyd = (Math.sin(this.phRev * TWO_PI) + 0.4 * Math.sin(this.phRev * TWO_PI * 2.03) + 0.2 * w) * revGain;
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

      let y = fan + whine + rush + roar + bypass + hiss + duct + starter + pump + hyd + tick + extra;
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

registerProcessor('turbofan-engine', TurbofanProcessor);
