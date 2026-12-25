/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

/**
 * Sound of the V8, synthesised sample by sample on the audio thread.
 *
 * Nothing here is a recording. Each exhaust-valve opening the simulation
 * reports fires a pressure pulse, sized by the cylinder pressure at that
 * moment, into a model of that cylinder's branch of its manifold, and from
 * there into the one pipe its bank shares. The two banks are kept apart all
 * the way to their tailpipes, as on the bench, and are heard a little to
 * either side.
 *
 * That is all it takes to get the sound of a cross-plane V8. The cylinders
 * fire evenly, but each bank receives its four pulses 180, 270, 180 and 90
 * crank degrees apart, so each pipe gives two beats close together and then
 * a pause. A dead cylinder is heard as a missing beat. Induction, valve gear,
 * starter, fuel pump, fan and detonation are added on top.
 */

const TWO_PI = Math.PI * 2;
const N_CYL = 8;
/** bank of each cylinder: odd numbers on the left */
const BANK = [0, 1, 0, 1, 0, 1, 0, 1];

class V8Processor extends AudioWorkletProcessor {
  constructor() {
    super();
    const sr = sampleRate;
    this.queue = [];
    this.pulses = [];
    this.rings = [];
    this.thumps = [];
    // targets from the main thread and their smoothed values
    this.target = { rpm: 0, air: 0, load: 0, starter: 0, pump: 0, fan: 0, rate: 1, gain: 0 };
    this.now = { rpm: 0, air: 0, load: 0, starter: 0, pump: 0, fan: 0, rate: 1, gain: 0 };
    const line = (seconds) => ({ buf: new Float32Array(Math.ceil(seconds * sr) + 1), i: 0, lp: 0 });
    // one echoing branch per cylinder: those at the front of a log manifold have further to go
    this.branches = [0.0029, 0.0031, 0.0024, 0.0026, 0.0019, 0.0021, 0.0015, 0.0016].map(line);
    // each bank's pipe and silencer; the two sides are never quite alike
    this.pipes = [0.0068, 0.0063].map(line);
    this.boxes = [0.0047, 0.0051].map(line);
    this.cylIn = new Float32Array(N_CYL);
    this.tone = [
      { a: 0, b: 0, env: 0, hissLp: 0, hissHp: 0 },
      { a: 0, b: 0, env: 0, hissLp: 0, hissHp: 0 },
    ];
    this.seed = 80808;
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
    for (const set of [this.branches, this.pipes, this.boxes]) {
      for (const l of set) {
        l.buf.fill(0);
        l.lp = 0;
      }
    }
    for (const t of this.tone) t.a = t.b = t.env = t.hissLp = t.hissHp = 0;
    this.pulses.length = 0;
    this.rings.length = 0;
    this.thumps.length = 0;
    this.dcL = this.dcPrevL = this.dcR = this.dcPrevR = 0;
    this.firePhase = 0;
    this.intakeLp = this.intakeHp = 0;
    this.mechHp = this.mechPrev = 0;
    this.starterPhase = this.starterLp = 0;
    this.pumpPhase = this.pumpLp = 0;
    this.fanPhase = this.fanLp = this.fanHp = 0;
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
      const len = Math.round(sr * (0.0019 + 0.003 * (1 - load) + (ev[4] ? 0 : 0.002)));
      this.pulses.push({ c: Math.min(N_CYL - 1, Math.max(0, ev[2] | 0)), pos: -offset, len, amp: ev[3], noise: ev[4] ? 0.3 + 0.3 * load : 0.15 });
    } else if (type === 1) {
      // detonation: [1, time, cylinder, intensity]
      this.rings.push({ pos: -offset, amp: 0.45 * Math.min(1.5, ev[3]), f1: 5300 + 110 * (ev[2] - 3.5), f2: 8600 });
    } else if (type === 2) {
      // afterfire in the exhaust: [2, time, cylinder, strength]
      this.pulses.push({ c: Math.min(N_CYL - 1, Math.max(0, ev[2] | 0)), pos: -offset, len: Math.round(sr * 0.007), amp: 2.4 * ev[3], noise: 1.2 });
      this.thumps.push({ pos: -offset, amp: 0.6 * ev[3], f: 88, decay: 0.05 });
    } else if (type === 3) {
      // starter pinion engages
      this.thumps.push({ pos: -offset, amp: 0.45, f: 190, decay: 0.028 });
    } else if (type === 4) {
      // a relay closes: fuel pump or fan
      this.thumps.push({ pos: -offset, amp: 0.12, f: 1250, decay: 0.006 });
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
    const fireStep = (4 * revs) / sr; // four intake strokes a revolution
    // air can flow backwards past the throttle for a moment while cranking
    const airN = Math.min(1, Math.max(0, S.air) / 0.42);
    const intakeGain = cont * 0.34 * Math.pow(airN, 0.75);
    const intakeA = 0.05 + 0.1 * airN;
    const mechGain = cont * 0.035 * Math.min(1, S.rpm / 900) * (0.6 + 0.4 * Math.min(1, S.rpm / 6000));
    // tone: soft and woolly at idle, hard-edged under load
    const toneA = 1 - Math.exp((-TWO_PI * (340 + 2600 * S.load + 0.12 * S.rpm)) / sr);
    const starterGain = S.starter * 0.15;
    const starterStep = (Math.max(0.5, S.rpm / 60) * 132 * Math.max(rate, 0.05)) / sr;
    const pumpGain = S.pump * 0.007 * cont;
    const pumpStep = (385 * Math.max(rate, 0.05)) / sr;
    const fanGain = cont * 0.11 * S.fan * S.fan;
    const fanStep = (7 * 38 * Math.max(0.1, S.fan) * Math.max(rate, 0.05)) / sr;
    const pulses = this.pulses;
    const cylIn = this.cylIn;
    const bankOut = [0, 0];

    for (let k = 0; k < n; k++) {
      // ── exhaust pulses into their branches ──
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
      let inL = 0;
      let inR = 0;
      for (let c = 0; c < N_CYL; c++) {
        const br = this.branches[c];
        const echo = br.buf[br.i];
        br.lp += 0.45 * (echo - br.lp);
        // the open end of a branch reflects a pressure pulse upside down
        const y = cylIn[c] - 0.5 * br.lp;
        br.buf[br.i] = y;
        if (++br.i >= br.buf.length) br.i = 0;
        if (BANK[c] === 0) inL += y;
        else inR += y;
      }
      for (let b = 0; b < 2; b++) {
        // the long pipe of this bank, open at the far end, then the silencer box
        const pipe = this.pipes[b];
        const pe = pipe.buf[pipe.i];
        pipe.lp += 0.3 * (pe - pipe.lp);
        const py = (b === 0 ? inL : inR) - 0.52 * pipe.lp;
        pipe.buf[pipe.i] = py;
        if (++pipe.i >= pipe.buf.length) pipe.i = 0;
        const box = this.boxes[b];
        const be = box.buf[box.i];
        box.lp += 0.26 * (be - box.lp);
        const by = py + 0.42 * box.lp;
        box.buf[box.i] = by;
        if (++box.i >= box.buf.length) box.i = 0;
        const t = this.tone[b];
        t.a += toneA * (by - t.a);
        t.b += toneA * (t.a - t.b);
        let ex = t.b;
        // rushing gas at the tailpipe, following the pulses
        const mag = Math.abs(ex);
        t.env += (mag > t.env ? 0.02 : 0.0015) * (mag - t.env);
        t.hissLp += 0.25 * (this.rand() - t.hissLp);
        t.hissHp += 0.02 * (t.hissLp - t.hissHp);
        ex += (t.hissLp - t.hissHp) * t.env * 0.8;
        bankOut[b] = ex;
      }

      // ── induction roar, pulsing with the intake strokes ──
      this.firePhase += fireStep;
      if (this.firePhase >= 1) this.firePhase -= 1;
      this.intakeLp += intakeA * (this.rand() - this.intakeLp);
      this.intakeHp += 0.01 * (this.intakeLp - this.intakeHp);
      const intake = (this.intakeLp - this.intakeHp) * intakeGain * (0.7 + 0.3 * Math.sin(this.firePhase * TWO_PI));

      // ── valve gear: hydraulic lifters keep it quiet; a light tick, sixteen closings a cycle ──
      const tick = 1 - ((this.firePhase * 2) % 1);
      const mw = this.rand();
      this.mechHp = 0.85 * (this.mechHp + mw - this.mechPrev);
      this.mechPrev = mw;
      const mech = this.mechHp * mechGain * tick * tick * tick;

      // ── starter: pinion whine against the ring gear ──
      let starter = 0;
      if (starterGain > 0.0005) {
        this.starterPhase += starterStep;
        if (this.starterPhase >= 1) this.starterPhase -= 1;
        const saw = 2 * this.starterPhase - 1;
        this.starterLp += 0.22 * (saw + 0.5 * Math.sin(this.starterPhase * TWO_PI * 2) + 0.3 * this.rand() - this.starterLp);
        starter = this.starterLp * starterGain;
      }

      // ── fuel pump in the tank: a steady whirr ──
      let pump = 0;
      if (pumpGain > 0.0002) {
        this.pumpPhase += pumpStep;
        if (this.pumpPhase >= 1) this.pumpPhase -= 1;
        const ph = this.pumpPhase * TWO_PI;
        this.pumpLp += 0.2 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph + 0.7) + 0.3 * Math.sin(5 * ph) + 0.4 * this.rand() - this.pumpLp);
        pump = this.pumpLp * pumpGain;
      }

      // ── radiator fan: rushing air and the beat of its blades ──
      let fan = 0;
      if (fanGain > 0.0002) {
        this.fanPhase += fanStep;
        if (this.fanPhase >= 1) this.fanPhase -= 1;
        this.fanLp += 0.07 * (this.rand() - this.fanLp);
        this.fanHp += 0.004 * (this.fanLp - this.fanHp);
        const ph = this.fanPhase * TWO_PI;
        fan = fanGain * ((this.fanLp - this.fanHp) * (2.2 + 0.6 * Math.sin(ph)) + 0.09 * Math.sin(ph) + 0.04 * Math.sin(2 * ph + 1));
      }

      // ── detonation pings and low thumps ──
      let extra = 0;
      for (let j = this.rings.length - 1; j >= 0; j--) {
        const g = this.rings[j];
        if (g.pos >= 0) {
          const t = g.pos / sr;
          extra += g.amp * (Math.sin(TWO_PI * g.f1 * t) * Math.exp(-t / 0.004) + 0.6 * Math.sin(TWO_PI * g.f2 * t) * Math.exp(-t / 0.0027));
          if (t > 0.03) this.rings.splice(j, 1);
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

      const centre = intake + mech + starter + pump + fan + extra;
      // each bank's pipe is heard mostly on its own side
      let yl = (0.78 * bankOut[0] + 0.3 * bankOut[1]) * 0.8 + centre;
      let yr = (0.3 * bankOut[0] + 0.78 * bankOut[1]) * 0.8 + centre;
      // remove any steady offset, then limit softly
      const dl = yl - this.dcPrevL + 0.9975 * this.dcL;
      this.dcPrevL = yl;
      this.dcL = dl;
      const dr = yr - this.dcPrevR + 0.9975 * this.dcR;
      this.dcPrevR = yr;
      this.dcR = dr;
      yl = Math.tanh(dl * S.gain * 1.1);
      yr = Math.tanh(dr * S.gain * 1.1);
      if (yl !== yl || yr !== yr) {
        // a bad number must never get stuck in the filters: start them afresh
        this.heal();
        yl = yr = 0;
      }
      left[k] = yl;
      if (right) right[k] = yr;
    }
    return true;
  }
}

registerProcessor('v8-engine', V8Processor);
