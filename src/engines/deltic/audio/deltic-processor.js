/* global registerProcessor, sampleRate */

import { EngineProcessor, TWO_PI } from '../../shared/processor.js';

/**
 * Sound of the Napier Deltic, synthesised sample by sample on the audio
 * thread. Nothing here is a recording.
 *
 * Eighteen cylinders fire 20 degrees of crank apart, so there is no beat to
 * hear, only a note: 180 pulses a second at idle, 450 at full speed. What
 * makes it the deep drone the engine was known for are the pipes. The upper
 * bank has the collector drum close above it; the exhaust of the two others
 * comes up through pipes of nearly two metres and arrives later. Of the even
 * row of pulses every third is out of its place, and with that the note of a
 * single bank, a third as high, sounds underneath. The blower whines on top,
 * the phasing gears sing, and a cylinder that has stopped firing leaves a gap
 * that comes round once a turn.
 */

const N_CYL = 18;
/** no two cylinders are quite alike */
const UNEVEN = Array.from({ length: N_CYL }, (_, c) => 1 + 0.05 * Math.sin(c * 2.4 + 0.6));

/** A part of the engine that rings at its own pitch when it is struck. */
const ringer = (f, decay) => ({ f, decay, y1: 0, y2: 0, c1: 0, c2: 0, amp: 0 });

class DelticProcessor extends EngineProcessor {
  constructor() {
    super({ figures: { rpm: 0, air: 0, load: 0, blower: 0, starter: 0, pump: 0, fan: 0, grid: 0, fire: 0, axle: 0 }, seed: 551825, lag: 0.03, stereo: true });
    // the pipes from the three banks to the drum: long, short, long; then the drum and the stack
    this.pipes = [this.line(0.0032), this.line(0.0007), this.line(0.0028)];
    this.drum = this.line(0.0067);
    this.stack = this.line(0.0036);
    this.gas = new Float64Array(3);
    this.ringers = [ringer(212, 0.012), ringer(655, 0.006), ringer(1740, 0.0026)];
    for (const r of this.ringers) {
      const q = Math.exp(-1 / (r.decay * sampleRate));
      const w = (TWO_PI * r.f) / sampleRate;
      r.c1 = 2 * q * Math.cos(w);
      r.c2 = -q * q;
      // struck by one sample of 1 it swings to about 1
      r.amp = Math.sin(w);
    }
    /** blows of the combustion still to land: [samples to go, strength] */
    this.blows = [];
    this.heal();
  }

  /** Clear every filter and echo, after which the sound rebuilds from silence. */
  heal() {
    super.heal();
    this.clear(...this.pipes, this.drum, this.stack);
    this.blows.length = 0;
    for (const r of this.ringers) r.y1 = r.y2 = 0;
    this.toneA = this.toneB = this.exEnv = this.hissLp = this.hissHp = 0;
    this.airLp = this.airHp = 0;
    this.whine = this.whine2 = this.rushLp = this.rushHp = 0;
    this.gearPhase = this.turn = 0;
    this.mechHp = this.mechPrev = 0;
    this.starterPhase = 0;
    this.pumpPhase = this.pumpLp = 0;
    this.fanPhase = this.fanLp = this.fanHp = 0;
    this.gridPhase = this.gridLp = this.gridHp = 0;
    this.fireA = this.fireB = this.fireSlow = 0;
    this.axlePhase = 0;
  }

  start(ev, offset) {
    const sr = sampleRate;
    const type = ev[0];
    if (type === 0) {
      // exhaust ports open: [0, time, cylinder, amplitude, fired, bank, knock]
      const load = this.now.load;
      const c = Math.min(N_CYL - 1, Math.max(0, ev[2] | 0));
      const bank = Math.min(2, Math.max(0, (ev[5] ?? 1) | 0));
      const len = Math.round(sr * (0.0019 + 0.0036 * (1 - load) + (ev[4] ? 0 : 0.002)));
      this.pulses.push({ c: bank, pos: -offset, len, amp: ev[3] * UNEVEN[c], noise: ev[4] ? 0.16 + 0.22 * load : 0.08 });
      const knock = ev[6] ?? 0;
      if (ev[4]) this.blows.push([offset, UNEVEN[(c * 7) % N_CYL] * (0.1 + 0.5 * Math.pow(knock, 0.7))]);
    } else if (type === 1) {
      // the batteries are switched onto the generator
      this.thumps.push({ pos: -offset, amp: 0.4, f: 130, decay: 0.035 });
      this.thumps.push({ pos: -offset, amp: 0.2, f: 820, decay: 0.01 });
    } else if (type === 2) {
      // the oil in the drum lights with a thud
      this.thumps.push({ pos: -offset, amp: 0.8, f: 58, decay: 0.09 });
      this.thumps.push({ pos: -offset, amp: 0.3, f: 190, decay: 0.04 });
    } else if (type === 3) {
      // a contactor closes
      this.thumps.push({ pos: -offset, amp: 0.13, f: 900, decay: 0.008 });
    }
  }

  /** One sample through a pipe that gives part of it back. */
  echo(line, x, back, soft) {
    const e = line.buf[line.i];
    line.lp += soft * (e - line.lp);
    const y = x + back * line.lp;
    line.buf[line.i] = y;
    if (++line.i >= line.buf.length) line.i = 0;
    return y;
  }

  render(left, right, n) {
    const sr = sampleRate;
    const S = this.now;
    const rate = Math.max(0, S.rate);
    const slow = Math.max(rate, 0.05);
    const cont = rate >= 1 ? 1 : Math.sqrt(rate); // steady sounds fade in slow motion
    const revs = (S.rpm / 60) * rate;
    const speedN = Math.min(1.2, S.rpm / 1500);
    const airN = Math.min(1, Math.max(0, S.air) / 3.4);
    // the drum and the silencer take the edge off the exhaust: woolly at idle, harder under load
    const toneA = 1 - Math.exp((-TWO_PI * (230 + 560 * S.load + 0.12 * S.rpm)) / sr);
    const airGain = cont * 0.13 * Math.pow(airN, 0.8);
    const airA = 0.06 + 0.1 * airN;
    const mechGain = cont * 0.03 * Math.min(1, S.rpm / 300) * (0.5 + 0.5 * Math.min(1, speedN));
    // the blower: nineteen vanes on either side, half a pitch apart, and the rush of its air
    const bn = Math.min(1.2, Math.max(0, S.blower) / 8580);
    const whineGain = cont * 0.034 * bn * bn;
    const whineStep = (Math.min(3600, (S.blower / 60) * 19) * slow) / sr;
    const rushGain = cont * 0.07 * bn * bn;
    // forty-four teeth a turn, three times over
    const gearGain = cont * 0.03 * Math.min(1, S.rpm / 400) * (0.4 + 0.6 * S.load);
    const gearStep = (44 * revs) / sr;
    const turnStep = revs / sr;
    const starterGain = S.starter * 0.07;
    const starterStep = ((60 + 0.9 * S.rpm) * slow) / sr;
    const pumpGain = S.pump * 0.012 * cont;
    const pumpStep = (290 * slow) / sr;
    const fanGain = cont * 0.08 * S.fan * S.fan;
    const fanStep = (8 * 25 * Math.max(0.1, S.fan) * slow) / sr;
    const gridGain = cont * 0.06 * S.grid * S.grid;
    const gridStep = (6 * 27 * Math.max(0.1, S.grid) * slow) / sr;
    const fireGain = cont * 4 * S.fire;
    const axleN = Math.min(1, S.axle / 13);
    const axleGain = cont * 0.028 * axleN * (0.3 + 0.7 * S.load);
    const axleStep = (59 * S.axle * slow) / sr;
    const gas = this.gas;
    const [pa, pb, pc] = this.pipes;
    const [r1, r2, r3] = this.ringers;

    for (let k = 0; k < n; k++) {
      // ── exhaust: six pulses a turn into each manifold, up the pipes, and together in the drum ──
      gas[0] = gas[1] = gas[2] = 0;
      this.playPulses(gas);
      // what comes out of a pipe is what went in as long ago as it takes to pass
      const a = pa.buf[pa.i];
      const c = pc.buf[pc.i];
      const b = pb.buf[pb.i];
      pa.buf[pa.i] = gas[0];
      pb.buf[pb.i] = gas[1];
      pc.buf[pc.i] = gas[2];
      if (++pa.i >= pa.buf.length) pa.i = 0;
      if (++pb.i >= pb.buf.length) pb.i = 0;
      if (++pc.i >= pc.buf.length) pc.i = 0;
      pa.lp += 0.3 * (a - pa.lp);
      pc.lp += 0.3 * (c - pc.lp);
      const joined = 0.85 * pa.lp + b + 0.9 * pc.lp;
      const drum = this.echo(this.drum, joined, 0.42, 0.25);
      const stack = this.echo(this.stack, drum, -0.45, 0.3);
      this.toneA += toneA * (stack - this.toneA);
      this.toneB += toneA * (this.toneA - this.toneB);
      let ex = this.toneB * 0.67;
      // rushing gas at the top of the stack, following the pulses
      const mag = Math.abs(ex);
      this.exEnv += (mag > this.exEnv ? 0.02 : 0.001) * (mag - this.exEnv);
      this.hissLp += 0.2 * (this.rand() - this.hissLp);
      this.hissHp += 0.02 * (this.hissLp - this.hissHp);
      ex += (this.hissLp - this.hissHp) * this.exEnv * 0.6;

      // ── combustion: each blow rings the light alloy of the blocks ──
      let hit = 0;
      for (let j = this.blows.length - 1; j >= 0; j--) {
        if (this.blows[j][0]-- <= 0) {
          hit += this.blows[j][1];
          this.blows.splice(j, 1);
        }
      }
      let body = 0;
      for (const r of [r1, r2, r3]) {
        const y = r.c1 * r.y1 + r.c2 * r.y2 + r.amp * hit;
        r.y2 = r.y1;
        r.y1 = y;
        body += y;
      }
      body *= 0.3;

      // ── air into the blower ──
      this.airLp += airA * (this.rand() - this.airLp);
      this.airHp += 0.01 * (this.airLp - this.airHp);
      const air = (this.airLp - this.airHp) * airGain;
      let blower = 0;
      if (whineGain > 0.00005) {
        this.whine += whineStep;
        if (this.whine >= 1) this.whine -= 1;
        this.rushLp += 0.35 * (this.rand() - this.rushLp);
        this.rushHp += 0.08 * (this.rushLp - this.rushHp);
        const ph = this.whine * TWO_PI;
        blower = whineGain * (Math.sin(ph) + 0.35 * Math.sin(2 * ph + 0.8)) + rushGain * (this.rushLp - this.rushHp);
      }

      // ── phasing gears, rising and falling a little as they come round; and the patter of everything that turns ──
      this.gearPhase += gearStep;
      if (this.gearPhase >= 1) this.gearPhase -= 1;
      this.turn += turnStep;
      if (this.turn >= 1) this.turn -= 1;
      const gears = gearGain * Math.sin(this.gearPhase * TWO_PI) * (1 + 0.25 * Math.sin(this.turn * TWO_PI));
      const mw = this.rand();
      this.mechHp = 0.8 * (this.mechHp + mw - this.mechPrev);
      this.mechPrev = mw;
      const mech = this.mechHp * mechGain;

      // ── the generator turning the engine ──
      let starter = 0;
      if (starterGain > 0.0005) {
        this.starterPhase += starterStep;
        if (this.starterPhase >= 1) this.starterPhase -= 1;
        const ph = this.starterPhase * TWO_PI;
        starter = starterGain * (Math.sin(ph) + 0.5 * Math.sin(2 * ph + 0.4) + 0.25 * Math.sin(6 * ph));
      }

      // ── electric pumps ──
      let pump = 0;
      if (pumpGain > 0.0002) {
        this.pumpPhase += pumpStep;
        if (this.pumpPhase >= 1) this.pumpPhase -= 1;
        const ph = this.pumpPhase * TWO_PI;
        this.pumpLp += 0.2 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph + 0.7) + 0.3 * Math.sin(5 * ph) + 0.4 * this.rand() - this.pumpLp);
        pump = this.pumpLp * pumpGain;
      }

      // ── the fan of the radiator, and the one over the resistors ──
      let fan = 0;
      if (fanGain > 0.0002) {
        this.fanPhase += fanStep;
        if (this.fanPhase >= 1) this.fanPhase -= 1;
        this.fanLp += 0.06 * (this.rand() - this.fanLp);
        this.fanHp += 0.004 * (this.fanLp - this.fanHp);
        const ph = this.fanPhase * TWO_PI;
        fan = fanGain * ((this.fanLp - this.fanHp) * (2.2 + 0.6 * Math.sin(ph)) + 0.08 * Math.sin(ph));
      }
      let grid = 0;
      if (gridGain > 0.0002) {
        this.gridPhase += gridStep;
        if (this.gridPhase >= 1) this.gridPhase -= 1;
        this.gridLp += 0.09 * (this.rand() - this.gridLp);
        this.gridHp += 0.006 * (this.gridLp - this.gridHp);
        const ph = this.gridPhase * TWO_PI;
        grid = gridGain * ((this.gridLp - this.gridHp) * (2 + 0.5 * Math.sin(ph)) + 0.07 * Math.sin(ph));
      }

      // ── flames in the stack: a ragged roar ──
      let fire = 0;
      if (fireGain > 0.001) {
        const w = this.rand();
        this.fireA += 0.035 * (w - this.fireA);
        this.fireB += 0.004 * (this.fireA - this.fireB);
        this.fireSlow += 0.0006 * (this.rand() - this.fireSlow);
        fire = fireGain * (this.fireA - this.fireB) * (1 + 22 * Math.abs(this.fireSlow));
      }

      // ── the gears of the driven axle ──
      let axle = 0;
      if (axleGain > 0.0001) {
        this.axlePhase += axleStep;
        if (this.axlePhase >= 1) this.axlePhase -= 1;
        axle = axleGain * Math.sin(this.axlePhase * TWO_PI);
      }

      const extra = this.playThumps();

      // the blower stands at the near end, the resistors and the driven axle to the right, the radiator to the left
      const centre = 0.8 * ex + air + mech + gears + starter + pump + extra + 0.7 * fire;
      left[k] = centre + body + blower + 0.9 * fan + 0.4 * grid + 0.4 * axle;
      right[k] = centre + body + blower + 0.4 * fan + 0.9 * grid + axle;
    }
  }
}

registerProcessor('deltic-engine', DelticProcessor);
