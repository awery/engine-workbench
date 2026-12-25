/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

/**
 * Sound of the locomotive diesel, synthesised sample by sample on the audio
 * thread. Nothing here is a recording.
 *
 * Two things make the sound of a big diesel. One is combustion itself: the
 * fuel that gathered during the ignition delay goes off together and strikes
 * the engine like a hammer, hardest when the engine is cold or idling. Each
 * such blow the simulation reports rings the structure here. The other is the
 * exhaust: twelve pulses for every two turns, 45 and 75 degrees apart by
 * turns, into one manifold, through the turbine (which takes the edge off
 * them) and up the stack. Over both lies the whistle of the turbocharger,
 * which follows the load and not the engine speed. Starting motors, pumps and
 * fans are added on top.
 */

const TWO_PI = Math.PI * 2;
const N_CYL = 12;

class LocoProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    const sr = sampleRate;
    this.queue = [];
    this.pulses = [];
    this.blows = [];
    this.thumps = [];
    // targets from the main thread and their smoothed values
    this.target = { rpm: 0, air: 0, load: 0, turbo: 0, starter: 0, pump: 0, fan: 0, blower: 0, rate: 1, gain: 0 };
    this.now = { rpm: 0, air: 0, load: 0, turbo: 0, starter: 0, pump: 0, fan: 0, blower: 0, rate: 1, gain: 0 };
    const line = (seconds) => ({ buf: new Float32Array(Math.ceil(seconds * sr) + 1), i: 0, lp: 0 });
    // the manifold over the V, the gas space of the turbine, and the stack with its silencer
    this.manifold = line(0.0105);
    this.stack = line(0.0074);
    this.drum = line(0.0031);
    this.seed = 120512;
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
    for (const l of [this.manifold, this.stack, this.drum]) {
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
    this.mechHp = this.mechPrev = 0;
    this.turboPhase = this.turboPhase2 = this.turboLp = this.turboHp = 0;
    this.starterPhase = this.starterLp = 0;
    this.pumpPhase = this.pumpLp = 0;
    this.fanPhase = this.fanLp = this.fanHp = 0;
    this.blowerPhase = this.blowerLp = this.blowerHp = 0;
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
      // exhaust valves open: [0, time, cylinder, amplitude, fired]
      const load = this.now.load;
      const len = Math.round(sr * (0.004 + 0.005 * (1 - load) + (ev[4] ? 0 : 0.003)));
      this.pulses.push({ pos: -offset, len, amp: ev[3], noise: ev[4] ? 0.25 + 0.3 * load : 0.12 });
    } else if (type === 1) {
      // the fuel lights: [1, time, cylinder, strength]. Each cylinder rings the frame at a pitch of its own.
      const c = Math.min(N_CYL - 1, Math.max(0, ev[2] | 0));
      const a = Math.min(1.4, ev[3]);
      this.blows.push({ pos: -offset, amp: a, f1: 610 + 37 * ((c * 5) % N_CYL), f2: 1730 + 61 * ((c * 7) % N_CYL), f3: 148 + 4 * c, pan: c < 6 ? -1 : 1 });
    } else if (type === 2) {
      // starter pinions engage
      this.thumps.push({ pos: -offset, amp: 0.4, f: 150, decay: 0.035 });
      this.thumps.push({ pos: -offset - Math.round(0.04 * sr), amp: 0.3, f: 170, decay: 0.03 });
    } else if (type === 3) {
      // the compressor surges: a cough back through the air filter
      this.thumps.push({ pos: -offset, amp: 0.7, f: 62, decay: 0.07 });
      this.thumps.push({ pos: -offset, amp: 0.3, f: 240, decay: 0.03 });
    } else if (type === 4) {
      // a contactor closes
      this.thumps.push({ pos: -offset, amp: 0.14, f: 900, decay: 0.008 });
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
    const fireStep = (6 * revs) / sr; // six firing strokes a revolution
    const airN = Math.min(1, Math.max(0, S.air) / 4.2);
    // the turbine and the silencer take the edge off the exhaust: woolly at idle, harder under load
    const toneA = 1 - Math.exp((-TWO_PI * (170 + 520 * S.load + 0.1 * S.rpm)) / sr);
    const bodyA = 1 - Math.exp((-TWO_PI * (900 + 900 * S.load)) / sr);
    const airGain = cont * 0.2 * Math.pow(airN, 0.8);
    const airA = 0.06 + 0.12 * airN;
    const mechGain = cont * 0.05 * Math.min(1, S.rpm / 300) * (0.6 + 0.4 * Math.min(1, S.rpm / 1050));
    // the turbocharger: a whistle at the passing of the compressor's blades, and the rush of its air
    const tn = Math.min(1.2, Math.max(0, S.turbo) / 24000);
    const turboGain = cont * 0.05 * tn * tn;
    const turboStep = (Math.min(6800, (S.turbo / 60) * 14) * slow) / sr;
    const turboStep2 = (Math.min(3400, (S.turbo / 60) * 7) * slow) / sr;
    const rushGain = cont * 0.1 * tn * tn;
    const starterGain = S.starter * 0.16;
    const starterStep = (Math.max(0.3, S.rpm / 60) * (140 / 11) * 19 * slow) / sr;
    const pumpGain = S.pump * 0.012 * cont;
    const pumpStep = (290 * slow) / sr;
    const fanGain = cont * 0.1 * S.fan * S.fan;
    const fanStep = (8 * 19 * Math.max(0.1, S.fan) * slow) / sr;
    const blowerGain = cont * 0.08 * S.blower * S.blower;
    const blowerStep = (6 * 27 * Math.max(0.1, S.blower) * slow) / sr;
    const pulses = this.pulses;

    for (let k = 0; k < n; k++) {
      // ── exhaust pulses into the manifold ──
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
      const man = this.manifold;
      const me = man.buf[man.i];
      man.lp += 0.35 * (me - man.lp);
      // closed at one end, the turbine at the other
      const my = puff + 0.42 * man.lp;
      man.buf[man.i] = my;
      if (++man.i >= man.buf.length) man.i = 0;
      const st = this.stack;
      const se = st.buf[st.i];
      st.lp += 0.3 * (se - st.lp);
      const sy = my - 0.5 * st.lp;
      st.buf[st.i] = sy;
      if (++st.i >= st.buf.length) st.i = 0;
      const dr = this.drum;
      const de = dr.buf[dr.i];
      dr.lp += 0.25 * (de - dr.lp);
      const dy = sy + 0.4 * dr.lp;
      dr.buf[dr.i] = dy;
      if (++dr.i >= dr.buf.length) dr.i = 0;
      this.toneA += toneA * (dy - this.toneA);
      this.toneB += toneA * (this.toneA - this.toneB);
      let ex = this.toneB * 1.5;
      // rushing gas at the top of the stack, following the pulses
      const mag = Math.abs(ex);
      this.exEnv += (mag > this.exEnv ? 0.02 : 0.001) * (mag - this.exEnv);
      this.hissLp += 0.2 * (this.rand() - this.hissLp);
      this.hissHp += 0.02 * (this.hissLp - this.hissHp);
      ex += (this.hissLp - this.hissHp) * this.exEnv * 0.7;

      // ── combustion: each blow rings the frame ──
      let knockL = 0;
      let knockR = 0;
      for (let j = this.blows.length - 1; j >= 0; j--) {
        const g = this.blows[j];
        if (g.pos >= 0) {
          const t = g.pos / sr;
          const y = g.amp * (0.55 * Math.sin(TWO_PI * g.f1 * t) * Math.exp(-t / 0.0065) + 0.3 * Math.sin(TWO_PI * g.f2 * t) * Math.exp(-t / 0.003) + 0.75 * Math.sin(TWO_PI * g.f3 * t) * Math.exp(-t / 0.014));
          knockL += y * (g.pan < 0 ? 1 : 0.55);
          knockR += y * (g.pan > 0 ? 1 : 0.55);
          if (t > 0.09) this.blows.splice(j, 1);
        }
        g.pos++;
      }
      // heard through plate and water: the sharpest of it stays inside
      this.bodyA += bodyA * (knockL - this.bodyA);
      this.bodyB += bodyA * (knockR - this.bodyB);

      // ── air: the rush into the compressor, beating with the intake strokes ──
      this.firePhase += fireStep;
      if (this.firePhase >= 1) this.firePhase -= 1;
      this.airLp += airA * (this.rand() - this.airLp);
      this.airHp += 0.01 * (this.airLp - this.airHp);
      const air = (this.airLp - this.airHp) * airGain * (0.8 + 0.2 * Math.sin(this.firePhase * TWO_PI));

      // ── valve gear and timing gears: a steady clatter, twenty-four closings a cycle ──
      const tick = 1 - ((this.firePhase * 2) % 1);
      const mw = this.rand();
      this.mechHp = 0.8 * (this.mechHp + mw - this.mechPrev);
      this.mechPrev = mw;
      const mech = this.mechHp * mechGain * (0.35 + 0.65 * tick * tick * tick);

      // ── turbocharger ──
      let turbo = 0;
      if (turboGain > 0.00005) {
        this.turboPhase += turboStep;
        if (this.turboPhase >= 1) this.turboPhase -= 1;
        this.turboPhase2 += turboStep2;
        if (this.turboPhase2 >= 1) this.turboPhase2 -= 1;
        this.turboLp += 0.35 * (this.rand() - this.turboLp);
        this.turboHp += 0.08 * (this.turboLp - this.turboHp);
        turbo = turboGain * (Math.sin(this.turboPhase * TWO_PI) + 0.45 * Math.sin(this.turboPhase2 * TWO_PI)) + rushGain * (this.turboLp - this.turboHp);
      }

      // ── starting motors: two of them on the ring gear ──
      let starter = 0;
      if (starterGain > 0.0005) {
        this.starterPhase += starterStep;
        if (this.starterPhase >= 1) this.starterPhase -= 1;
        const saw = 2 * this.starterPhase - 1;
        this.starterLp += 0.2 * (saw + 0.5 * Math.sin(this.starterPhase * TWO_PI * 2.03) + 0.3 * this.rand() - this.starterLp);
        starter = this.starterLp * starterGain;
      }

      // ── fuel transfer pump and pre-lubrication pump: electric motors humming ──
      let pump = 0;
      if (pumpGain > 0.0002) {
        this.pumpPhase += pumpStep;
        if (this.pumpPhase >= 1) this.pumpPhase -= 1;
        const ph = this.pumpPhase * TWO_PI;
        this.pumpLp += 0.2 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph + 0.7) + 0.3 * Math.sin(5 * ph) + 0.4 * this.rand() - this.pumpLp);
        pump = this.pumpLp * pumpGain;
      }

      // ── radiator fans, and the blower over the resistors ──
      let fan = 0;
      if (fanGain > 0.0002) {
        this.fanPhase += fanStep;
        if (this.fanPhase >= 1) this.fanPhase -= 1;
        this.fanLp += 0.06 * (this.rand() - this.fanLp);
        this.fanHp += 0.004 * (this.fanLp - this.fanHp);
        const ph = this.fanPhase * TWO_PI;
        fan = fanGain * ((this.fanLp - this.fanHp) * (2.2 + 0.6 * Math.sin(ph)) + 0.09 * Math.sin(ph) + 0.04 * Math.sin(2 * ph + 1));
      }
      let blower = 0;
      if (blowerGain > 0.0002) {
        this.blowerPhase += blowerStep;
        if (this.blowerPhase >= 1) this.blowerPhase -= 1;
        this.blowerLp += 0.09 * (this.rand() - this.blowerLp);
        this.blowerHp += 0.006 * (this.blowerLp - this.blowerHp);
        const ph = this.blowerPhase * TWO_PI;
        blower = blowerGain * ((this.blowerLp - this.blowerHp) * (2 + 0.5 * Math.sin(ph)) + 0.07 * Math.sin(ph));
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

      // the stack and the turbocharger stand at the free end, the fans to one side, the resistors to the other
      const centre = 0.62 * ex + air + mech + turbo + starter + pump + extra;
      let yl = centre + 0.5 * this.bodyA + 0.9 * fan + 0.5 * blower;
      let yr = centre + 0.5 * this.bodyB + 0.5 * fan + 0.9 * blower;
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

registerProcessor('loco-engine', LocoProcessor);
