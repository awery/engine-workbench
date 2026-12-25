/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

/**
 * Sound of the rocket engine, synthesised sample by sample on the audio thread.
 *
 * Nothing here is a recording. A rocket's noise is almost all jet: gas leaving
 * at three kilometres a second tears into the air round it, a roar with no
 * pitch at all, deepest and loudest of any engine. Over it comes the crackle,
 * the sharp snapping that large rocket jets make where their shocks steepen.
 * In thin air both fade, leaving only the rumble the stand carries. Under the
 * roar the turbopump whines at its blade-passing tones and the gas generator
 * rasps out of its duct; the start is valves, the hiss of helium and the boil
 * of oxygen; a chamber in trouble chugs, or screams.
 */

const TWO_PI = Math.PI * 2;
/** turbopump revolutions per second at 100 % */
const FULL_SPEED = 500;

class RocketProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.thumps = [];
    this.bursts = [];
    // targets from the main thread and their smoothed values
    const zero = { jet: 0, air: 1, n: 0, gg: 0, pour: 0, chug: 0, scream: 0, sep: 0, helium: 0, chill: 0, fire: 0, rate: 1, gain: 0 };
    this.target = { ...zero };
    this.now = { ...zero };
    this.seed = 90210;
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
    this.ph1 = this.ph2 = this.ph3 = this.phChug = this.phScream = 0;
    this.drift = 0;
    this.r1 = this.r2 = this.r3 = this.sub = 0;
    this.gust = 0;
    this.crack = 0;
    this.crackLp = 0;
    this.g1 = this.g2 = 0;
    this.h1 = this.h2 = 0;
    this.c1 = 0;
    this.p1 = this.p2 = 0;
    this.f1 = this.f2 = 0;
    this.wag = 0;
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
    const k = Math.min(1, Math.max(0, ev[2] ?? 1));
    if (type === 0) {
      // a valve: the clack of the actuator, a little duller closing than opening. [0, time, open]
      this.thumps.push({ pos: -offset, amp: 0.16, f: k > 0.5 ? 260 : 190, decay: 0.018 });
      this.thumps.push({ pos: -offset, amp: 0.1, f: 1100, decay: 0.006 });
    } else if (type === 1) {
      // light-up: a deep thump, a slam if the chamber was full of unburned propellant. [1, time, hardness]
      this.thumps.push({ pos: -offset, amp: 0.55 + 0.9 * k, f: 34 - 10 * k, decay: 0.18 + 0.12 * k });
      this.bursts.push({ pos: -offset, amp: 0.45 + 1.3 * k, attack: 0.004 + 0.02 * (1 - k), decay: 0.25 + 0.2 * k, tone: 0.04 + 0.1 * k, lp: 0 });
    } else if (type === 2) {
      // the gas generator lights: a muffled pop inside the turbine
      this.thumps.push({ pos: -offset, amp: 0.3, f: 70, decay: 0.07 });
      this.bursts.push({ pos: -offset, amp: 0.25, attack: 0.005, decay: 0.12, tone: 0.07, lp: 0 });
    } else if (type === 3) {
      // the flame goes out: a soft puff
      this.bursts.push({ pos: -offset, amp: 0.3, attack: 0.01, decay: 0.3, tone: 0.03, lp: 0 });
    } else if (type === 4) {
      // cutoff: every valve slams at once
      this.thumps.push({ pos: -offset, amp: 0.35, f: 160, decay: 0.03 });
      this.thumps.push({ pos: -offset - Math.round(0.012 * sampleRate), amp: 0.3, f: 210, decay: 0.025 });
    } else if (type === 5) {
      // something gives: a sharp crack and a roar of escaping gas
      this.thumps.push({ pos: -offset, amp: 1.2, f: 45, decay: 0.12 });
      this.bursts.push({ pos: -offset, amp: 1.4, attack: 0.001, decay: 0.5, tone: 0.2, lp: 0 });
    } else if (type === 6) {
      // the engine destroys itself
      this.thumps.push({ pos: -offset, amp: 1.6, f: 28, decay: 0.4 });
      this.bursts.push({ pos: -offset, amp: 1.8, attack: 0.002, decay: 1.2, tone: 0.12, lp: 0 });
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
    const smooth = 1 - Math.exp(-n / (0.035 * sr));
    for (const k in S) S[k] += (T[k] - S[k]) * smooth;

    const rate = Math.min(4, Math.max(0, S.rate));
    const cont = rate >= 1 ? 1 : Math.sqrt(rate); // steady sounds fade in slow motion
    const clip = (x, hi = 1) => Math.min(hi, Math.max(0, x));
    const jet = clip(S.jet, 1.2);
    const air = clip(S.air);
    const speed = clip(S.n, 1.2);
    const gg = clip(S.gg, 1.2);
    const chug = clip(S.chug);
    const scream = clip(S.scream);

    // ── the jet: thin air carries less of it, and higher pitched noise least of all ──
    const carry = 0.18 + 0.82 * Math.sqrt(air);
    const roarGain = cont * 0.9 * Math.pow(jet, 0.7) * carry;
    const roarA = 1 - Math.exp((-TWO_PI * (110 + 650 * jet * air)) / sr);
    const subA = 1 - Math.exp((-TWO_PI * 45) / sr);
    const gustA = 1 - Math.exp((-TWO_PI * 5 * Math.max(0.05, rate)) / sr);
    const crackRate = jet > 0.15 ? 0.0028 * jet * air * Math.max(0.05, rate) : 0;
    // ── oxygen and fuel pouring through without burning: a heavy splash ──
    const pourGain = cont * 0.2 * clip(S.pour) * (0.3 + 0.7 * air);
    // ── the gas generator's duct: a coarse rasp ──
    const ggGain = cont * 0.16 * gg * carry;
    const ggA = 1 - Math.exp((-TWO_PI * (420 + 900 * gg)) / sr);
    // ── the turbopump: impeller and inducer blade tones ──
    const shaft = speed * FULL_SPEED * Math.max(rate, 0.05);
    const whineGain = cont * 0.035 * Math.min(1, speed * 3) * (0.4 + 0.6 * speed);
    const step1 = (shaft * 7) / sr;
    const step2 = (shaft * 6) / sr;
    const step3 = (shaft * 3) / sr;
    // ── helium, nitrogen and boiling oxygen ──
    const hissGain = cont * 0.08 * clip(S.helium, 1.4);
    const chillGain = cont * 0.06 * clip(S.chill);
    // ── rough running: the chug buzzes at about a hundred hertz, the scream at a few kilohertz ──
    const chugStep = (110 * Math.max(rate, 0.05)) / sr;
    const screamStep = (3400 * Math.max(rate, 0.05)) / sr;
    const sepGain = clip(S.sep);
    const fireGain = cont * 0.3 * clip(S.fire);
    const fireA = 1 - Math.exp((-TWO_PI * 260) / sr);

    for (let k = 0; k < n; k++) {
      const w = this.rand();

      // roar: low noise, in two poles, swelling and sagging with the turbulence, with a sub-bass beneath
      this.gust += gustA * (this.rand() - this.gust);
      this.r1 += roarA * (w - this.r1);
      this.r2 += roarA * (this.r1 - this.r2);
      this.r3 += roarA * (this.r2 - this.r3);
      this.sub += subA * (this.r3 - this.sub);
      // a separated nozzle wags, and the roar wavers with it
      this.wag += 0.0005 * (this.rand() - this.wag);
      // the chug beats the whole flame
      this.phChug += chugStep;
      if (this.phChug >= 1) this.phChug -= 1;
      const beat = 1 + chug * 0.8 * Math.sin(this.phChug * TWO_PI) + sepGain * 6 * this.wag;
      let roar = (this.r3 * 3 + this.sub * 7) * roarGain * (1 + 1.8 * this.gust) * beat;

      // crackle: sudden steep spikes, each a sharp click
      if (crackRate > 0 && this.rand() > 1 - crackRate) this.crack = (0.6 + 0.4 * Math.abs(this.rand())) * (this.rand() > 0 ? 1 : -1);
      const crackHp = this.crack - this.crackLp;
      this.crackLp += 0.5 * (this.crack - this.crackLp);
      this.crack *= 0.86;
      roar += crackHp * 0.9 * jet * air * cont;

      // propellant pouring through
      this.p1 += 0.05 * (w - this.p1);
      this.p2 += 0.05 * (this.p1 - this.p2);
      const pour = this.p2 * 6 * pourGain * (1 + 2 * this.gust);

      // the gas generator
      this.g1 += ggA * (w - this.g1);
      this.g2 += ggA * (this.g1 - this.g2);
      const ggRasp = (this.g1 - this.g2) * 2.5 * ggGain * (1 + 0.6 * Math.sin(this.ph3 * TWO_PI));

      // turbopump whine, with a shaft's slight unsteadiness
      this.drift += 0.0004 * (this.rand() - this.drift);
      const wob = 1 + 2 * this.drift;
      this.ph1 += step1 * wob;
      if (this.ph1 >= 1) this.ph1 -= 1;
      this.ph2 += step2 * wob;
      if (this.ph2 >= 1) this.ph2 -= 1;
      this.ph3 += step3 * wob;
      if (this.ph3 >= 1) this.ph3 -= 1;
      const whine = (Math.sin(this.ph1 * TWO_PI) + 0.6 * Math.sin(this.ph2 * TWO_PI) + 0.35 * Math.sin(this.ph3 * TWO_PI)) * whineGain;

      // hiss: white noise with its low end taken out
      this.h1 += 0.3 * (w - this.h1);
      const hiss = (w - this.h1) * hissGain;
      this.h2 += 0.08 * (w - this.h2);
      // oxygen boiling: a lower, bubbling hiss
      this.c1 += 0.6 * ((this.rand() > 0.93 ? this.rand() : 0) - this.c1);
      const boil = ((this.h2 - this.h1 * 0.5) * 1.2 + this.c1 * 0.5) * chillGain;

      // combustion instability: a hard tone, wavering, very loud
      let scr = 0;
      if (scream > 0.002) {
        this.phScream += screamStep * (1 + 0.04 * this.drift);
        if (this.phScream >= 1) this.phScream -= 1;
        const s = Math.sin(this.phScream * TWO_PI);
        scr = (s + 0.4 * Math.sign(s)) * scream * 0.5 * cont;
      }

      // fire round the engine
      this.f1 += fireA * (w - this.f1);
      this.f2 += 0.004 * (this.rand() - this.f2);
      const fire = this.f1 * 3 * fireGain * (1 + 3 * Math.abs(this.f2));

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

      let y = roar + pour + ggRasp + whine + hiss + boil + scr + fire + extra;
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

registerProcessor('rocket-engine', RocketProcessor);
