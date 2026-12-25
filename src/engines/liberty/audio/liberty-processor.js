/* global registerProcessor, sampleRate */

import { EngineProcessor, TWO_PI } from '../../shared/processor.js';

/**
 * Sound of the Liberty ship's engine, as it is heard from the starting
 * platform, synthesised sample by sample on the audio thread. Nothing here is
 * a recording.
 *
 * Visitors to such an engine are surprised by how quiet it is. Its exhaust
 * goes into the next cylinder or the condenser and never reaches the air, so
 * there are no beats, only a soft rush inside the iron each time a valve
 * opens, and with it the thud of a crosshead as the push on the piston turns
 * round: six of them in a turn, a little more than once a second. Under that
 * lie the propeller and the ship; over it the gulp of the air pump, the
 * hurry of the little engines that drive the pumps, and whatever hisses.
 */

class LibertyProcessor extends EngineProcessor {
  constructor() {
    super({ figures: { rpm: 0, throttle: 0, bypass: 0, drains: 0, relief: 0, safety: 0, screw: 0, air: 0, circ: 0, turning: 0, shifting: 0, boilers: 0, load: 0 }, seed: 290941, lag: 0.045, stereo: true, drive: 0.839244, keep: 0.9991 });
    this.rushes = [];
    // the engine room: steel walls all round, a few metres away
    this.room = [this.line(0.0233), this.line(0.0371), this.line(0.0519)];
    this.heal();
  }

  /** Clear every filter and echo, after which the sound rebuilds from silence. */
  heal() {
    super.heal();
    this.clear(...this.room);
    this.rushes.length = 0;
    this.pipeLp = this.pipeHp = 0;
    this.jetLp = this.jetHp = this.jetLpR = this.jetHpR = 0;
    this.farLp = this.farLp2 = 0;
    this.seaLp = this.seaLp2 = 0;
    this.froth = this.frothHp = 0;
    this.fireLp = this.fireLp2 = 0;
    this.chuffLp = 0;
    this.chuffEnv = [0, 0, 0];
    this.chuffPhase = [0, 0.4, 0.7];
    this.screwPhase = 0;
    this.humPhase = 0;
  }

  tone(offset, amp, f, decay) {
    this.thumps.push({ pos: -offset, amp, f, decay });
  }

  start(ev, offset) {
    const sr = sampleRate;
    const type = ev[0];
    if (type === 0) {
      // a valve opens to the exhaust: [0, time, cylinder, strength, seconds it takes]
      const k = ev[2] | 0;
      const a = ev[3];
      this.rushes.push({ pos: -offset, len: Math.max(200, Math.round(sr * ev[4])), amp: a, cut: [620, 430, 300][k], front: 60, lp: 0, lp2: 0, hp: 0 });
      if (this.rushes.length > 24) this.rushes.shift();
      // and just then the push on the piston turns round, and the play in the bearings is taken up
      const late = offset + 0.02 * sr;
      const b = 0.1 + 0.26 * Math.sqrt(a);
      this.tone(late, b, [68, 59, 49][k], 0.07);
      this.tone(late, b * 0.3, [171, 148, 121][k], 0.035);
      this.tone(late + 90, b * 0.045, [860, 790, 700][k] * (0.96 + 0.08 * Math.abs(this.rand())), 0.018);
    } else if (type === 1) {
      // water caught between piston and cover: [1, time, strength]
      const a = Math.min(1, ev[2]);
      this.tone(offset, 0.9 * a, 61, 0.11);
      this.tone(offset, 0.5 * a, 388, 0.035);
      this.tone(offset, 0.34 * a, 1040, 0.06);
    } else if (type === 2) {
      // the telegraph: its gong is struck again and again while the handle goes round
      for (let n = 0; n < 5; n++) {
        const at = offset + n * 0.135 * sr;
        const a = 0.13 * (n === 4 ? 1.25 : 1);
        this.tone(at, a, 1318, 0.42);
        this.tone(at, a * 0.7, 1327, 0.38);
        this.tone(at, a * 0.5, 3270, 0.16);
        this.tone(at, a * 0.28, 5480, 0.07);
      }
    } else if (type === 3) {
      // a relief valve lifts: [3, time, strength]
      this.tone(offset, 0.5 * ev[2], 205, 0.035);
      this.tone(offset, 0.3 * ev[2], 760, 0.014);
    } else if (type === 5) {
      // the air pump: a gulp of water and air, then its valves clap shut: [5, time, strength]
      this.rushes.push({ pos: -offset, len: Math.round(sr * 0.34), amp: 0.24 * ev[2], cut: 950, front: 22, lp: 0, lp2: 0, hp: 0 });
      this.tone(offset + 0.3 * sr, 0.06 * ev[2], 318, 0.03);
      this.tone(offset + 0.305 * sr, 0.035 * ev[2], 1190, 0.014);
    }
  }

  render(left, right, n) {
    const sr = sampleRate;
    const S = this.now;
    const rate = Math.max(0, S.rate);
    const cont = rate >= 1 ? 1 : Math.sqrt(rate); // steady sounds fade in slow motion
    const revs = (S.rpm / 60) * rate;
    const pipeGain = cont * (0.16 * S.throttle + 0.12 * Math.sqrt(S.bypass));
    const jetGain = cont * (0.42 * Math.pow(S.drains, 0.6) + 0.5 * Math.pow(S.relief, 0.7));
    const farGain = cont * 0.3 * Math.pow(S.safety, 0.7);
    const seaGain = cont * (0.35 * S.screw + 0.2 * S.air);
    const frothGain = cont * 0.5 * S.air * Math.min(1, S.rpm / 60);
    const fireGain = cont * (0.05 + 0.2 * S.boilers);
    // the little engines: the one of the circulating pump, the one that turns the shaft, the one that shifts the links
    const small = [
      [3.7, 0.085 * S.circ],
      [5.8, 0.11 * S.turning],
      [8.3, 0.17 * S.shifting],
    ];
    const chuffFade = Math.exp(-1 / (0.021 * sr));

    for (let k = 0; k < n; k++) {
      // ── the steam rushing from one cylinder into the next, heard through the iron ──
      let rush = 0;
      for (let j = this.rushes.length - 1; j >= 0; j--) {
        const p = this.rushes[j];
        if (p.pos >= 0) {
          const x = p.pos / p.len;
          const env = (1 - Math.exp((-p.pos / sr) * p.front)) * Math.exp(-3 * x) * (1 - x);
          const cut = Math.min(0.9, (TWO_PI * p.cut * (0.55 + 0.9 * Math.exp(-2.4 * x))) / sr);
          p.lp += cut * (this.rand() - p.lp);
          p.lp2 += cut * (p.lp - p.lp2);
          p.hp += 0.008 * (p.lp2 - p.hp);
          rush += p.amp * env * (p.lp2 - p.hp) * 8;
        }
        if (++p.pos >= p.len) this.rushes.splice(j, 1);
      }

      // ── thuds, knocks and the bell ──
      const knock = this.playThumps(7);

      // ── steam in the pipe and through the throttle ──
      this.pipeLp += 0.3 * (this.rand() - this.pipeLp);
      this.pipeHp += 0.06 * (this.pipeLp - this.pipeHp);
      const pipe = (this.pipeLp - this.pipeHp) * pipeGain;

      // ── drains and relief valves ──
      let jetL = 0;
      let jetR = 0;
      if (jetGain > 0.0005) {
        this.jetLp += 0.5 * (this.rand() - this.jetLp);
        this.jetHp += 0.1 * (this.jetLp - this.jetHp);
        this.jetLpR += 0.5 * (this.rand() - this.jetLpR);
        this.jetHpR += 0.1 * (this.jetLpR - this.jetHpR);
        jetL = (this.jetLp - this.jetHp) * jetGain;
        jetR = (this.jetLpR - this.jetHpR) * jetGain;
      }
      // ── the safety valves blow at the top of the funnel, far above ──
      this.farLp += 0.09 * (this.rand() - this.farLp);
      this.farLp2 += 0.09 * (this.farLp - this.farLp2);
      const far = this.farLp2 * farGain * 2.2;

      // ── fires of the boilers, next door ──
      this.fireLp += 0.014 * (this.rand() - this.fireLp);
      this.fireLp2 += 0.014 * (this.fireLp - this.fireLp2);
      const fire = this.fireLp2 * fireGain * 5;

      // ── the propeller: four blades through the uneven water behind the hull ──
      this.screwPhase += revs / sr;
      if (this.screwPhase >= 1) this.screwPhase -= 1;
      this.seaLp += 0.0075 * (this.rand() - this.seaLp);
      this.seaLp2 += 0.01 * (this.seaLp - this.seaLp2);
      const blade = Math.sin(this.screwPhase * 4 * TWO_PI);
      const sea = this.seaLp2 * seaGain * 16 * (0.72 + 0.28 * blade);
      this.froth += 0.12 * (this.rand() - this.froth);
      this.frothHp += 0.02 * (this.froth - this.frothHp);
      const froth = (this.froth - this.frothHp) * frothGain * (0.5 + 0.5 * blade * blade);

      // ── the little engines ──
      let chuff = 0;
      this.chuffLp += 0.17 * (this.rand() - this.chuffLp);
      for (let i = 0; i < 3; i++) {
        const [f, g] = small[i];
        if (g < 0.0004) continue;
        this.chuffPhase[i] += (f * 2 * rate) / sr;
        if (this.chuffPhase[i] >= 1) {
          this.chuffPhase[i] -= 1;
          this.chuffEnv[i] = 1;
        }
        this.chuffEnv[i] *= chuffFade;
        chuff += this.chuffEnv[i] * g * this.chuffLp * 2.6;
      }

      // ── the dynamos ──
      this.humPhase += 120 / sr;
      if (this.humPhase >= 1) this.humPhase -= 1;
      const hum = cont * 0.0035 * (Math.sin(this.humPhase * TWO_PI) + 0.4 * Math.sin(this.humPhase * 2 * TWO_PI));

      const dry = rush + knock + pipe + chuff + jetL * 0.4;
      // ── the room answers ──
      let wetL = 0;
      let wetR = 0;
      for (let i = 0; i < 3; i++) {
        const l = this.room[i];
        const e = l.buf[l.i];
        l.lp += 0.34 * (e - l.lp);
        l.buf[l.i] = dry * 0.42 + l.lp * [0.62, 0.58, 0.53][i];
        if (++l.i >= l.buf.length) l.i = 0;
        if (i !== 1) wetL += e;
        if (i !== 0) wetR += e;
      }

      const mid = dry * 0.9 + fire + sea + froth + far + hum;
      left[k] = mid + jetL + wetL * 0.42;
      right[k] = mid + jetR + wetR * 0.42;
    }
  }
}

registerProcessor('liberty-engine', LibertyProcessor);
