/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

/**
 * Sound of the radial, synthesised sample by sample on the audio thread.
 *
 * Nothing here is a recording. Each exhaust-valve opening the simulation
 * reports fires a pressure pulse, sized by the cylinder pressure at that
 * moment, down that cylinder's short stack into the collector ring. There it
 * splits and runs both ways round the ring to the one outlet at the bottom,
 * and from there down the tailpipe, whose open end sends part of it back.
 *
 * The ring is what gives a radial its lope. The nine cylinders fire evenly,
 * one every 80 crank degrees, but the top cylinder's pulse has more than a
 * metre of ring to cover and the bottom two's barely a hand's width, so the
 * beats reach the outlet unevenly spaced, and each cylinder's far way round
 * arrives again a few milliseconds later. A dead cylinder is heard as a
 * missing beat.
 *
 * On top: the propeller, whose tips come close to the speed of sound at full
 * revs and rasp; the supercharger impeller's whine at ten times crank speed;
 * induction, valve gear, the starter, the booster coil's buzz and detonation.
 */

const TWO_PI = Math.PI * 2;
const N_CYL = 9;
/** speed of sound in the exhaust gas, m/s */
const C_GAS = 560;
/** collector ring radius and stack length, m (model/exhaust.ts) */
const RING_R = 0.36;
const STACK = 0.1;
/** tailpipe length, m */
const TAIL = 1.0;
/** blade tip radius, m */
const TIP_R = 1.295;
const BLADES = 2;
/** impeller turns ten times crank speed and has sixteen vanes */
const BLOWER = 10 * 16;

class RadialProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    const sr = sampleRate;
    this.queue = [];
    this.pulses = [];
    this.rings = [];
    this.thumps = [];
    // targets from the main thread and their smoothed values
    this.target = { rpm: 0, air: 0, load: 0, thrust: 0, stall: 0, starter: 0, booster: 0, rate: 1, gain: 0 };
    this.now = { rpm: 0, air: 0, load: 0, thrust: 0, stall: 0, starter: 0, booster: 0, rate: 1, gain: 0 };
    // each cylinder's two ways round the ring to the outlet at the bottom, in samples, and how much survives each
    this.taps = [];
    let longest = 0;
    for (let c = 0; c < N_CYL; c++) {
      const a = (c * TWO_PI) / N_CYL;
      const near = RING_R * Math.abs(Math.PI - a);
      const far = RING_R * TWO_PI - near;
      const ways = [near, far].map((d) => ({ delay: Math.round(((STACK + d) / C_GAS) * sr), gain: 0.5 * Math.exp(-d / 2.4) }));
      longest = Math.max(longest, ...ways.map((w) => w.delay));
      this.taps.push(ways);
    }
    this.ringLen = longest + 1;
    this.ring = Array.from({ length: N_CYL }, () => new Float32Array(this.ringLen));
    this.ringI = 0;
    // a short echo in each stack, longer for the cylinders whose stacks reach further
    this.stacks = Array.from({ length: N_CYL }, (_, c) => ({ buf: new Float32Array(Math.ceil((0.0004 + 0.00008 * Math.abs(4 - c)) * sr) + 1), i: 0, lp: 0 }));
    this.tail = { buf: new Float32Array(Math.ceil(((2 * TAIL) / C_GAS) * sr) + 1), i: 0, lp: 0 };
    this.cylIn = new Float32Array(N_CYL);
    this.seed = 98598;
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

  /** Clear every filter and echo, after which the sound rebuilds from silence. */
  heal() {
    for (const r of this.ring) r.fill(0);
    for (const l of [...this.stacks, this.tail]) {
      l.buf.fill(0);
      l.lp = 0;
    }
    this.pulses.length = 0;
    this.rings.length = 0;
    this.thumps.length = 0;
    this.lp1 = this.lp2 = this.env = this.hissLp = this.hissHp = 0;
    this.dc = this.dcPrev = 0;
    this.propPhase = this.propNoise = this.raspLp1 = this.raspLp2 = 0;
    this.firePhase = this.intakeLp = this.intakeHp = 0;
    this.mechHp = this.mechPrev = 0;
    this.blowerPhase = this.blowerWobble = 0;
    this.starterPhase = this.starterLp = 0;
    this.buzzPhase = this.buzzLp = 0;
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
    const sr = sampleRate;
    const type = ev[0];
    if (type === 0) {
      // exhaust valve opens: [0, time, cylinder, amplitude, fired]
      const load = this.now.load;
      const len = Math.round(sr * (0.0026 + 0.0036 * (1 - load) + (ev[4] ? 0 : 0.002)));
      this.pulses.push({ c: ev[2] | 0, pos: -offset, len, amp: ev[3], noise: ev[4] ? 0.4 + 0.3 * load : 0.15 });
    } else if (type === 1) {
      // detonation: [1, time, cylinder, intensity]
      this.rings.push({ pos: -offset, amp: 0.45 * Math.min(1.5, ev[3]), f1: 3600 + 140 * (ev[2] - 4), f2: 6100, d1: 0.0045, d2: 0.003, end: 0.03 });
    } else if (type === 2) {
      // afterfire in the collector: [2, time, cylinder, strength]
      this.pulses.push({ c: ev[2] | 0, pos: -offset, len: Math.round(sr * 0.008), amp: 2.4 * ev[3], noise: 1.3 });
      this.thumps.push({ pos: -offset, amp: 0.75 * ev[3], f: 80, decay: 0.055 });
    } else if (type === 3) {
      // the starter's jaw meets the crankshaft's
      this.thumps.push({ pos: -offset, amp: 0.55, f: 140, decay: 0.035 });
    } else if (type === 4) {
      // hydraulic lock: the piston comes up against oil and everything stops dead
      this.thumps.push({ pos: -offset, amp: 1.1, f: 55, decay: 0.09 });
      this.thumps.push({ pos: -offset, amp: 0.4, f: 210, decay: 0.025 });
    } else if (type === 5) {
      // a rod buckles: a heavy clank with a ring to it
      this.thumps.push({ pos: -offset, amp: 0.9, f: 70, decay: 0.07 });
      this.rings.push({ pos: -offset, amp: 0.6, f1: 1250, f2: 2730, d1: 0.04, d2: 0.02, end: 0.25 });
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
    const smooth = 1 - Math.exp(-n / (0.03 * sr));
    for (const k in S) S[k] += (T[k] - S[k]) * smooth;

    const rate = Math.max(0, S.rate);
    const revs = (S.rpm / 60) * rate; // rev/s as heard
    const cont = rate >= 1 ? 1 : Math.sqrt(rate); // steady sounds fade in slow motion
    const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

    // propeller: the tips' speed decides almost everything
    const tip = (S.rpm / 60) * TWO_PI * TIP_R;
    const tipN = Math.min(1.25, tip / 265);
    const mach = tip / 340;
    const thrustN = Math.min(1.2, Math.abs(S.thrust) / 8000);
    const propTone = cont * 0.3 * Math.pow(tipN, 2.6) * (0.25 + 0.75 * thrustN);
    const propHiss = cont * 0.2 * Math.pow(tipN, 3) * (0.25 + 0.9 * S.stall + 0.3 * thrustN);
    // near the speed of sound the blade sheds a shock each time it passes: a hard rasp
    const transonic = clamp01((mach - 0.7) / 0.22);
    const raspGain = cont * 0.2 * transonic * Math.sqrt(transonic);
    const raspA = 1 - Math.exp((-TWO_PI * (500 + 5500 * transonic)) / sr);
    const propStep = (BLADES * revs) / sr;

    const fireStep = (N_CYL * 0.5 * revs) / sr;
    // the impeller evens out the induction pulses before they reach the carburettor
    const intakeGain = cont * 0.24 * Math.pow(clamp01(Math.max(0, S.air) / 0.34), 0.8);
    const mechGain = cont * 0.045 * Math.min(1, S.rpm / 900);
    const toneA = 1 - Math.exp((-TWO_PI * (330 + 2300 * S.load)) / sr);
    const blowerStep = (BLOWER * revs) / sr;
    const blowerGain = cont * 0.022 * Math.pow(Math.min(1.1, S.rpm / 2300), 2) * (0.4 + 0.6 * S.load);
    const starterGain = S.starter * 0.15;
    const starterStep = (Math.max(0.25, S.rpm / 60) * 150 * Math.max(rate, 0.05)) / sr;
    const buzzGain = S.booster * 0.045 * cont;
    const buzzStep = (172 * Math.max(rate, 0.05)) / sr;

    const pulses = this.pulses;
    const cylIn = this.cylIn;
    const ringLen = this.ringLen;

    for (let k = 0; k < n; k++) {
      // ── exhaust pulses into their stacks ──
      cylIn.fill(0);
      for (let j = pulses.length - 1; j >= 0; j--) {
        const p = pulses[j];
        if (p.pos >= 0) {
          const x = p.pos / p.len;
          const fall = (1 - x) * (1 - x);
          cylIn[p.c] += p.amp * (Math.sin(Math.PI * Math.sqrt(x)) * fall * 1.7 + p.noise * this.rand() * fall * x * 4);
        }
        if (++p.pos >= p.len) pulses.splice(j, 1);
      }
      // ── down each stack, both ways round the ring, to the outlet ──
      const wi = this.ringI;
      let outlet = 0;
      for (let c = 0; c < N_CYL; c++) {
        const st = this.stacks[c];
        const echo = st.buf[st.i];
        st.lp += 0.5 * (echo - st.lp);
        const y = cylIn[c] + 0.3 * st.lp;
        st.buf[st.i] = y;
        if (++st.i >= st.buf.length) st.i = 0;
        const line = this.ring[c];
        line[wi] = y;
        const ways = this.taps[c];
        let ri = wi - ways[0].delay;
        if (ri < 0) ri += ringLen;
        outlet += ways[0].gain * line[ri];
        ri = wi - ways[1].delay;
        if (ri < 0) ri += ringLen;
        outlet += ways[1].gain * line[ri];
      }
      if (++this.ringI >= ringLen) this.ringI = 0;
      // ── the tailpipe: its open end reflects each pulse back upside down ──
      const tl = this.tail;
      const tEcho = tl.buf[tl.i];
      tl.lp += 0.35 * (tEcho - tl.lp);
      const ty = outlet - 0.55 * tl.lp;
      tl.buf[tl.i] = ty;
      if (++tl.i >= tl.buf.length) tl.i = 0;
      // tone: dull and deep at idle, harder under load
      this.lp1 += toneA * (ty - this.lp1);
      this.lp2 += toneA * (this.lp1 - this.lp2);
      let exhaust = this.lp2;
      // rushing gas at the tailpipe, following the pulses
      const mag = Math.abs(exhaust);
      this.env += (mag > this.env ? 0.02 : 0.0015) * (mag - this.env);
      const w = this.rand();
      this.hissLp += 0.25 * (w - this.hissLp);
      this.hissHp += 0.02 * (this.hissLp - this.hissHp);
      exhaust += (this.hissLp - this.hissHp) * this.env * 0.9;

      // ── propeller: blade-passing tone, broadband rush, and the rasp of fast tips ──
      this.propPhase += propStep;
      if (this.propPhase >= 1) this.propPhase -= 1;
      const ph = this.propPhase * TWO_PI;
      const tone = Math.sin(ph) + 0.55 * Math.sin(2 * ph + 0.4) + 0.32 * Math.sin(3 * ph + 1.1) + 0.2 * Math.sin(4 * ph + 0.2) + 0.12 * Math.sin(5 * ph + 2.0) + 0.08 * Math.sin(6 * ph);
      this.propNoise += 0.09 * (this.rand() - this.propNoise);
      let prop = tone * propTone + this.propNoise * propHiss * (1 + 0.4 * Math.sin(ph));
      if (raspGain > 0.0005) {
        // a sawtooth: a sudden jump once per blade, then a slow fall, softened by the air in between
        const saw = 1 - 2 * this.propPhase + 0.15 * this.rand();
        this.raspLp1 += raspA * (saw - this.raspLp1);
        this.raspLp2 += raspA * (this.raspLp1 - this.raspLp2);
        prop += this.raspLp2 * raspGain;
      }

      // ── induction roar, pulsing a little with the intake strokes ──
      this.firePhase += fireStep;
      if (this.firePhase >= 1) this.firePhase -= 1;
      this.intakeLp += 0.11 * (this.rand() - this.intakeLp);
      this.intakeHp += 0.012 * (this.intakeLp - this.intakeHp);
      const intake = (this.intakeLp - this.intakeHp) * intakeGain * (0.8 + 0.2 * Math.sin(this.firePhase * TWO_PI));

      // ── valve gear: eighteen rockers, nine closings a turn ──
      const tick = 1 - ((this.firePhase * 2) % 1);
      const mw = this.rand();
      this.mechHp = 0.85 * (this.mechHp + mw - this.mechPrev);
      this.mechPrev = mw;
      const mech = this.mechHp * mechGain * tick * tick * tick;

      // ── supercharger: the impeller's vanes whine past the diffuser ──
      let blower = 0;
      if (blowerGain > 0.0002) {
        this.blowerPhase += blowerStep;
        if (this.blowerPhase >= 1) this.blowerPhase -= 1;
        this.blowerWobble += 0.002 * (this.rand() - this.blowerWobble);
        const bp = this.blowerPhase * TWO_PI;
        blower = (Math.sin(bp) + 0.3 * Math.sin(2 * bp)) * blowerGain * (1 + 6 * this.blowerWobble);
      }

      // ── starter: motor and reduction gears straining at the crankshaft ──
      let starter = 0;
      if (starterGain > 0.0005) {
        this.starterPhase += starterStep;
        if (this.starterPhase >= 1) this.starterPhase -= 1;
        const saw = 2 * this.starterPhase - 1;
        this.starterLp += 0.22 * (saw + 0.5 * Math.sin(this.starterPhase * TWO_PI * 3) + 0.3 * this.rand() - this.starterLp);
        starter = this.starterLp * starterGain;
      }

      // ── booster coil: its vibrator chattering on the firewall ──
      let buzz = 0;
      if (buzzGain > 0.0005) {
        this.buzzPhase += buzzStep;
        if (this.buzzPhase >= 1) this.buzzPhase -= 1;
        const sq = this.buzzPhase < 0.42 ? 1 : -0.7;
        this.buzzLp += 0.35 * (sq + 0.2 * this.rand() - this.buzzLp);
        buzz = this.buzzLp * buzzGain;
      }

      // ── detonation pings, clanks and thumps ──
      let extra = 0;
      for (let j = this.rings.length - 1; j >= 0; j--) {
        const g = this.rings[j];
        if (g.pos >= 0) {
          const t = g.pos / sr;
          extra += g.amp * (Math.sin(TWO_PI * g.f1 * t) * Math.exp(-t / g.d1) + 0.6 * Math.sin(TWO_PI * g.f2 * t) * Math.exp(-t / g.d2));
          if (t > g.end) this.rings.splice(j, 1);
        }
        g.pos++;
      }
      for (let j = this.thumps.length - 1; j >= 0; j--) {
        const g = this.thumps[j];
        if (g.pos >= 0) {
          const t = g.pos / sr;
          extra += g.amp * Math.sin(TWO_PI * g.f * t) * Math.exp(-t / g.decay);
          if (t > g.decay * 6) this.thumps.splice(j, 1);
        }
        g.pos++;
      }

      let y = exhaust * 0.6 + prop + intake + mech + blower + starter + buzz + extra;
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

registerProcessor('radial-engine', RadialProcessor);
