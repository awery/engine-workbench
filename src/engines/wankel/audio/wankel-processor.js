/* global registerProcessor, sampleRate */

import { EngineProcessor, TWO_PI } from '../../shared/processor.js';

/**
 * Sound of the two-rotor engine, synthesised sample by sample on the audio
 * thread.
 *
 * As for the other engines, nothing here is a recording. Each time an apex
 * seal uncovers an exhaust port the simulation says so, and a pressure pulse
 * is fired into that rotor's branch of the manifold. What makes the rotary's
 * voice is how that happens: there is no valve easing open, but a seal wiping
 * across a hole in the wall. The gas is let go at once, the front of the pulse
 * is steep, and the note has the rasp that goes with it. One such pulse for
 * every turn of the shaft comes from each rotor, half a turn apart, as from a
 * four-cylinder engine at the same speed. With only two short pipes, a turbine
 * and little else in the way, most of the rasp gets out. At idle much burned
 * gas stays in the chambers, so that no two pulses are alike and some hardly
 * fire at all: the uneven beat rotary engines are known for comes from the
 * simulation, not from here.
 *
 * On top of that: the compressor's whistle, the rush through the wastegate,
 * the intake, the seals chattering lightly over the housings, the whirr of the
 * gears, the buzzer that warns of too high a speed, detonation, a breaking
 * seal, afterfire, the starter, the fuel pump and the radiator fan.
 */

const N_ROTORS = 2;

class WankelProcessor extends EngineProcessor {
  constructor() {
    super({ figures: { rpm: 0, air: 0, load: 0, starter: 0, pump: 0, fan: 0, turbo: 0, cflow: 0, pr: 1, wg: 0, tflow: 0, running: 0, buzzer: 0, dry: 0 }, seed: 13713, lag: 0.03, stereo: true });
    this.rings = [];
    this.branches = [0.0016, 0.0019].map((seconds) => this.line(seconds));
    this.downpipe = this.line(0.0047);
    this.box = this.line(0.0071);
    this.tail = this.line(0.0029);
    this.into = new Float32Array(N_ROTORS);
    this.heal();
  }

  /** Clear every filter and echo, after which the sound rebuilds from silence. */
  heal() {
    super.heal();
    this.clear(...this.branches, this.downpipe, this.box, this.tail);
    this.rings.length = 0;
    this.turbA = 0;
    this.toneA = this.toneB = this.env = this.hissLp = this.hissHp = 0;
    this.gateLp = this.gateHp = 0;
    this.whooshLp = this.whooshHp = 0;
    this.turn = 0;
    this.intakeLp = this.intakeHp = 0;
    this.sealHp = this.sealPrev = 0;
    this.gearPhase = this.gearLp = 0;
    this.whistlePhase = this.whistlePhase2 = this.wobble = 0;
    this.buzzPhase = this.buzzLp = 0;
    this.starterPhase = this.starterLp = 0;
    this.pumpPhase = this.pumpLp = 0;
    this.fanPhase = this.fanLp = this.fanHp = 0;
  }

  start(ev, offset) {
    const sr = sampleRate;
    const type = ev[0];
    const rotor = Math.min(N_ROTORS - 1, Math.max(0, ev[2] | 0));
    if (type === 0) {
      // a seal uncovers the exhaust port: [0, time, rotor, amplitude, fired]
      const load = this.now.load;
      const len = Math.round(sr * (0.0019 + 0.0026 * (1 - load) + (ev[4] ? 0 : 0.0018)));
      this.pulses.push({ c: rotor, pos: -offset, len, amp: Number(ev[3]) || 0, noise: ev[4] ? 0.45 + 0.35 * load : 0.2 });
    } else if (type === 1) {
      // detonation: [1, time, rotor, intensity]; the long flat chamber rings lower than a round bore, and less purely
      const amp = 0.38 * Math.min(1.5, Math.max(0, Number(ev[3]) || 0));
      this.rings.push({ pos: -offset, amp, f1: 3900 + 120 * rotor, f2: 7700, d1: 0.0042, d2: 0.0026 });
    } else if (type === 2) {
      // afterfire in the manifold: [2, time, rotor, strength]
      const s = Math.min(1.5, Math.max(0, Number(ev[3]) || 0));
      this.pulses.push({ c: rotor, pos: -offset, len: Math.round(sr * 0.008), amp: 2.9 * s, noise: 1.3 });
      this.thumps.push({ pos: -offset, amp: 0.55 * s, f: 88, decay: 0.05 });
    } else if (type === 3) {
      // starter pinion engages
      this.thumps.push({ pos: -offset, amp: 0.4, f: 210, decay: 0.026 });
    } else if (type === 4) {
      // a relay closes: fuel pump or fan
      this.thumps.push({ pos: -offset, amp: 0.11, f: 1300, decay: 0.006 });
    } else if (type === 5) {
      // an apex seal breaks: a crack, and the piece going out through the port
      this.rings.push({ pos: -offset, amp: 0.8, f1: 2600, f2: 5900, d1: 0.012, d2: 0.007 });
      this.rings.push({ pos: -offset - Math.round(sr * 0.021), amp: 0.45, f1: 3300, f2: 6900, d1: 0.008, d2: 0.005 });
      this.bursts.push({ pos: -offset, amp: 0.5, attack: 0.001, decay: 0.03, tone: 0.4, lp: 0 });
    }
  }

  render(left, right, n) {
    const sr = sampleRate;
    const S = this.now;
    const rate = Math.max(0, S.rate);
    const pitch = Math.max(0.05, Math.min(rate, 1)); // rotating parts sound slower in slow motion
    const revs = (Math.max(0, S.rpm) / 60) * rate; // rev/s as heard
    const cont = rate >= 1 ? 1 : Math.sqrt(rate); // steady sounds fade in slow motion
    const load = Math.min(1, Math.max(0, S.load));
    const turnStep = revs / sr;

    // the turbine rounds the pulses off, but its housing is short and wide: part of their edge gets past it
    const tflow = Math.max(0, S.tflow);
    const wg = Math.max(0, S.wg);
    const bypass = Math.min(1, wg / (wg + tflow + 1e-3));
    const turbA = 1 - Math.exp((-TWO_PI * (650 + 1500 * load + 0.16 * S.rpm)) / sr);
    const turbGain = 0.62 * (1 - 0.8 * bypass);
    const edgeGain = 0.2 + 0.34 * bypass;
    const gateRush = cont * 0.12 * Math.min(1, wg / 0.08);
    const whooshGain = cont * 0.14 * Math.min(1, tflow / 0.12) * Math.min(1, Math.max(0, S.turbo) / 120000);
    // tone at the tailpipe: hollow at idle, a hard rasp under load
    const toneA = 1 - Math.exp((-TWO_PI * (520 + 2300 * load + 0.17 * S.rpm)) / sr);

    const airN = Math.min(1, Math.max(0, S.air) / 0.14);
    const intakeGain = cont * 0.2 * Math.pow(airN, 0.75);
    const intakeA = 0.05 + 0.13 * airN;

    // six seals wipe over the housings; without oil they screech
    const dry = Math.min(1, Math.max(0, S.dry));
    const sealGain = cont * (0.012 + 0.06 * dry) * Math.min(1, S.rpm / 700) * (1 - 0.6 * Math.min(1, S.rpm / 6000));
    // rotor gears, oil pump chain and belts
    const gearGain = cont * 0.016 * Math.min(1, S.rpm / 2500);
    const gearStep = ((Math.max(0, S.rpm) / 60) * 34 * pitch * (2 / 3)) / sr;

    const turboN = Math.min(1.25, Math.max(0, S.turbo) / 140000);
    const flowN = Math.min(1, Math.max(0, S.cflow) / 0.12);
    const prN = Math.min(1, Math.max(0, S.pr - 1) / 0.8);
    const whistleGain = cont * 0.07 * Math.pow(turboN, 1.5) * (0.25 + 0.75 * flowN) * (0.35 + 0.65 * prN);
    const whistleStep = Math.min(0.42 * sr, (800 + 0.04 * Math.max(0, S.turbo)) * pitch) / sr;

    const buzzGain = 0.05 * Math.min(1, Math.max(0, S.buzzer)) * (rate > 0 ? 1 : 0);
    const buzzStep = (2050 * pitch) / sr;

    const starterGain = S.starter * 0.14;
    const starterStep = (Math.max(0.5, S.rpm / 60) * 126 * Math.max(rate, 0.05)) / sr;
    const pumpGain = S.pump * 0.007 * cont;
    const pumpStep = (380 * Math.max(rate, 0.05)) / sr;
    const fanGain = cont * 0.1 * S.fan * S.fan;
    const fanStep = (6 * 38 * Math.max(0.1, S.fan) * Math.max(rate, 0.05)) / sr;
    const into = this.into;

    for (let k = 0; k < n; k++) {
      // ── exhaust pulses into their two short branches ──
      into.fill(0);
      this.playPulses(into);
      let collector = 0;
      for (let c = 0; c < N_ROTORS; c++) {
        const br = this.branches[c];
        const echo = br.buf[br.i];
        br.lp += 0.6 * (echo - br.lp);
        const y = into[c] - 0.32 * br.lp;
        br.buf[br.i] = y;
        if (++br.i >= br.buf.length) br.i = 0;
        collector += y;
      }

      // ── the turbine and the wastegate ──
      this.turbA += turbA * (collector - this.turbA);
      this.whooshLp += 0.35 * (this.rand() - this.whooshLp);
      this.whooshHp += 0.05 * (this.whooshLp - this.whooshHp);
      this.gateLp += 0.12 * (this.rand() - this.gateLp);
      this.gateHp += 0.008 * (this.gateLp - this.gateHp);
      const past =
        this.turbA * turbGain +
        collector * edgeGain +
        (this.whooshLp - this.whooshHp) * whooshGain +
        (this.gateLp - this.gateHp) * gateRush * (1 + Math.min(1, Math.abs(collector)));

      // ── down pipe, silencer box, tailpipe ──
      const dp = this.downpipe;
      const de = dp.buf[dp.i];
      dp.lp += 0.4 * (de - dp.lp);
      const dy = past - 0.42 * dp.lp;
      dp.buf[dp.i] = dy;
      if (++dp.i >= dp.buf.length) dp.i = 0;
      const box = this.box;
      const be = box.buf[box.i];
      box.lp += 0.3 * (be - box.lp);
      const by = dy + 0.42 * box.lp;
      box.buf[box.i] = by;
      if (++box.i >= box.buf.length) box.i = 0;
      const tp = this.tail;
      const te = tp.buf[tp.i];
      tp.lp += 0.4 * (te - tp.lp);
      const ty = by - 0.45 * tp.lp;
      tp.buf[tp.i] = ty;
      if (++tp.i >= tp.buf.length) tp.i = 0;
      this.toneA += toneA * (ty - this.toneA);
      this.toneB += toneA * (this.toneA - this.toneB);
      let ex = this.toneB;
      const mag = Math.abs(ex);
      this.env += (mag > this.env ? 0.03 : 0.002) * (mag - this.env);
      this.hissLp += 0.32 * (this.rand() - this.hissLp);
      this.hissHp += 0.03 * (this.hissLp - this.hissHp);
      ex += (this.hissLp - this.hissHp) * this.env * 0.75;

      // ── the shaft: two intakes and two flanks' worth of seals to a turn ──
      this.turn += turnStep;
      if (this.turn >= 1) this.turn -= 1;
      const beat = this.turn * TWO_PI;
      this.intakeLp += intakeA * (this.rand() - this.intakeLp);
      this.intakeHp += 0.01 * (this.intakeLp - this.intakeHp);
      const intake = (this.intakeLp - this.intakeHp) * intakeGain * (0.72 + 0.28 * Math.sin(2 * beat));

      const w = this.rand();
      this.sealHp = 0.6 * (this.sealHp + w - this.sealPrev);
      this.sealPrev = w;
      const wipe = 0.5 + 0.5 * Math.sin(2 * beat + 1);
      const seals = this.sealHp * sealGain * (0.3 + 0.7 * wipe * wipe * wipe);

      this.gearPhase += gearStep;
      if (this.gearPhase >= 1) this.gearPhase -= 1;
      this.gearLp += 0.25 * (Math.sin(this.gearPhase * TWO_PI) + 0.4 * Math.sin(2 * this.gearPhase * TWO_PI) + 0.3 * w - this.gearLp);
      const gears = this.gearLp * gearGain;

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

      // ── the buzzer in the dashboard ──
      let buzz = 0;
      if (buzzGain > 1e-4) {
        this.buzzPhase += buzzStep;
        if (this.buzzPhase >= 1) this.buzzPhase -= 1;
        this.buzzLp += 0.4 * ((this.buzzPhase < 0.5 ? 1 : -1) - this.buzzLp);
        buzz = this.buzzLp * buzzGain;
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

      // ── fuel pump in the tank ──
      let pump = 0;
      if (pumpGain > 0.0002) {
        this.pumpPhase += pumpStep;
        if (this.pumpPhase >= 1) this.pumpPhase -= 1;
        const ph = this.pumpPhase * TWO_PI;
        this.pumpLp += 0.2 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph + 0.7) + 0.3 * Math.sin(5 * ph) + 0.4 * this.rand() - this.pumpLp);
        pump = this.pumpLp * pumpGain;
      }

      // ── radiator fan ──
      let fan = 0;
      if (fanGain > 0.0002) {
        this.fanPhase += fanStep;
        if (this.fanPhase >= 1) this.fanPhase -= 1;
        this.fanLp += 0.07 * (this.rand() - this.fanLp);
        this.fanHp += 0.004 * (this.fanLp - this.fanHp);
        const ph = this.fanPhase * TWO_PI;
        fan = fanGain * ((this.fanLp - this.fanHp) * (2.2 + 0.6 * Math.sin(ph)) + 0.09 * Math.sin(ph) + 0.04 * Math.sin(2 * ph + 1));
      }

      // ── detonation, a breaking seal, low thumps ──
      let extra = 0;
      for (let j = this.rings.length - 1; j >= 0; j--) {
        const g = this.rings[j];
        if (g.pos >= 0) {
          const t = g.pos / sr;
          extra += g.amp * (Math.sin(TWO_PI * g.f1 * t) * Math.exp(-t / g.d1) + 0.5 * Math.sin(TWO_PI * g.f2 * t) * Math.exp(-t / g.d2));
          if (t > 8 * g.d1) this.rings.splice(j, 1);
        }
        g.pos++;
      }
      extra += this.playThumps() + this.playBursts();

      // one tailpipe, heard in the middle; the turbocharger and the intake stand to the left of it
      const centre = ex * 0.95 + seals + gears + buzz + starter + pump + fan + extra;
      const side = intake + whistle;
      left[k] = centre + 0.62 * side;
      right[k] = centre + 0.42 * side;
    }
  }
}

registerProcessor('wankel-engine', WankelProcessor);
