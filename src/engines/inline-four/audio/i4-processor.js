/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

/**
 * Sound of the turbocharged inline four, synthesised sample by sample on the
 * audio thread.
 *
 * As for the V8, nothing here is a recording. Each exhaust-valve opening the
 * simulation reports fires a pressure pulse into that cylinder's branch of a
 * four-into-one manifold. The four branches meet in front of the turbine, and
 * the turbine is what sets this engine's voice: the pulses spend much of their
 * energy turning it, and what passes through comes out rounded off. Only the
 * share of the gas that the wastegate lets round the turbine keeps its edge.
 * After that come the down pipe, the catalyst, the silencers and the tailpipe.
 * The cylinders fire evenly, one every half turn, so the note is a smooth,
 * busy hum at twice the crankshaft frequency.
 *
 * On top of that: the compressor's whistle, which rises with the shaft speed
 * and grows with the air it pushes; the hiss of the diverter valve venting the
 * charge back to the intake when the throttle shuts; the beat of a surging
 * compressor; the rush of gas through an open wastegate; the tick of the
 * direct injectors and their high-pressure pump; detonation, afterfire, the
 * starter, the fuel pump, the radiator fan, and a gear crunched in without the
 * clutch.
 */

const TWO_PI = Math.PI * 2;
const N_CYL = 4;

class InlineFourProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    const sr = sampleRate;
    this.queue = [];
    this.pulses = [];
    this.rings = [];
    this.thumps = [];
    this.bursts = [];
    this.grinds = [];
    // targets from the main thread and their smoothed values
    const zero = () => ({ rpm: 0, air: 0, load: 0, starter: 0, pump: 0, fan: 0, turbo: 0, cflow: 0, pr: 1, recirc: 0, wg: 0, tflow: 0, rail: 0, running: 0, rate: 1, gain: 0 });
    this.target = zero();
    this.now = zero();
    const line = (seconds) => ({ buf: new Float32Array(Math.ceil(seconds * sr) + 1), i: 0, lp: 0 });
    // the four branches of the header are nearly alike: a tuned four-into-one
    this.branches = [0.0023, 0.0021, 0.0022, 0.0024].map(line);
    this.downpipe = line(0.0041);
    this.box = line(0.0057);
    this.tail = line(0.0033);
    this.cylIn = new Float32Array(N_CYL);
    this.seed = 41414;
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
    for (const l of [...this.branches, this.downpipe, this.box, this.tail]) {
      l.buf.fill(0);
      l.lp = 0;
    }
    this.pulses.length = 0;
    this.rings.length = 0;
    this.thumps.length = 0;
    this.bursts.length = 0;
    this.grinds.length = 0;
    this.turbA = this.turbB = 0;
    this.toneA = this.toneB = this.env = this.hissLp = this.hissHp = 0;
    this.whooshLp = this.whooshHp = 0;
    this.gateLp = this.gateHp = 0;
    this.dcL = this.dcPrevL = this.dcR = this.dcPrevR = 0;
    this.firePhase = 0;
    this.intakeLp = this.intakeHp = 0;
    this.tickHp = this.tickPrev = 0;
    this.whistlePhase = this.whistlePhase2 = this.wobble = 0;
    this.ventLp = this.ventHp = 0;
    this.starterPhase = this.starterLp = 0;
    this.pumpPhase = this.pumpLp = 0;
    this.fanPhase = this.fanLp = this.fanHp = 0;
    for (const k in this.now) if (!Number.isFinite(this.now[k])) this.now[k] = 0;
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
    const cyl = Math.min(N_CYL - 1, Math.max(0, ev[2] | 0));
    if (type === 0) {
      // exhaust valve opens: [0, time, cylinder, amplitude, fired]
      const load = this.now.load;
      const len = Math.round(sr * (0.0021 + 0.0028 * (1 - load) + (ev[4] ? 0 : 0.002)));
      this.pulses.push({ c: cyl, pos: -offset, len, amp: Number(ev[3]) || 0, noise: ev[4] ? 0.25 + 0.25 * load : 0.12 });
    } else if (type === 1) {
      // detonation: [1, time, cylinder, intensity]; an 84 mm bore rings at about 6.3 kHz
      this.rings.push({ pos: -offset, amp: 0.4 * Math.min(1.5, Math.max(0, Number(ev[3]) || 0)), f1: 6300 + 90 * (cyl - 1.5), f2: 10400 });
    } else if (type === 2) {
      // afterfire in the manifold, heard through the turbine: [2, time, cylinder, strength]
      const s = Math.min(1.5, Math.max(0, Number(ev[3]) || 0));
      this.pulses.push({ c: cyl, pos: -offset, len: Math.round(sr * 0.008), amp: 2.6 * s, noise: 1.2 });
      this.thumps.push({ pos: -offset, amp: 0.5 * s, f: 96, decay: 0.045 });
    } else if (type === 3) {
      // starter pinion engages
      this.thumps.push({ pos: -offset, amp: 0.4, f: 210, decay: 0.026 });
    } else if (type === 4) {
      // a relay closes: fuel pump or fan
      this.thumps.push({ pos: -offset, amp: 0.11, f: 1300, decay: 0.006 });
    } else if (type === 5) {
      // one beat of compressor surge: [5, time, level]. The charge pushes back out
      // through the wheel with a chuff, and the shaft stumbles
      const level = Math.min(1, Math.max(0, Number(ev[2]) || 0));
      this.bursts.push({ pos: -offset, amp: 0.25 + 0.45 * level, decay: 0.022, lp: 0, hp: 0 });
      this.thumps.push({ pos: -offset, amp: 0.18 + 0.25 * level, f: 135, decay: 0.03 });
    } else if (type === 6) {
      // a gear crunched in while the clutch still drives: the dog teeth skate over each other
      this.grinds.push({ pos: -offset, len: Math.round(sr * 0.34), phase: 0, lp: 0 });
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
    const pitch = Math.max(0.05, Math.min(rate, 1)); // rotating parts sound slower in slow motion
    const revs = (Math.max(0, S.rpm) / 60) * rate; // rev/s as heard
    const cont = rate >= 1 ? 1 : Math.sqrt(rate); // steady sounds fade in slow motion
    const load = Math.min(1, Math.max(0, S.load));
    const fireStep = (2 * revs) / sr; // two intake strokes a revolution

    // the turbine: gas through it comes out rounded off; gas round it through the wastegate keeps its edge
    const tflow = Math.max(0, S.tflow);
    const wg = Math.max(0, S.wg);
    const bypass = Math.min(1, wg / (wg + tflow + 1e-3));
    const turbA = 1 - Math.exp((-TWO_PI * (420 + 900 * load + 0.12 * S.rpm)) / sr);
    const turbGain = 0.5 * (1 - bypass);
    const gateGain = 0.6 * bypass;
    // the turbine's own rush, and the gas through the wastegate
    const whooshGain = cont * 0.16 * Math.min(1, tflow / 0.15) * Math.min(1, S.turbo / 150000);
    const gateRush = cont * 0.12 * Math.min(1, wg / 0.08);
    // tone at the tailpipe: soft at idle, firmer under load, but never as hard as an open pipe
    const toneA = 1 - Math.exp((-TWO_PI * (300 + 1500 * load + 0.1 * S.rpm)) / sr);

    // induction: the compressor and the air box sit between the throttle and the world
    const airN = Math.min(1, Math.max(0, S.air) / 0.17);
    const intakeGain = cont * 0.2 * Math.pow(airN, 0.75);
    const intakeA = 0.05 + 0.12 * airN;

    // compressor whistle: rises with the shaft, louder the more air and pressure it makes
    const turboN = Math.min(1.25, Math.max(0, S.turbo) / 180000);
    const flowN = Math.min(1, Math.max(0, S.cflow) / 0.12);
    const prN = Math.min(1, Math.max(0, S.pr - 1) / 1.2);
    const whistleGain = cont * 0.075 * Math.pow(turboN, 1.5) * (0.25 + 0.75 * flowN) * (0.35 + 0.65 * prN);
    const whistleF = Math.min(0.42 * sr, (900 + 0.034 * Math.max(0, S.turbo)) * pitch);
    const whistleStep = whistleF / sr;

    // the diverter valve venting the charge back to the compressor inlet
    const ventGain = cont * 0.55 * Math.sqrt(Math.min(1, Math.max(0, S.recirc) / 0.06));
    const ventA = 1 - Math.exp((-TWO_PI * 3600) / sr);
    const ventB = 1 - Math.exp((-TWO_PI * 900) / sr);

    // direct injection: the injectors and the high-pressure pump tick, two to a revolution
    const tickGain = cont * 0.045 * Math.min(1, Math.max(0, S.rail) / 5e6) * Math.min(1, S.running) * Math.min(1, S.rpm / 500);

    const starterGain = S.starter * 0.14;
    const starterStep = (Math.max(0.5, S.rpm / 60) * 118 * Math.max(rate, 0.05)) / sr;
    const pumpGain = S.pump * 0.007 * cont;
    const pumpStep = (410 * Math.max(rate, 0.05)) / sr;
    const fanGain = cont * 0.1 * S.fan * S.fan;
    const fanStep = (7 * 40 * Math.max(0.1, S.fan) * Math.max(rate, 0.05)) / sr;
    const grindStep = (Math.max(8, S.rpm / 60) * 21 * pitch) / sr;
    const pulses = this.pulses;
    const cylIn = this.cylIn;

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
      let collector = 0;
      for (let c = 0; c < N_CYL; c++) {
        const br = this.branches[c];
        const echo = br.buf[br.i];
        br.lp += 0.45 * (echo - br.lp);
        // where the branches meet, a pulse is partly reflected back upside down
        const y = cylIn[c] - 0.35 * br.lp;
        br.buf[br.i] = y;
        if (++br.i >= br.buf.length) br.i = 0;
        collector += y;
      }

      // ── the turbine and the wastegate ──
      this.turbA += turbA * (collector - this.turbA);
      this.turbB += turbA * (this.turbA - this.turbB);
      this.whooshLp += 0.35 * (this.rand() - this.whooshLp);
      this.whooshHp += 0.05 * (this.whooshLp - this.whooshHp);
      this.gateLp += 0.12 * (this.rand() - this.gateLp);
      this.gateHp += 0.008 * (this.gateLp - this.gateHp);
      const turbineOut =
        this.turbB * turbGain +
        collector * gateGain +
        (this.whooshLp - this.whooshHp) * whooshGain +
        (this.gateLp - this.gateHp) * gateRush * (1 + Math.min(1, Math.abs(collector)));

      // ── down pipe (open into the catalyst), the silencer box, the tailpipe ──
      const dp = this.downpipe;
      const de = dp.buf[dp.i];
      dp.lp += 0.3 * (de - dp.lp);
      const dy = turbineOut - 0.4 * dp.lp;
      dp.buf[dp.i] = dy;
      if (++dp.i >= dp.buf.length) dp.i = 0;
      const box = this.box;
      const be = box.buf[box.i];
      box.lp += 0.24 * (be - box.lp);
      const by = dy + 0.45 * box.lp;
      box.buf[box.i] = by;
      if (++box.i >= box.buf.length) box.i = 0;
      const tp = this.tail;
      const te = tp.buf[tp.i];
      tp.lp += 0.3 * (te - tp.lp);
      const ty = by - 0.4 * tp.lp;
      tp.buf[tp.i] = ty;
      if (++tp.i >= tp.buf.length) tp.i = 0;
      this.toneA += toneA * (ty - this.toneA);
      this.toneB += toneA * (this.toneA - this.toneB);
      let ex = this.toneB;
      // rushing gas at the tailpipe, following the pulses
      const mag = Math.abs(ex);
      this.env += (mag > this.env ? 0.02 : 0.0015) * (mag - this.env);
      this.hissLp += 0.25 * (this.rand() - this.hissLp);
      this.hissHp += 0.02 * (this.hissLp - this.hissHp);
      ex += (this.hissLp - this.hissHp) * this.env * 0.6;

      // ── induction, pulsing with the intake strokes ──
      this.firePhase += fireStep;
      if (this.firePhase >= 1) this.firePhase -= 1;
      this.intakeLp += intakeA * (this.rand() - this.intakeLp);
      this.intakeHp += 0.01 * (this.intakeLp - this.intakeHp);
      const intake = (this.intakeLp - this.intakeHp) * intakeGain * (0.75 + 0.25 * Math.sin(this.firePhase * TWO_PI));

      // ── injector tick: a sharp click as each injection starts ──
      let tick = 0;
      if (tickGain > 1e-4) {
        const e = 1 - this.firePhase;
        const w = this.rand();
        this.tickHp = 0.7 * (this.tickHp + w - this.tickPrev);
        this.tickPrev = w;
        const env = e * e;
        tick = this.tickHp * tickGain * env * env * env * env;
      }

      // ── compressor whistle, wavering a little with the flow ──
      let whistle = 0;
      if (whistleGain > 1e-4) {
        this.wobble += 0.0008 * (this.rand() - this.wobble);
        this.whistlePhase += whistleStep * (1 + 0.6 * this.wobble);
        if (this.whistlePhase >= 1) this.whistlePhase -= 1;
        this.whistlePhase2 += whistleStep * 1.5 * (1 + 0.6 * this.wobble);
        if (this.whistlePhase2 >= 1) this.whistlePhase2 -= 1;
        whistle = whistleGain * (Math.sin(this.whistlePhase * TWO_PI) + 0.25 * Math.sin(this.whistlePhase2 * TWO_PI));
      }

      // ── diverter valve: the charge rushing back round the compressor ──
      let vent = 0;
      if (ventGain > 1e-4) {
        this.ventLp += ventA * (this.rand() - this.ventLp);
        this.ventHp += ventB * (this.ventLp - this.ventHp);
        vent = (this.ventLp - this.ventHp) * ventGain;
      }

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

      // ── detonation pings, surge chuffs, gear crunch and low thumps ──
      let extra = 0;
      for (let j = this.rings.length - 1; j >= 0; j--) {
        const g = this.rings[j];
        if (g.pos >= 0) {
          const t = g.pos / sr;
          extra += g.amp * (Math.sin(TWO_PI * g.f1 * t) * Math.exp(-t / 0.0035) + 0.5 * Math.sin(TWO_PI * g.f2 * t) * Math.exp(-t / 0.0024));
          if (t > 0.03) this.rings.splice(j, 1);
        }
        g.pos++;
      }
      for (let j = this.bursts.length - 1; j >= 0; j--) {
        const b = this.bursts[j];
        if (b.pos >= 0) {
          const t = b.pos / sr;
          b.lp += 0.3 * (this.rand() - b.lp);
          b.hp += 0.06 * (b.lp - b.hp);
          const env = Math.min(1, t / 0.002) * Math.exp(-t / b.decay);
          extra += b.amp * (b.lp - b.hp) * 2.2 * env;
          if (t > b.decay * 6) this.bursts.splice(j, 1);
        }
        b.pos++;
      }
      for (let j = this.grinds.length - 1; j >= 0; j--) {
        const g = this.grinds[j];
        if (g.pos >= 0) {
          const x = g.pos / g.len;
          g.phase += grindStep * (1 + 0.15 * this.rand());
          if (g.phase >= 1) g.phase -= Math.floor(g.phase);
          // teeth striking: a rasping sawtooth, roughened by noise, chattering as the dogs bounce
          g.lp += 0.5 * (2 * g.phase - 1 + 0.8 * this.rand() - g.lp);
          const chatter = 0.55 + 0.45 * Math.sin(TWO_PI * 38 * (g.pos / sr));
          const env = Math.min(1, x / 0.03) * (1 - x) * (1 - x);
          extra += 0.3 * g.lp * chatter * env;
        }
        if (++g.pos >= g.len) this.grinds.splice(j, 1);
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

      // one tailpipe, heard in the middle; the turbocharger and the intake a little to the left of it
      const centre = ex * 0.9 + tick + starter + pump + fan + extra;
      const side = intake + whistle + vent;
      let yl = centre + 0.62 * side;
      let yr = centre + 0.42 * side;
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

registerProcessor('inline-four-engine', InlineFourProcessor);
