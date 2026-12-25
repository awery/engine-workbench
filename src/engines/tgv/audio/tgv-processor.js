/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

/**
 * Sound of the TGV's power car, synthesised sample by sample on the audio
 * thread. Nothing here is a recording.
 *
 * An electric locomotive hums, because the iron of its transformer stretches
 * and shrinks twice in every wave of the supply: 100 times a second. The
 * thyristors add an edge to it, a hundred small shocks a second that come
 * earlier in the wave the harder it works. Under direct current the hum is
 * gone and the choppers sing at 300 hertz instead. On top lie the teeth of the
 * gears, which rise with the speed, the fans, and from some 100 km/h on, over
 * everything, wheels and wind.
 */

const TWO_PI = Math.PI * 2;

class TgvProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.hits = [];
    // targets from the main thread and their smoothed values
    this.target = { hum: 0, load: 0, angle: 1, limp: 0, chop: 0, duty: 0, revs: 0, speed: 0, strain: 0, blower: 0, discs: 0, compressor: 0, horn: 0, hornLow: 0, leak: 0, sparks: 0, rate: 1, gain: 0 };
    this.now = { ...this.target, gain: 0 };
    this.seed = 380226;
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
    this.hits.length = 0;
    this.wave = 0;
    this.shock = 0;
    this.half = 0;
    this.fired = true;
    this.buzzLp = this.buzzHp = 0;
    this.chopWave = 0;
    this.chopLp = this.chopHp = 0;
    this.tooth = [0, 0, 0, 0];
    this.roll = [0, 0, 0, 0];
    this.windL = this.windR = this.windL2 = this.windR2 = 0;
    this.fan = 0;
    this.fanLp = this.fanLp2 = this.fanR = 0;
    this.discLp = this.discBand = 0;
    this.pump = 0;
    this.pumpLp = 0;
    this.pipes = [0, 0, 0, 0, 0, 0];
    this.leakLp = 0;
    this.crackle = 0;
    this.dcL = this.dcPrevL = this.dcR = this.dcPrevR = 0;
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
    const [type, , s] = ev;
    const hit = (amp, f, decay, noise = 0) => this.hits.push({ pos: -offset, amp, f, decay, noise, lp: 0 });
    if (type === 0) {
      // main breaker: a blast of air on the roof and the slam of its contacts
      hit(0.75, 62, 0.07);
      hit(0.5, 214, 0.03);
      hit(0.55, 0, 0.055, 0.5);
      hit(0.2, 1340, 0.012);
    } else if (type === 1) {
      // contactors: a clack of several
      hit(0.3, 158, 0.028);
      hit(0.18, 690, 0.012);
      hit(0.14, 0, 0.012, 0.7);
    } else if (type === 2) {
      // an arc: a crack, then a fizz
      hit(0.8 * s, 0, 0.035, 0.95);
      hit(0.4 * s, 0, 0.22, 0.8);
      hit(0.4 * s, 88, 0.06);
    } else if (type === 3) {
      // the pan meets the wire
      hit(0.12, 830, 0.05);
      hit(0.08, 1910, 0.03);
    }
    while (this.hits.length > 28) this.hits.shift();
  }

  process(_inputs, outputs) {
    // the engine has left the bench: let the browser clear this away
    if (this.stopped) return false;
    const out = outputs[0];
    const left = out[0];
    const right = out[1] || out[0];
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
    if (S.gain < 1e-4 && T.gain === 0) {
      left.fill(0);
      right.fill(0);
      return true;
    }
    // slow motion lowers every pitch, as with a record turned slowly
    const rate = Math.max(0.01, S.rate);
    const lp = (f) => 1 - Math.exp((-TWO_PI * Math.min(f, 0.45 * sr)) / sr);
    const dt = 1 / sr;

    const shock = Math.exp(-dt / 0.0011);
    const cBuzz = lp(1500);
    const cBuzzHp = lp(140);
    const cChop = lp(1500);
    const cRoll = [lp(90), lp(320)];
    const cWind = lp(420 + 1500 * S.speed);
    const cWind2 = lp(70);
    const cFan = lp(900);
    const cFan2 = lp(200);
    const cDisc = lp(2600);
    const cPump = lp(420);
    const speed = S.speed;
    // teeth: 64 to a turn of the axle on the second pair, 37 x 64/36 on the first
    const f1 = Math.min(0.4 * sr, S.revs * 64 * rate);
    const f2 = Math.min(0.4 * sr, S.revs * 37 * (64 / 36) * rate);
    const gears = 0.055 * Math.min(1, S.revs / 5) * (0.3 + 0.7 * S.strain) * (1 - 0.35 * speed);
    // a hum of iron: 100 Hz and its multiples, the higher ones stronger under load
    const hum = S.hum * (0.055 + 0.03 * S.load);
    const wind = 0.42 * speed * speed;
    const rolling = 0.5 * Math.pow(speed, 0.8) * (speed > 0.001 ? 1 : 0);

    for (let i = 0; i < n; i++) {
      const white = this.rand();
      const white2 = this.rand();
      let c = 0;
      let side = 0;

      // ── transformer and thyristors ──
      this.wave += 50 * rate * dt;
      if (this.wave >= 1) this.wave -= 1;
      const a = TWO_PI * this.wave * 2;
      if (S.hum > 0.001) {
        c += hum * (Math.sin(a) + 0.42 * Math.sin(2 * a + 0.7) + (0.16 + 0.3 * S.load) * Math.sin(3 * a + 1.9) + (0.08 + 0.2 * S.load) * Math.sin(4 * a) + 0.12 * S.load * Math.sin(6 * a + 0.4));
        const half = this.wave >= 0.5 ? 1 : 0;
        if (half !== this.half) {
          this.half = half;
          this.fired = false;
        }
        const into = (this.wave - 0.5 * half) * 2;
        if (!this.fired && into >= S.angle) {
          this.fired = true;
          if (!(half && S.limp > 0.5)) this.shock += S.load * Math.sin(Math.PI * Math.min(0.98, Math.max(0.02, S.angle)));
        }
        this.shock *= shock;
        this.buzzLp += (this.shock - this.buzzLp) * cBuzz;
        this.buzzHp += (this.buzzLp - this.buzzHp) * cBuzzHp;
        c += 0.3 * (this.buzzLp - this.buzzHp);
      }

      // ── choppers: pulses, rounded off by the iron of the coils ──
      if (S.chop > 0.001) {
        this.chopWave += 300 * rate * dt;
        if (this.chopWave >= 1) this.chopWave -= 1;
        const pulse = (this.chopWave < S.duty ? 1 - S.duty : -S.duty) * S.chop;
        this.chopLp += (pulse - this.chopLp) * cChop;
        this.chopHp += (this.chopLp - this.chopHp) * 0.35;
        c += 0.11 * this.chopHp + 0.035 * S.chop * Math.sin(TWO_PI * this.chopWave);
      }

      // ── gears ──
      if (gears > 1e-4) {
        const P = this.tooth;
        P[0] = (P[0] + f1 * dt) % 1;
        P[1] = (P[1] + f2 * dt) % 1;
        P[2] = (P[2] + 0.5 * f1 * dt) % 1;
        c += gears * (Math.sin(TWO_PI * P[0]) + 0.8 * Math.sin(TWO_PI * P[1]) + 0.35 * Math.sin(TWO_PI * 2 * P[0]) + 0.5 * Math.sin(TWO_PI * P[2]));
      }

      // ── wheels on the rollers, and wind ──
      const R = this.roll;
      R[0] += (white - R[0]) * cRoll[0];
      R[1] += (R[0] - R[1]) * cRoll[0];
      R[2] += (white2 - R[2]) * cRoll[1];
      c += rolling * (3.4 * R[1] + 0.55 * R[2]);
      this.windL += (white - this.windL) * cWind;
      this.windR += (white2 - this.windR) * cWind;
      this.windL2 += (this.windL - this.windL2) * cWind2;
      this.windR2 += (this.windR - this.windR2) * cWind2;
      const wl = wind * (this.windL - this.windL2);
      const wr = wind * (this.windR - this.windR2);

      // ── fans ──
      if (S.blower > 0.002) {
        this.fan = (this.fan + 24 * 12 * (0.35 + 0.65 * S.blower) * rate * dt) % 1;
        this.fanLp += (white2 - this.fanLp) * cFan;
        this.fanLp2 += (this.fanLp - this.fanLp2) * cFan2;
        c += S.blower * (0.13 * (this.fanLp - this.fanLp2) + 0.013 * Math.sin(TWO_PI * this.fan) + 0.006 * Math.sin(2 * TWO_PI * this.fan));
      }

      // ── brakes, compressor, a hose that leaks ──
      if (S.discs > 0.002) {
        this.discLp += (white - this.discLp) * cDisc;
        this.discBand += (this.discLp - this.discBand) * 0.12;
        c += 0.16 * S.discs * (this.discLp - this.discBand);
      }
      if (S.compressor > 0.01) {
        this.pump = (this.pump + 13 * rate * dt) % 1;
        const push = Math.pow(Math.max(0, Math.sin(TWO_PI * this.pump)), 6);
        this.pumpLp += (push * (0.7 + 0.5 * white) - this.pumpLp) * cPump;
        c += 0.13 * S.compressor * this.pumpLp;
      }
      if (S.leak > 0.01) {
        this.leakLp += (white2 - this.leakLp) * 0.3;
        side += 0.12 * S.leak * (white2 - this.leakLp);
      }
      if (S.sparks > 0.02) {
        if (white > 1 - 0.004 * S.sparks) this.crackle = 1;
        this.crackle *= 0.994;
        c += 0.28 * S.sparks * this.crackle * white2;
      }

      // ── horn: a high note and a low one, each a chord of three pipes ──
      if (S.horn > 0.003) {
        const H = this.pipes;
        const base = S.hornLow > 0.5 ? 311 : 370;
        const tone = [1, 1.26, 1.51];
        let h = 0;
        for (let k = 0; k < 3; k++) {
          H[k] = (H[k] + base * tone[k] * Math.max(0.25, rate) * dt) % 1;
          const x = Math.sin(TWO_PI * H[k]);
          h += Math.tanh(2.4 * x + 0.8 * Math.sin(2 * TWO_PI * H[k]));
        }
        c += 0.085 * S.horn * h;
      }

      // ── switches and arcs ──
      for (let k = this.hits.length - 1; k >= 0; k--) {
        const h = this.hits[k];
        const p = h.pos++;
        if (p < 0) continue;
        const t = p / sr;
        const e = Math.exp(-t / h.decay) * Math.min(1, p / 18);
        if (e < 5e-4 && p > 60) {
          this.hits.splice(k, 1);
          continue;
        }
        if (h.noise) {
          h.lp += (white - h.lp) * h.noise;
          c += h.amp * e * h.lp;
        } else c += h.amp * e * Math.sin(TWO_PI * h.f * Math.max(0.2, rate) * t);
      }

      const l = (c + wl + side) * S.gain;
      const r = (c + wr + 0.6 * side) * S.gain;
      // take out any steady offset, then round off the loudest peaks
      this.dcL = l - this.dcPrevL + 0.9975 * this.dcL;
      this.dcPrevL = l;
      this.dcR = r - this.dcPrevR + 0.9975 * this.dcR;
      this.dcPrevR = r;
      left[i] = Math.tanh(1.25 * this.dcL);
      right[i] = Math.tanh(1.25 * this.dcR);
    }
    if (left[n - 1] !== left[n - 1] || right[n - 1] !== right[n - 1]) {
      this.heal();
      left.fill(0);
      right.fill(0);
    }
    return true;
  }
}

registerProcessor('tgv-train', TgvProcessor);
