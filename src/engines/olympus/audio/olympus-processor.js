/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

/**
 * Sound of the Olympus 593, synthesised sample by sample on the audio thread.
 *
 * Nothing here is a recording. A turbojet's noise is made behind it: the
 * faster the jet tears into still air, the louder it roars, and the Olympus's
 * leaves at 570 m/s, half as fast again with the reheat lit. A jet that loud
 * does not hiss, it crackles: the turbulence throws out sharp pressure
 * fronts, uneven and one-sided, that rip through the roar. In front, the
 * thirty-one blades of the first stage cut the air with no guide vanes ahead
 * of them, a hard whine over three kilohertz at full power, and once their
 * tips pass the speed of sound the whine breaks up into a buzz at every
 * multiple of the shaft speed. The second shaft adds a thinner, higher tone.
 * Starter, igniters, valves, reheat and an intake in surge come on top.
 */

const TWO_PI = Math.PI * 2;
/** shaft revolutions per second at 100 % */
const FULL_LP = 6500 / 60;
const FULL_HP = 8530 / 60;
const LP_BLADES = 31;
const HP_BLADES = 58;

class OlympusProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.thumps = [];
    this.bursts = [];
    // targets from the main thread and their smoothed values
    const zero = { n1: 0, n2: 0, air: 0, jet: 0, lit: 0, reheat: 0, starter: 0, duct: 0, pump: 0, ign: 0, torch: 0, spill: 0, buzz: 0, rev: 0, move: 0, wind: 0, rate: 1, gain: 0 };
    this.target = { ...zero };
    this.now = { ...zero };
    this.seed = 59361;
    // each blade's shock is a little different: a fixed pattern of strengths round the first stage
    this.saw = new Float32Array(LP_BLADES);
    for (let i = 0; i < LP_BLADES; i++) this.saw[i] = 0.55 + 0.9 * Math.abs(this.rand());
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
    this.phLp = this.phShaft = this.phHp = this.phHp2 = this.phStart = this.phPump = this.phIgn = this.phMove = this.phBuzz = 0;
    this.drift = 0;
    this.sawA = this.sawB = 0;
    this.rushA = this.rushB = 0;
    this.roar1 = this.roar2 = this.sub1 = this.sub2 = 0;
    this.mid1 = this.mid2 = 0;
    this.front = this.frontTo = 0;
    this.gust = 0;
    this.hiss = this.duct = this.wind = 0;
    this.startLp = 0;
    this.tickA = this.tickB = 0;
    this.spit = 0;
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
      // the high-pressure compressor surges: the air in the engine bursts forward with a bang. [0, time, intensity]
      const k = Math.min(1.5, Math.max(0.2, ev[2] || 1));
      this.thumps.push({ pos: -offset, amp: 1.1 * k, f: 40, decay: 0.1 });
      this.bursts.push({ pos: -offset, amp: 1.3 * k, attack: 0.002, decay: 0.13, tone: 0.08, lp: 0 });
    } else if (type === 1) {
      // the low-pressure compressor surges: deeper, down the length of the intake. [1, time, intensity]
      const k = Math.min(1.4, Math.max(0.2, ev[2] || 1));
      this.thumps.push({ pos: -offset, amp: 1.0 * k, f: 30, decay: 0.14 });
      this.bursts.push({ pos: -offset, amp: 0.9 * k, attack: 0.003, decay: 0.16, tone: 0.05, lp: 0 });
    } else if (type === 2) {
      // light-off: the flame runs round the chamber. [2, time, torch]
      const k = Math.min(1, Math.max(0, ev[2] || 0));
      this.thumps.push({ pos: -offset, amp: 0.3 + 0.5 * k, f: 34, decay: 0.2 });
      this.bursts.push({ pos: -offset, amp: 0.45 + 0.7 * k, attack: 0.04, decay: 0.4 + 0.3 * k, tone: 0.02, lp: 0 });
    } else if (type === 3) {
      // flame-out: a soft puff, then only the shafts running down
      this.bursts.push({ pos: -offset, amp: 0.3, attack: 0.01, decay: 0.25, tone: 0.05, lp: 0 });
    } else if (type === 4) {
      // a valve, a door or a bucket reaching its stop: a short metallic clunk. [4, time, pitch]
      this.thumps.push({ pos: -offset, amp: 0.3, f: ev[2] || 220, decay: 0.018 });
    } else if (type === 5) {
      // the reheat lights: a heavy thud through the jet pipe
      this.thumps.push({ pos: -offset, amp: 0.9, f: 27, decay: 0.28 });
      this.bursts.push({ pos: -offset, amp: 0.8, attack: 0.02, decay: 0.45, tone: 0.03, lp: 0 });
    } else if (type === 6) {
      // a bearing seizes: a grinding crash
      this.thumps.push({ pos: -offset, amp: 0.9, f: 55, decay: 0.3 });
      this.bursts.push({ pos: -offset, amp: 1.0, attack: 0.005, decay: 0.6, tone: 0.25, lp: 0 });
    } else if (type === 7) {
      // the reheat goes out
      this.thumps.push({ pos: -offset, amp: 0.35, f: 32, decay: 0.12 });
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
    const pole = (f) => 1 - Math.exp((-TWO_PI * Math.min(0.45 * sr, f)) / sr);
    const rate = Math.min(4, Math.max(0, S.rate));
    const cont = rate >= 1 ? 1 : Math.sqrt(rate); // steady sounds fade in slow motion
    const n1 = Math.min(1.15, Math.max(0, S.n1));
    const n2 = Math.min(1.15, Math.max(0, S.n2));
    const air = Math.min(1.2, Math.max(0, S.air));
    const jet = Math.min(1.4, Math.max(0, S.jet));
    const lit = c01(S.lit);
    const reheat = c01(S.reheat);
    const torch = c01(S.torch);
    const buzzing = c01(S.buzz);
    const rev = c01(S.rev);

    // ── the first stage: blade-passing tone, and the buzz once the tips are supersonic ──
    const shaft = n1 * FULL_LP * rate; // rev/s as heard
    const lpStep = (shaft * LP_BLADES) / sr;
    const shaftStep = shaft / sr;
    const lpGain = cont * 0.05 * Math.min(1, n1 * 3) * (0.45 + 0.55 * n1);
    const saw = cont * 0.09 * Math.pow(c01((n1 - 0.78) / 0.18), 1.5);
    const sawA = pole(3000);
    // ── the second shaft: its first stage, and a lower tone from the gears it drives ──
    const hpShaft = n2 * FULL_HP * rate;
    const hpStep = (hpShaft * HP_BLADES) / sr;
    const hp2Step = (hpShaft * 9) / sr;
    // toward full power the tone passes out of hearing range: let it fade before it can fold back
    const hpGain = cont * 0.024 * Math.min(1, n2 * 2.2) * c01((0.42 * sr - hpShaft * HP_BLADES) / 2000);
    // ── air rushing down the long duct ──
    const rushGain = cont * 0.24 * Math.pow(air, 1.1);
    const rushHi = pole(500 + 2300 * n1);
    const rushLo = pole(150 + 350 * n1);
    // ── the jet: deep body, a harsher middle, and the crackle; the reheat makes all of it bigger and lower ──
    const loud = Math.pow(jet, 0.8) * (1 + 0.5 * reheat);
    const roarGain = cont * (0.5 * loud + 0.05 * lit + 0.28 * torch) * (1 + 0.25 * rev);
    const roarA = pole(170 + 560 * jet + 260 * torch);
    const subA = pole(62);
    const midGain = cont * 0.24 * Math.pow(jet, 1.3) * (1 + 0.7 * reheat);
    const midHi = pole(1800 + 1500 * reheat);
    const midLo = pole(420);
    const crackGain = cont * 0.3 * Math.pow(c01((jet - 0.35) / 0.65), 1.4) * (0.55 + 0.75 * reheat);
    const crackRate = (90 + 150 * reheat) / sr;
    const gustA = pole(5 * Math.max(0.05, rate));
    // ── the spill door blowing, start air in the hose, the airstream round a supersonic aircraft ──
    const hissGain = cont * 0.1 * c01(S.spill);
    const ductGain = cont * 0.05 * c01(S.duct);
    const windGain = cont * 0.05 * c01(S.wind);
    const windA = pole(420);
    // ── intake in surge: the shocks slammed in and out some ten times a second ──
    const buzzStep = (10 * rate) / sr;
    const buzzGain = cont * 0.75 * buzzing;
    // ── starter, pumps, igniters, the buckets' air motor ──
    const starterGain = c01(S.starter) * 0.06;
    const startStep = ((260 + 3000 * n2) * Math.max(rate, 0.05)) / sr;
    const pumpGain = c01(S.pump) * 0.016 * cont;
    const pumpStep = (112 * Math.max(rate, 0.05)) / sr;
    const ignGain = c01(S.ign) * 0.5;
    const ignStep = (4.4 * rate) / sr;
    const tickR = 0.9;
    const tickC = 2 * tickR * Math.cos((TWO_PI * 3000) / sr);
    const moveGain = c01(S.move) * 0.04 * cont;
    const moveStep = (560 * Math.max(rate, 0.05)) / sr;

    for (let k = 0; k < n; k++) {
      const w = this.rand();
      this.drift += 0.0004 * (this.rand() - this.drift);
      const wob = 1 + 3 * this.drift;

      this.phLp += lpStep * wob;
      if (this.phLp >= 1) this.phLp -= 1;
      this.phShaft += shaftStep * wob;
      if (this.phShaft >= 1) this.phShaft -= 1;
      const pa = this.phLp * TWO_PI;
      let front = (Math.sin(pa) + 0.3 * Math.sin(2 * pa + 0.4)) * lpGain;
      if (saw > 0.0004) {
        // one jagged pulse per blade, each blade its own strength: every multiple of the shaft speed sounds
        const pos = this.phShaft * LP_BLADES;
        const blade = pos | 0;
        const raw = this.saw[blade] * (1 - 2 * (pos - blade));
        this.sawA += sawA * (raw - this.sawA);
        this.sawB += sawA * (this.sawA - this.sawB);
        front += this.sawB * saw;
      }

      this.phHp += hpStep * wob;
      if (this.phHp >= 1) this.phHp -= 1;
      this.phHp2 += hp2Step * wob;
      if (this.phHp2 >= 1) this.phHp2 -= 1;
      const whine = (Math.sin(this.phHp * TWO_PI) + 0.8 * Math.sin(this.phHp2 * TWO_PI)) * hpGain;

      // intake rush: noise between two cut-offs that rise with the speed of the first stage
      this.rushA += rushHi * (w - this.rushA);
      this.rushB += rushLo * (this.rushA - this.rushB);
      const rush = (this.rushA - this.rushB) * rushGain;

      // the jet: low noise that swells and sags with the turbulence
      this.gust += gustA * (this.rand() - this.gust);
      this.roar1 += roarA * (w - this.roar1);
      this.roar2 += roarA * (this.roar1 - this.roar2);
      this.sub1 += subA * (this.roar2 - this.sub1);
      this.sub2 += subA * (this.sub1 - this.sub2);
      this.spit *= 0.9993;
      if (torch > 0.02 && this.rand() > 1 - 0.0016 * torch) this.spit = 1;
      const swell = 1 + 2.4 * this.gust;
      const roar = (this.roar2 * 2.1 + this.sub1 * 5 + this.sub2 * 5) * roarGain * swell * (1 + 2.2 * this.spit * torch);
      const v = this.rand();
      this.mid1 += midHi * (v - this.mid1);
      this.mid2 += midLo * (this.mid1 - this.mid2);
      const mid = (this.mid1 - this.mid2) * midGain * swell;

      // crackle: at uneven moments the pressure jumps up within a few samples and sinks back slowly
      let crack = 0;
      if (crackGain > 0.0004) {
        if (Math.abs(this.rand()) < crackRate * (1 + 5 * Math.max(0, this.gust))) {
          const s = Math.abs(this.rand());
          this.frontTo = Math.min(1.6, this.frontTo + 0.25 + 1.1 * s * s);
        }
        this.front += 0.35 * (this.frontTo - this.front);
        this.frontTo *= 0.985;
        crack = this.front * crackGain;
      } else this.front = this.frontTo = 0;

      const lp = (this.hiss += 0.35 * (w - this.hiss));
      const hiss = (w - lp) * hissGain;
      this.duct += 0.12 * (w - this.duct);
      const duct = (w - this.duct) * ductGain;
      this.wind += windA * (v - this.wind);
      const wind = this.wind * windGain * 3 * swell;

      let slam = 0;
      if (buzzGain > 0.001) {
        this.phBuzz += buzzStep * (1 + 0.4 * this.gust);
        if (this.phBuzz >= 1) this.phBuzz -= 1;
        // a blow, then the duct ringing after it
        const t = this.phBuzz / 10;
        slam = buzzGain * Math.sin(TWO_PI * 52 * t) * Math.exp(-t / 0.025) + buzzGain * 0.5 * this.roar2 * 4 * Math.exp(-t / 0.02);
      }

      // the air turbine starter: a rising whine of its own
      let starter = 0;
      if (starterGain > 0.0004) {
        this.phStart += startStep;
        if (this.phStart >= 1) this.phStart -= 1;
        const s = 2 * this.phStart - 1;
        this.startLp += 0.15 * (s + 0.5 * Math.sin(this.phStart * TWO_PI * 3) + 0.25 * this.rand() - this.startLp);
        starter = this.startLp * starterGain;
      }

      let pump = 0;
      if (pumpGain > 0.0004) {
        this.phPump += pumpStep;
        if (this.phPump >= 1) this.phPump -= 1;
        const a = this.phPump * TWO_PI;
        pump = (Math.sin(a) + 0.5 * Math.sin(2 * a + 0.6) + 0.25 * Math.sin(3 * a)) * pumpGain;
      }

      // the air motor while the buckets travel
      let motor = 0;
      if (moveGain > 0.0004) {
        this.phMove += moveStep;
        if (this.phMove >= 1) this.phMove -= 1;
        motor = (Math.sin(this.phMove * TWO_PI) + 0.4 * Math.sin(this.phMove * TWO_PI * 2.03) + 0.5 * w) * moveGain;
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

      let y = front + whine + rush + roar + mid + crack + hiss + duct + wind + slam + starter + pump + motor + tick + extra;
      // remove any steady offset, then limit softly
      const dc = y - this.dcPrev + 0.9975 * this.dc;
      this.dcPrev = y;
      this.dc = dc;
      y = Math.tanh(dc * S.gain * 1.05);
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

registerProcessor('olympus-engine', OlympusProcessor);
