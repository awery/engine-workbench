/* global registerProcessor, sampleRate */

import { EngineProcessor, TWO_PI } from '../../shared/processor.js';

/**
 * Sound of the steam locomotive, synthesised sample by sample on the audio
 * thread. Nothing here is a recording.
 *
 * A steam engine is heard by its breath. Each time a valve opens an end of a
 * cylinder to the exhaust, the steam that is still pressed together in it
 * rushes up the blast pipe and out of the chimney: six times a turn with
 * three cylinders. The simulation reports each of these beats with its time
 * and the pressure behind it, so a long cut-off barks, a short one purrs, and
 * a worn valve gear limps. Chimney and smokebox give the beats their colour.
 * Over them lie the steady jets (blower, safety valves, cocks, injectors),
 * the rods and the rollers beneath, and the whistle.
 */

/**
 * The note of the whistle at full pressure, Hz. A bell closed at its top is a
 * quarter of a wave long: 12 cm here, and 2 more for the open mouth beneath
 * it, in steam mixed with air, where sound does some 450 m/s.
 */
const NOTE = 800;
/** Strength of the note and its overtones. In a pipe closed at one end the odd ones are the strong ones. */
const OVERTONES = [1, 0.2, 0.55, 0.12, 0.3, 0.06, 0.15];
/** Where in its swing each of them starts, so that their peaks do not all fall together. */
const SHIFT = [0, 1.3, 2.4, 0.7, 4.1, 5.2, 3.3];

class SteamProcessor extends EngineProcessor {
  constructor() {
    super({ figures: { rpm: 0, steam: 0, blower: 0, safety: 0, cocks: 0, injector: 0, exhaustInjector: 0, whistle: 0, draught: 0, train: 0, plug: 0, coast: 0, loose: 0, brake: 0 }, seed: 604472, lag: 0.035, stereo: true, drive: 0.919172, keep: 0.9991 });
    this.puffs = [];
    // the way up the chimney and back, and the smokebox beneath it
    this.chimney = this.line(0.0083);
    this.box = this.line(0.0121);
    // the walls of the testing plant, which only the whistle is loud enough to wake
    this.hall = [0.0437, 0.0531, 0.0617, 0.0713].map((s) => this.line(s));
    this.heal();
  }

  /** Clear every filter and echo, after which the sound rebuilds from silence. */
  heal() {
    super.heal();
    this.clear(this.chimney, this.box);
    this.puffs.length = 0;
    this.air1 = this.air2 = this.air3 = 0;
    this.jetLp = this.jetHp = this.jetLpR = this.jetHpR = 0;
    this.blowLp = this.blowHp = 0;
    this.cockLp = this.cockHp = 0;
    this.injLp = this.injBand = 0;
    this.fireLp = this.fireLp2 = 0;
    this.rollLp = this.rollLp2 = 0;
    this.clankPhase = 0;
    this.turn = 0;
    this.warble = 0;
    this.hushWhistle();
    this.squealPhase = 0;
  }

  /** The whistle and its echo, back to silence. */
  hushWhistle() {
    this.clear(...this.hall);
    this.echoLeft = 0;
    this.blow = this.speak = this.bell = 0;
    this.drift = this.flutter = 0;
    this.breathLp = this.breathBand = this.edgeLp = this.edgeBand = 0;
    this.hissLp = this.hissHp = this.hissLpR = this.hissHpR = 0;
  }

  start(ev, offset) {
    const sr = sampleRate;
    const type = ev[0];
    if (type === 0) {
      // a beat: [0, time, cylinder, strength, seconds it takes]
      const amp = Math.min(1.5, ev[3]);
      // each cylinder's pipe is a little different, which is what gives a three-cylinder engine its lilt
      this.puffs.push({ pos: -offset, len: Math.max(200, Math.round(sr * ev[4])), amp, tone: [1, 0.86, 1.08][ev[2] | 0] || 1, lp: 0, lp2: 0, hp: 0 });
      if (this.puffs.length > 24) this.puffs.shift();
    } else if (type === 1) {
      // water caught between piston and cover: [1, time, strength]
      const a = Math.min(1, ev[2]);
      this.thumps.push({ pos: -offset, amp: 0.95 * a, f: 74, decay: 0.09 }, { pos: -offset, amp: 0.5 * a, f: 412, decay: 0.03 }, { pos: -offset, amp: 0.32 * a, f: 1130, decay: 0.05 });
    } else if (type === 2) {
      // flames out of the fire hole: [2, time]
      this.thumps.push({ pos: -offset, amp: 0.8, f: 46, decay: 0.16 });
      this.puffs.push({ pos: -offset, len: Math.round(sr * 0.9), amp: 1.1, tone: 0.45, lp: 0, lp2: 0, hp: 0 });
    } else if (type === 3) {
      // a safety valve lifts with a crack, or a fusible plug lets go: [3, time, strength]
      this.thumps.push({ pos: -offset, amp: 0.5 * ev[2], f: 190, decay: 0.03 }, { pos: -offset, amp: 0.3 * ev[2], f: 720, decay: 0.012 });
    }
  }

  render(left, right, n) {
    const sr = sampleRate;
    const S = this.now;
    const rate = Math.max(0, S.rate);
    const cont = rate >= 1 ? 1 : Math.sqrt(rate); // steady sounds fade in slow motion
    const revs = (S.rpm / 60) * rate;
    const turnStep = revs / sr;
    const quick = Math.min(1, S.rpm / 380);
    const steamGain = cont * 0.3 * Math.pow(Math.min(1.2, S.steam), 1.3) * (0.25 + 0.75 * quick);
    const blowGain = cont * 0.11 * Math.pow(S.blower, 0.8);
    const safetyGain = cont * 0.42 * S.safety;
    const plugGain = cont * 0.4 * S.plug;
    const cockGain = cont * 0.5 * Math.pow(S.cocks, 0.7);
    const injGain = cont * 0.05 * S.injector;
    const exInjGain = cont * 0.028 * S.exhaustInjector;
    const fireGain = cont * 0.34 * S.draught;
    const rollGain = cont * 0.62 * Math.min(1.2, S.train) * (0.4 + 0.6 * S.train);
    // six times a turn the push on a big end turns round. A sound engine takes it up on its film of oil: a dull knock,
    // plain at a walk and lost under the blast at speed. With the regulator shut there is no steam to cushion it
    const moving = cont * Math.min(1, S.rpm / 25);
    const knockGain = moving * (0.035 + 0.05 * S.coast) * (1 - 0.6 * quick);
    const clinkShare = 0.42 * (1 - quick) * (1 - quick);
    // something bent strikes metal on metal
    const clankGain = moving * 0.5 * Math.sqrt(S.loose);
    const chimneyBack = 0.5;
    // so wide a pipe sends back only what is lower than some 400 Hz; the rest leaves at the top, or it would ring like a tin
    const dull = 1 - Math.exp((-TWO_PI * 380) / sr);
    // at a walk every beat bursts out and dies away by itself; at speed each rises out of the one before, and they run together into a roar
    const merged = Math.min(1, Math.max(0, (6 * revs - 11) / 16));
    const front = 420 * (1 - 0.7 * merged);
    const fall = 3.6 - 2.8 * merged;
    const dulling = 2.6 - 2.2 * merged;
    const beatGain = 1 - 0.3 * merged;
    const puffs = this.puffs;

    for (let k = 0; k < n; k++) {
      // ── the beats ──
      let puff = 0;
      for (let j = puffs.length - 1; j >= 0; j--) {
        const p = puffs[j];
        if (p.pos >= 0) {
          const x = p.pos / p.len;
          // a sharp front, then the cylinder empties
          const env = (1 - Math.exp((-p.pos / sr) * front)) * Math.exp(-fall * x) * (1 - x);
          // the harder the rush, the brighter it is, and it dulls as it dies away
          const cut = Math.min(0.9, (TWO_PI * p.tone * (260 + 2100 * p.amp * Math.exp(-dulling * x))) / sr);
          const w = this.rand();
          p.lp += cut * (w - p.lp);
          p.lp2 += cut * (p.lp - p.lp2);
          p.hp += 0.012 * (p.lp2 - p.hp);
          // a push of air under the noise: what is felt in the chest standing beside it
          const push = Math.sin(Math.PI * Math.sqrt(Math.min(1, x * 2.2))) * (x < 0.4546 ? 1 : 0);
          puff += beatGain * p.amp * env * ((p.lp2 - p.hp) * (2.2 + 1.2 * (1 - p.amp)) + 0.32 * push);
        }
        if (++p.pos >= p.len) puffs.splice(j, 1);
      }
      // when the beats run together, the steady roar of the blast is left between them
      this.air1 += 0.16 * (this.rand() - this.air1);
      this.air2 += 0.16 * (this.air1 - this.air2);
      this.air3 += 0.01 * (this.air2 - this.air3);
      const roar = (this.air2 - this.air3) * steamGain * 1.5;
      const bx = this.box;
      const be = bx.buf[bx.i];
      bx.lp += dull * (be - bx.lp);
      const by = puff + 0.38 * bx.lp;
      bx.buf[bx.i] = by;
      if (++bx.i >= bx.buf.length) bx.i = 0;
      const ch = this.chimney;
      const ce = ch.buf[ch.i];
      ch.lp += dull * (ce - ch.lp);
      // open at its top: what comes back is turned round
      const cy = by + roar - chimneyBack * ch.lp;
      ch.buf[ch.i] = cy;
      if (++ch.i >= ch.buf.length) ch.i = 0;
      const exhaust = cy * 0.95;

      // ── safety valves, or steam through a melted plug: a wide, tearing hiss ──
      let jetL = 0;
      let jetR = 0;
      const jetGain = safetyGain + plugGain;
      if (jetGain > 0.0005) {
        this.jetLp += 0.62 * (this.rand() - this.jetLp);
        this.jetHp += 0.09 * (this.jetLp - this.jetHp);
        this.jetLpR += 0.62 * (this.rand() - this.jetLpR);
        this.jetHpR += 0.09 * (this.jetLpR - this.jetHpR);
        const rip = 0.8 + 0.4 * Math.abs(this.air2) * 2;
        jetL = (this.jetLp - this.jetHp) * jetGain * rip;
        jetR = (this.jetLpR - this.jetHpR) * jetGain * rip;
      }

      // ── blower: a softer hiss up the chimney ──
      this.blowLp += 0.24 * (this.rand() - this.blowLp);
      this.blowHp += 0.035 * (this.blowLp - this.blowHp);
      const blow = (this.blowLp - this.blowHp) * blowGain * 1.9;

      // ── cocks: hissing in time with the pistons ──
      this.turn += turnStep;
      if (this.turn >= 1) this.turn -= 1;
      let cock = 0;
      if (cockGain > 0.0005) {
        this.cockLp += 0.5 * (this.rand() - this.cockLp);
        this.cockHp += 0.14 * (this.cockLp - this.cockHp);
        const s = Math.sin(this.turn * TWO_PI * 3);
        cock = (this.cockLp - this.cockHp) * cockGain * (0.55 + 0.45 * s * s);
      }

      // ── injectors: water and steam singing in the cones ──
      let inject = 0;
      if (injGain + exInjGain > 0.0003) {
        this.warble += (5.3 * rate) / sr;
        if (this.warble >= 1) this.warble -= 1;
        const f = 2 * Math.sin((Math.PI * (1850 + 90 * Math.sin(this.warble * TWO_PI))) / sr);
        const w = this.rand();
        this.injLp += f * this.injBand;
        this.injBand += f * (w - this.injLp - 0.22 * this.injBand);
        inject = this.injBand * (injGain + exInjGain * 0.7);
      }

      // ── fire: the draught through the grate ──
      this.fireLp += 0.02 * (this.rand() - this.fireLp);
      this.fireLp2 += 0.012 * (this.fireLp - this.fireLp2);
      const fire = this.fireLp2 * fireGain * 6;

      // ── wheels on their rollers ──
      this.rollLp += 0.012 * (this.rand() - this.rollLp);
      this.rollLp2 += 0.02 * (this.rollLp - this.rollLp2);
      const roll = this.rollLp2 * rollGain * 7 * (0.88 + 0.12 * Math.sin(this.turn * TWO_PI));

      // ── rods: six soft knocks a turn, some louder than others, and one hard blow if something is bent ──
      this.clankPhase += turnStep * 6;
      if (this.clankPhase >= 1) {
        this.clankPhase -= 1;
        const which = Math.floor(this.turn * 6) % 6;
        const knock = knockGain * [1, 0.55, 0.8, 0.6, 0.95, 0.5][which] * (0.7 + 0.6 * Math.abs(this.rand()));
        const clank = clankGain * (which === 0 ? 1 : 0.12);
        const ring = knock * clinkShare + clank * 0.42;
        // never quite on the beat: evenly spaced they would run together into a buzz
        const pos = -Math.round(0.004 * sr * Math.abs(this.rand()));
        if (knock + clank > 0.004) this.thumps.push({ pos, amp: knock + clank, f: 96 + 9 * which, decay: 0.03 });
        if (ring > 0.002) this.thumps.push({ pos, amp: ring, f: 905 + 71 * which, decay: 0.022 }, { pos, amp: ring * 0.48, f: 2210 + 130 * which, decay: 0.012 });
      }
      const thump = this.playThumps(7);

      // ── brake blocks on the tyres ──
      let squeal = 0;
      if (S.brake > 0.01) {
        this.squealPhase += (430 + 14 * this.air2) / sr;
        if (this.squealPhase >= 1) this.squealPhase -= 1;
        squeal = cont * S.brake * (0.03 * Math.sin(this.squealPhase * TWO_PI) * (0.6 + this.air2) + 0.12 * (this.cockHp + this.blowHp));
      }

      const mid = exhaust + blow + fire + roll + inject * 0.8;
      left[k] = mid + jetL + cock * 1.05 + thump * 0.92 + squeal;
      right[k] = mid + jetR + cock * 0.8 + thump * 1.05 + squeal * 0.8;
    }
    this.playWhistle(left, right, n, cont);
  }

  /**
   * The whistle: a ring of steam blown across the lip of a bell. The steam is
   * heard before the bell speaks; the note then climbs into place as the
   * pressure under it builds up, wavers with the rush that feeds it, and sinks
   * away when the valve is shut. The walls answer for a second longer.
   */
  playWhistle(left, right, n, cont) {
    const sr = sampleRate;
    const want = this.now.whistle;
    if (want > 0.003) this.echoLeft = 2.5 * sr;
    else if (this.echoLeft <= 0) return;
    else if ((this.echoLeft -= n) <= 0) return this.hushWhistle();

    const opening = 1 - Math.exp(-1 / (0.03 * sr));
    const closing = 1 - Math.exp(-1 / (0.1 * sr));
    const speaking = 1 - Math.exp(-1 / (0.045 * sr));
    // noise that wanders a few times a second, and noise that trembles; both brought up to swing about ±1
    const slow = (TWO_PI * 5) / sr;
    const fast = (TWO_PI * 55) / sr;
    const slowUp = 1.73 * Math.sqrt(2 / slow);
    const fastUp = 1.73 * Math.sqrt(2 / fast);
    // the breath of the steam, coloured by the bell: round its note and round the strongest overtone
    const at = NOTE * (0.82 + 0.18 * Math.min(1.1, this.blow));
    const f1 = 2 * Math.sin((Math.PI * at) / sr);
    const f3 = 2 * Math.sin((Math.PI * 3.03 * at) / sr);
    const hall = this.hall;

    for (let k = 0; k < n; k++) {
      this.blow += (want - this.blow) * (want > this.blow ? opening : closing);
      const blow = this.blow;
      this.speak += (Math.max(0, (blow - 0.12) / 0.88) - this.speak) * speaking;
      this.drift += slow * (this.rand() - this.drift);
      this.flutter += fast * (this.rand() - this.flutter);
      const drift = this.drift * slowUp;
      const flutter = this.flutter * fastUp;

      this.bell += (NOTE * (0.82 + 0.18 * Math.min(1.1, blow)) * (1 + 0.003 * drift + 0.007 * flutter)) / sr;
      if (this.bell >= 1) this.bell -= 1;
      // the harder it is blown, the shriller; most of all while the bell has not quite caught its note
      const shrill = 0.3 + 0.7 * blow * blow + 1.5 * Math.max(0, blow - this.speak);
      let tone = 0;
      for (let h = 0; h < OVERTONES.length; h++) tone += OVERTONES[h] * (h ? shrill : 1) * Math.sin((h + 1) * this.bell * TWO_PI + SHIFT[h]);
      tone *= this.speak * (1 + 0.08 * drift + 0.12 * flutter);

      const w = this.rand();
      this.breathLp += f1 * this.breathBand;
      this.breathBand += f1 * (w - this.breathLp - 0.16 * this.breathBand);
      this.edgeLp += f3 * this.edgeBand;
      this.edgeBand += f3 * (w - this.edgeLp - 0.14 * this.edgeBand);
      this.hissLp += 0.66 * (w - this.hissLp);
      this.hissHp += 0.2 * (this.hissLp - this.hissHp);
      this.hissLpR += 0.66 * (this.rand() - this.hissLpR);
      this.hissHpR += 0.2 * (this.hissLpR - this.hissHpR);
      const voice = cont * (0.36 * tone + blow * (0.1 * this.breathBand + 0.08 * this.edgeBand));
      const hiss = cont * 0.16 * blow;

      // four walls, each passing on what the others send it, duller every time
      let sum = 0;
      for (const l of hall) {
        l.lp += 0.45 * (l.buf[l.i] - l.lp);
        sum += l.lp;
      }
      for (const l of hall) {
        l.buf[l.i] = 0.24 * voice + 0.8 * (l.lp - 0.5 * sum);
        if (++l.i >= l.buf.length) l.i = 0;
      }
      left[k] += voice + hiss * (this.hissLp - this.hissHp) + 0.7 * (hall[0].lp + hall[2].lp);
      right[k] += voice + hiss * (this.hissLpR - this.hissHpR) + 0.7 * (hall[1].lp + hall[3].lp);
    }
  }
}

registerProcessor('steam-engine', SteamProcessor);
