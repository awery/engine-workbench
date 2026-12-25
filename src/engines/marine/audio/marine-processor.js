/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

/**
 * Sound of the low-speed marine diesel, synthesised sample by sample on the
 * audio thread. Nothing here is a recording.
 *
 * It is a slow sound. Each cylinder fires once a turn, and at dead slow that
 * is three heavy blows a second, each one heard for itself: the simulation
 * reports every one of them and it rings the structure here. The exhaust
 * valves blow down into a receiver big enough to swallow the pulses, so what
 * comes out of the funnel is more of a breathing than a bark. Over it all, at
 * sea, lies the whine of the turbocharger, which follows the load. Starting
 * is another sound entirely: blasts of compressed air into one cylinder after
 * another. Blowers, pumps and the air compressor hum along.
 */

const TWO_PI = Math.PI * 2;
const N_CYL = 6;

class MarineProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    const sr = sampleRate;
    this.queue = [];
    this.pulses = [];
    this.blows = [];
    this.thumps = [];
    // targets from the main thread and their smoothed values
    this.target = { rpm: 0, air: 0, load: 0, turbo: 0, startAir: 0, blower: 0, pump: 0, comp: 0, rate: 1, gain: 0 };
    this.now = { rpm: 0, air: 0, load: 0, turbo: 0, startAir: 0, blower: 0, pump: 0, comp: 0, rate: 1, gain: 0 };
    const line = (seconds) => ({ buf: new Float32Array(Math.ceil(seconds * sr) + 1), i: 0, lp: 0 });
    // the exhaust receiver, the gas space of the turbine with the uptake, and the silencer
    this.receiver = line(0.021);
    this.uptake = line(0.0153);
    this.drum = line(0.0061);
    this.seed = 600127;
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
    for (const l of [this.receiver, this.uptake, this.drum]) {
      l.buf.fill(0);
      l.lp = 0;
    }
    this.pulses.length = 0;
    this.blows.length = 0;
    this.thumps.length = 0;
    this.dcL = this.dcPrevL = this.dcR = this.dcPrevR = 0;
    this.toneA = this.toneB = this.exEnv = this.hissLp = this.hissHp = 0;
    this.bodyA = this.bodyB = 0;
    this.firePhase = 0;
    this.airLp = this.airHp = 0;
    this.rumbleA = this.rumbleB = 0;
    this.turboPhase = this.turboPhase2 = this.turboLp = this.turboHp = 0;
    this.blastEnv = this.blastLp = this.blastHp = 0;
    this.blowerPhase = this.blowerLp = this.blowerHp = 0;
    this.pumpPhase = this.pumpLp = 0;
    this.compPhase = this.compTone = this.compLp = 0;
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
    const c = Math.min(N_CYL - 1, Math.max(0, ev[2] | 0));
    if (type === 0) {
      // an exhaust valve opens: [0, time, cylinder, amplitude, fired]
      const load = this.now.load;
      const len = Math.round(sr * (0.011 + 0.012 * (1 - load) + (ev[4] ? 0 : 0.006)));
      this.pulses.push({ pos: -offset, len, amp: ev[3], noise: ev[4] ? 0.2 + 0.3 * load : 0.1 });
    } else if (type === 1) {
      // the fuel lights: [1, time, cylinder, strength]. Each unit rings the structure at a pitch of its own.
      const a = Math.min(1.4, ev[3]);
      this.blows.push({ pos: -offset, amp: a, f1: 176 + 23 * ((c * 5) % N_CYL), f2: 610 + 71 * ((c * 7) % N_CYL), f3: 41 + 3 * c, pan: (c - 2.5) / 2.5 });
      // and just before it, the fuel pump's plunger struck by its cam
      this.thumps.push({ pos: -offset, amp: 0.035 + 0.03 * a, f: 2100 + 110 * c, decay: 0.0022 });
    } else if (type === 2) {
      // starting air let into a cylinder: [2, time, cylinder]
      this.blastEnv = Math.min(1.6, this.blastEnv + 0.9);
      this.thumps.push({ pos: -offset, amp: 0.32, f: 52 + 4 * c, decay: 0.07 });
    } else if (type === 3) {
      // the starting air comes on: the automatic valve slams open
      this.thumps.push({ pos: -offset, amp: 0.5, f: 110, decay: 0.03 });
      this.thumps.push({ pos: -offset, amp: 0.2, f: 760, decay: 0.012 });
    } else if (type === 4) {
      // the reversing gear arrives at its stop
      this.thumps.push({ pos: -offset, amp: 0.55, f: 84, decay: 0.05 });
      this.thumps.push({ pos: -offset, amp: 0.3, f: 420, decay: 0.02 });
      this.thumps.push({ pos: -offset - Math.round(0.05 * sr), amp: 0.2, f: 97, decay: 0.04 });
    } else if (type === 5) {
      // a contactor closes
      this.thumps.push({ pos: -offset, amp: 0.12, f: 900, decay: 0.008 });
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
    const slow = Math.max(rate, 0.05);
    const cont = rate >= 1 ? 1 : Math.sqrt(rate); // steady sounds fade in slow motion
    const revs = (S.rpm / 60) * rate;
    const fireStep = (N_CYL * revs) / sr;
    const airN = Math.min(1, Math.max(0, S.air) / 20);
    const speedN = Math.min(1, S.rpm / 127);
    // the receiver, the turbine and the silencer leave little of the pulses: a soft breathing, harder under load
    const toneA = 1 - Math.exp((-TWO_PI * (95 + 250 * S.load + 0.5 * S.rpm)) / sr);
    const bodyA = 1 - Math.exp((-TWO_PI * (420 + 700 * S.load)) / sr);
    const airGain = cont * 0.17 * Math.pow(airN, 0.8);
    const airA = 0.05 + 0.1 * airN;
    // crossheads, chain and bearings: a low rumble that swells with every firing
    const rumbleGain = cont * 0.5 * speedN * (0.5 + 0.5 * S.load);
    const rumbleA = 1 - Math.exp((-TWO_PI * (55 + 50 * speedN)) / sr);
    // the turbocharger: a whine at the passing of the compressor's blades, and the rush of its air
    const tn = Math.min(1.2, Math.max(0, S.turbo) / 13500);
    const turboGain = cont * 0.045 * tn * tn;
    const turboStep = (Math.min(5200, (S.turbo / 60) * 14) * slow) / sr;
    const turboStep2 = (Math.min(2600, (S.turbo / 60) * 7) * slow) / sr;
    const rushGain = cont * 0.1 * tn * tn;
    const blastDecay = Math.exp(-1 / (0.28 * sr));
    const blowerGain = cont * 0.09 * S.blower * S.blower;
    const blowerStep = (9 * 29 * Math.max(0.1, S.blower) * slow) / sr;
    const pumpGain = S.pump * 0.011 * cont;
    const pumpStep = (294 * slow) / sr;
    const compGain = S.comp * 0.05 * cont;
    const compStep = (12.5 * slow) / sr;
    const pulses = this.pulses;

    for (let k = 0; k < n; k++) {
      // ── exhaust: each valve blows down into the receiver ──
      let puff = 0;
      for (let j = pulses.length - 1; j >= 0; j--) {
        const p = pulses[j];
        if (p.pos >= 0) {
          const x = p.pos / p.len;
          const fall = (1 - x) * (1 - x);
          puff += p.amp * (Math.sin(Math.PI * Math.sqrt(x)) * fall * 1.7 + p.noise * this.rand() * fall * x * 4);
        }
        if (++p.pos >= p.len) pulses.splice(j, 1);
      }
      const rc = this.receiver;
      const re = rc.buf[rc.i];
      rc.lp += 0.22 * (re - rc.lp);
      // closed at the forward end, the turbine at the other
      const ry = puff + 0.5 * rc.lp;
      rc.buf[rc.i] = ry;
      if (++rc.i >= rc.buf.length) rc.i = 0;
      const up = this.uptake;
      const ue = up.buf[up.i];
      up.lp += 0.25 * (ue - up.lp);
      const uy = ry - 0.45 * up.lp;
      up.buf[up.i] = uy;
      if (++up.i >= up.buf.length) up.i = 0;
      const dr = this.drum;
      const de = dr.buf[dr.i];
      dr.lp += 0.2 * (de - dr.lp);
      const dy = uy + 0.35 * dr.lp;
      dr.buf[dr.i] = dy;
      if (++dr.i >= dr.buf.length) dr.i = 0;
      this.toneA += toneA * (dy - this.toneA);
      this.toneB += toneA * (this.toneA - this.toneB);
      let ex = this.toneB * 1.6;
      // rushing gas at the top of the funnel, following the pulses
      const mag = Math.abs(ex);
      this.exEnv += (mag > this.exEnv ? 0.02 : 0.0006) * (mag - this.exEnv);
      this.hissLp += 0.15 * (this.rand() - this.hissLp);
      this.hissHp += 0.015 * (this.hissLp - this.hissHp);
      ex += (this.hissLp - this.hissHp) * this.exEnv * 0.8;

      // ── combustion: each blow rings the structure, from forward (left) to aft (right) ──
      let knockL = 0;
      let knockR = 0;
      for (let j = this.blows.length - 1; j >= 0; j--) {
        const g = this.blows[j];
        if (g.pos >= 0) {
          const t = g.pos / sr;
          const y = g.amp * (0.5 * Math.sin(TWO_PI * g.f1 * t) * Math.exp(-t / 0.019) + 0.2 * Math.sin(TWO_PI * g.f2 * t) * Math.exp(-t / 0.006) + 0.95 * Math.sin(TWO_PI * g.f3 * t) * Math.exp(-t / 0.05));
          knockL += y * (1 - 0.35 * g.pan);
          knockR += y * (1 + 0.35 * g.pan);
          if (t > 0.3) this.blows.splice(j, 1);
        }
        g.pos++;
      }
      // heard through a metre of iron and water: the sharpest of it stays inside
      this.bodyA += bodyA * (knockL - this.bodyA);
      this.bodyB += bodyA * (knockR - this.bodyB);

      // ── scavenge air: a rush that swells each time a ring of ports is uncovered ──
      this.firePhase += fireStep;
      if (this.firePhase >= 1) this.firePhase -= 1;
      const beat = Math.sin(this.firePhase * TWO_PI);
      this.airLp += airA * (this.rand() - this.airLp);
      this.airHp += 0.008 * (this.airLp - this.airHp);
      const air = (this.airLp - this.airHp) * airGain * (0.75 + 0.25 * beat);

      // ── running gear ──
      this.rumbleA += rumbleA * (this.rand() - this.rumbleA);
      this.rumbleB += rumbleA * (this.rumbleA - this.rumbleB);
      const rumble = this.rumbleB * rumbleGain * (0.7 + 0.3 * beat);

      // ── turbocharger ──
      let turbo = 0;
      if (turboGain > 0.00005) {
        this.turboPhase += turboStep;
        if (this.turboPhase >= 1) this.turboPhase -= 1;
        this.turboPhase2 += turboStep2;
        if (this.turboPhase2 >= 1) this.turboPhase2 -= 1;
        this.turboLp += 0.35 * (this.rand() - this.turboLp);
        this.turboHp += 0.08 * (this.turboLp - this.turboHp);
        turbo = turboGain * (Math.sin(this.turboPhase * TWO_PI) + 0.5 * Math.sin(this.turboPhase2 * TWO_PI)) + rushGain * (this.turboLp - this.turboHp);
      }

      // ── starting air: a blast into each cylinder in turn ──
      let blast = 0;
      this.blastEnv *= blastDecay;
      const blastGain = 0.05 * S.startAir + 0.2 * this.blastEnv;
      if (blastGain > 0.0005) {
        this.blastLp += 0.45 * (this.rand() - this.blastLp);
        this.blastHp += 0.1 * (this.blastLp - this.blastHp);
        blast = (this.blastLp - this.blastHp) * blastGain;
      }

      // ── auxiliary blowers ──
      let blower = 0;
      if (blowerGain > 0.0002) {
        this.blowerPhase += blowerStep;
        if (this.blowerPhase >= 1) this.blowerPhase -= 1;
        this.blowerLp += 0.08 * (this.rand() - this.blowerLp);
        this.blowerHp += 0.005 * (this.blowerLp - this.blowerHp);
        const ph = this.blowerPhase * TWO_PI;
        blower = blowerGain * ((this.blowerLp - this.blowerHp) * (2.1 + 0.5 * Math.sin(ph)) + 0.09 * Math.sin(ph) + 0.04 * Math.sin(2 * ph + 1));
      }

      // ── oil, water and fuel pumps: electric motors humming ──
      let pump = 0;
      if (pumpGain > 0.0002) {
        this.pumpPhase += pumpStep;
        if (this.pumpPhase >= 1) this.pumpPhase -= 1;
        const ph = this.pumpPhase * TWO_PI;
        this.pumpLp += 0.2 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph + 0.7) + 0.3 * Math.sin(5 * ph) + 0.4 * this.rand() - this.pumpLp);
        pump = this.pumpLp * pumpGain;
      }

      // ── starting air compressor: a small piston machine chugging away ──
      let comp = 0;
      if (compGain > 0.0002) {
        this.compPhase += compStep;
        if (this.compPhase >= 1) this.compPhase -= 1;
        const stroke = Math.max(0, Math.sin(this.compPhase * TWO_PI));
        this.compTone += (98 * slow) / sr;
        if (this.compTone >= 1) this.compTone -= 1;
        this.compLp += 0.12 * (this.rand() - this.compLp);
        comp = compGain * stroke * stroke * (Math.sin(this.compTone * TWO_PI) + 1.6 * this.compLp);
      }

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

      // the turbocharger and the funnel stand aft (right), the air bottles forward (left)
      const centre = air + rumble + pump + extra;
      let yl = centre + 0.5 * ex + 0.55 * this.bodyA + 0.7 * turbo + 0.75 * blower + blast + comp;
      let yr = centre + 0.7 * ex + 0.55 * this.bodyB + turbo + blower + 0.7 * blast + 0.6 * comp;
      // remove any steady offset, then limit softly
      const dl = yl - this.dcPrevL + 0.9975 * this.dcL;
      this.dcPrevL = yl;
      this.dcL = dl;
      const dq = yr - this.dcPrevR + 0.9975 * this.dcR;
      this.dcPrevR = yr;
      this.dcR = dq;
      yl = Math.tanh(dl * S.gain * 1.1);
      yr = Math.tanh(dq * S.gain * 1.1);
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

registerProcessor('marine-engine', MarineProcessor);
