/* global AudioWorkletProcessor, registerProcessor, sampleRate, currentTime */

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

const TWO_PI = Math.PI * 2;

class SteamProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    const sr = sampleRate;
    this.queue = [];
    this.puffs = [];
    this.thumps = [];
    // targets from the main thread and their smoothed values
    this.target = { rpm: 0, steam: 0, blower: 0, safety: 0, cocks: 0, injector: 0, exhaustInjector: 0, whistle: 0, draught: 0, train: 0, plug: 0, coast: 0, brake: 0, rate: 1, gain: 0 };
    this.now = { ...this.target, gain: 0 };
    const line = (seconds) => ({ buf: new Float32Array(Math.ceil(seconds * sr) + 1), i: 0, lp: 0 });
    // the way up the chimney and back, and the smokebox beneath it
    this.chimney = line(0.0083);
    this.box = line(0.0121);
    this.seed = 604472;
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
    for (const l of [this.chimney, this.box]) {
      l.buf.fill(0);
      l.lp = 0;
    }
    this.puffs.length = 0;
    this.thumps.length = 0;
    this.dcL = this.dcPrevL = this.dcR = this.dcPrevR = 0;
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
    this.pipe = [0, 0, 0];
    this.breathLp = this.breathBand = 0;
    this.squealPhase = 0;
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
    const smooth = 1 - Math.exp(-n / (0.035 * sr));
    for (const k in S) S[k] += (T[k] - S[k]) * smooth;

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
    // big ends and axle boxes knock as the push turns round; with the regulator shut there is no steam to cushion it
    const clankGain = cont * Math.min(1, S.rpm / 25) * (0.05 + 0.13 * S.coast + 0.07 * quick);
    const whistleOn = S.whistle;
    const pipes = [618, 624, 1861];
    const chimneyBack = 0.5;
    const puffs = this.puffs;

    for (let k = 0; k < n; k++) {
      // ── the beats ──
      let puff = 0;
      for (let j = puffs.length - 1; j >= 0; j--) {
        const p = puffs[j];
        if (p.pos >= 0) {
          const x = p.pos / p.len;
          // a sharp front, then the cylinder empties
          const env = (1 - Math.exp((-p.pos / sr) * 420)) * Math.exp(-3.6 * x) * (1 - x);
          // the harder the rush, the brighter it is, and it dulls as it dies away
          const cut = Math.min(0.9, (TWO_PI * p.tone * (260 + 2100 * p.amp * Math.exp(-2.6 * x))) / sr);
          const w = this.rand();
          p.lp += cut * (w - p.lp);
          p.lp2 += cut * (p.lp - p.lp2);
          p.hp += 0.012 * (p.lp2 - p.hp);
          // a push of air under the noise: what is felt in the chest standing beside it
          const push = Math.sin(Math.PI * Math.sqrt(Math.min(1, x * 2.2))) * (x < 0.4546 ? 1 : 0);
          puff += p.amp * env * ((p.lp2 - p.hp) * (2.2 + 1.2 * (1 - p.amp)) + 0.32 * push);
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
      bx.lp += 0.22 * (be - bx.lp);
      const by = puff + 0.38 * bx.lp;
      bx.buf[bx.i] = by;
      if (++bx.i >= bx.buf.length) bx.i = 0;
      const ch = this.chimney;
      const ce = ch.buf[ch.i];
      ch.lp += 0.3 * (ce - ch.lp);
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

      // ── rods: six blows a turn, some louder than others ──
      this.clankPhase += turnStep * 6;
      if (this.clankPhase >= 1) {
        this.clankPhase -= 1;
        const which = Math.floor(this.turn * 6) % 6;
        const a = clankGain * [1, 0.55, 0.8, 0.6, 0.95, 0.5][which] * (0.8 + 0.4 * Math.abs(this.rand()));
        if (a > 0.004) {
          this.thumps.push({ pos: 0, amp: a, f: 96 + 9 * which, decay: 0.03 });
          this.thumps.push({ pos: 0, amp: a * 0.42, f: 905 + 71 * which, decay: 0.022 });
          this.thumps.push({ pos: 0, amp: a * 0.2, f: 2210 + 130 * which, decay: 0.012 });
        }
      }
      let thump = 0;
      for (let j = this.thumps.length - 1; j >= 0; j--) {
        const g = this.thumps[j];
        if (g.pos >= 0) {
          const t = g.pos / sr;
          thump += g.amp * Math.sin(TWO_PI * g.f * t) * Math.exp(-t / g.decay);
          if (t > g.decay * 7) this.thumps.splice(j, 1);
        }
        g.pos++;
      }

      // ── whistle: a bell with a ring of steam blown across its edge ──
      let whistle = 0;
      if (whistleOn > 0.003) {
        // the note climbs into place as the steam builds up
        const bend = 0.94 + 0.06 * Math.min(1, whistleOn * 1.25);
        let tone = 0;
        for (let i = 0; i < 3; i++) {
          this.pipe[i] += (pipes[i] * bend) / sr;
          if (this.pipe[i] >= 1) this.pipe[i] -= 1;
          tone += Math.sin(this.pipe[i] * TWO_PI) * [0.5, 0.42, 0.2][i];
        }
        const f = 2 * Math.sin((Math.PI * 1240) / sr);
        this.breathLp += f * this.breathBand;
        this.breathBand += f * (this.rand() - this.breathLp - 0.5 * this.breathBand);
        whistle = whistleOn * cont * 0.3 * (tone * (0.9 + 0.1 * this.breathBand) + 0.16 * this.breathBand);
      }

      // ── brake blocks on the tyres ──
      let squeal = 0;
      if (S.brake > 0.01) {
        this.squealPhase += (430 + 14 * this.air2) / sr;
        if (this.squealPhase >= 1) this.squealPhase -= 1;
        squeal = cont * S.brake * (0.03 * Math.sin(this.squealPhase * TWO_PI) * (0.6 + this.air2) + 0.12 * (this.cockHp + this.blowHp));
      }

      const mid = exhaust + blow + fire + roll + whistle + inject * 0.8;
      let l = mid + jetL + cock * 1.05 + thump * 0.92 + squeal;
      let r = mid + jetR + cock * 0.8 + thump * 1.05 + squeal * 0.8;
      // keep the loudspeaker centred
      this.dcL += 0.0009 * (l - this.dcL);
      this.dcR += 0.0009 * (r - this.dcR);
      l = (l - this.dcL) * S.gain;
      r = (r - this.dcR) * S.gain;
      left[k] = Math.tanh(l * 0.92);
      right[k] = Math.tanh(r * 0.92);
    }
    if (left[n - 1] !== left[n - 1] || right[n - 1] !== right[n - 1]) {
      left.fill(0);
      right.fill(0);
      this.heal();
    }
    return true;
  }
}

registerProcessor('steam-engine', SteamProcessor);
