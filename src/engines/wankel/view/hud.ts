import { clamp } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { setText, toggleClass } from '../../../ui/dom';
import { CHART_W, Folding, Tip, key, probeOn } from '../../shared/charts';
import { div, el, span } from '../../shared/hudDom';
import { HudFit } from '../../shared/hudFit';
import { StrokeTable } from '../../shared/strokeTable';
import { CYCLE, EXHAUST, FIRING_ORDER, FLANKS, INTAKE, N_CH, N_ROTORS, chamberName, cycleDeg } from '../params';
import { BINS, type WankelSim } from '../sim';

/**
 * The rotary engine's overlay.
 *
 * At the top, the six chambers in the order they fire, one every half turn of
 * the shaft, with the stroke each is on and its pressure. Below, two charts
 * that fold away, one open at a time:
 *
 * - the pressure through the cycle, which takes three turns of the shaft: one
 *   line for each rotor, a dot for each chamber where it is now, and under the
 *   axis the time each port is open. No valve closes them, so they overlap.
 * - what a compression tester reads on the six faces of the rotors, the health
 *   of the seals, and the oil they run on. A leaking corner seal shows as two
 *   faces low out of three.
 */

const BAR = 1e5;
const PSI = 6894.76;
const W = CHART_W;

// ── pressure through the cycle ──
const PC = { x0: 34, x1: W - 8, title: 10, top: 28, height: 92 };
const PC_AXIS = PC.top + PC.height;
const PORT_Y = { intake: PC_AXIS + 7, exhaust: PC_AXIS + 14 };
const PC_H = PC_AXIS + 34;
/** The chart begins where the chamber is smallest before it takes in air, like the bars above it. */
const along = (ca: number): number => (ca + CYCLE / 2) % CYCLE;
const pcx = (deg: number): number => PC.x0 + (clamp(deg, 0, CYCLE) / CYCLE) * (PC.x1 - PC.x0);
const SCALE_METRIC = [10, 20, 30, 40, 60, 80, 100].map((v) => v * BAR);
const SCALE_IMPERIAL = [150, 300, 450, 600, 900, 1200, 1500].map((v) => v * PSI);
/** one point of the line for so many trace bins */
const STEP = 3;
const STROKE_NAMES = ['Intake', 'Compression', 'Power', 'Exhaust'];

// ── compression ──
const CC = { x0: 34, x1: W - 8, top: 18, height: 84 };
const CC_AXIS = CC.top + CC.height;
const CC_H = CC_AXIS + 18;
const CC_MAX = 10 * BAR;
/** a warm engine in good order reads above this; below it the housings have to come apart */
const CC_LIMIT = 6 * BAR;
const ccy = (p: number): number => CC_AXIS - (clamp(p, 0, CC_MAX) / CC_MAX) * CC.height;
/** the faces as the mechanic counts them: front rotor 1, 2, 3, then the rear one */
const FACES = Array.from({ length: N_CH }, (_, i) => i).sort((a, b) => chamberName(a).localeCompare(chamberName(b)));

export class WankelHud {
  readonly element: HTMLElement;
  private strokes: StrokeTable;
  private charts: Folding;
  private fit: HudFit;
  private units: UnitSystem = 'metric';

  private pcLines: SVGPathElement[] = [];
  private pcDots: SVGCircleElement[] = [];
  private pcTop: SVGTextElement;
  private pcMid: SVGTextElement;
  private pcTitle: SVGTextElement;
  private pcCross: SVGLineElement;
  private pcTip: Tip;
  private pcProbe = -1;
  private pcScale = 0;

  private ccBars: SVGRectElement[] = [];
  private ccValues: SVGTextElement[] = [];
  private ccTicks: { p: number[]; text: SVGTextElement[]; line: SVGLineElement[] } = { p: [], text: [], line: [] };
  private ccTitle: SVGTextElement;
  private ccNote: HTMLElement;
  private seals: HTMLElement[][] = [];
  private films: HTMLElement[] = [];

  constructor(private sim: WankelSim) {
    const root = (this.element = div('cycle-hud rotary-hud'));
    this.fit = new HudFit(root, ['hud-tight'], 40);
    this.strokes = new StrokeTable(root, {
      title: 'Six chambers, in firing order',
      order: FIRING_ORDER,
      label: chamberName,
      hint: (i) => `${i < FLANKS ? 'Front' : 'Rear'} rotor, face ${chamberName(i)[1]}`,
      strokes: {
        bar: ['intake', 'compression', 'power', 'exhaust'],
        names: { intake: 'Intake', compression: 'Compression', power: 'Power', exhaust: 'Exhaust' },
        hint: 'One cycle of a chamber: one turn of the rotor, three turns of the shaft',
      },
      pressure: 'Pressure in the chamber',
    });
    this.charts = new Folding(root);

    // ── pressure through the cycle ──
    {
      const box = this.charts.add('Pressure and ports', 'Pressure in the chambers of each rotor through the three turns of a cycle, and when each port is open');
      const svg = el('svg', { viewBox: `0 0 ${W} ${PC_H}`, width: W, height: PC_H, class: 'map-svg', tabindex: 0, role: 'img' });
      svg.setAttribute('aria-label', 'Chamber pressure against shaft angle over one cycle of 1080 degrees, one line for each rotor, with the time during which the intake and exhaust ports are open');
      box.append(svg);
      STROKE_NAMES.forEach((name, i) => {
        const x = pcx(270 * i);
        if (i) el('line', { x1: x, x2: x, y1: PC.top - 4, y2: PC_AXIS, class: 'map-grid' }, svg);
        el('text', { x: pcx(270 * i + 135), y: PC.top - 7, class: 'map-tick', 'text-anchor': 'middle' }, svg).textContent = name;
      });
      this.pcTitle = el('text', { x: W - 8, y: PC.title - 1, class: 'map-title', 'text-anchor': 'end' }, svg);
      el('line', { x1: PC.x0, x2: PC.x1, y1: PC.top, y2: PC.top, class: 'map-grid' }, svg);
      el('line', { x1: PC.x0, x2: PC.x1, y1: PC.top + PC.height / 2, y2: PC.top + PC.height / 2, class: 'map-grid' }, svg);
      el('line', { x1: PC.x0, x2: PC.x1, y1: PC_AXIS, y2: PC_AXIS, class: 'map-axis' }, svg);
      this.pcTop = el('text', { x: PC.x0 - 5, y: PC.top + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg);
      this.pcMid = el('text', { x: PC.x0 - 5, y: PC.top + PC.height / 2 + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg);
      el('text', { x: PC.x0 - 5, y: PC_AXIS + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg).textContent = '0';
      const open = (cls: 'intake' | 'exhaust', from: number, to: number): void => {
        const a = along(from);
        const b = along(to);
        for (const [p, q] of a < b ? [[a, b]] : [[a, CYCLE], [0, b]]) el('rect', { x: pcx(p), width: pcx(q) - pcx(p), y: PORT_Y[cls], height: 4, class: `rotary-port ${cls}` }, svg);
      };
      open('intake', INTAKE.open, INTAKE.close);
      open('exhaust', EXHAUST.open, EXHAUST.close);
      for (const deg of [0, 360, 720, 1080]) el('text', { x: pcx(deg), y: PC_H - 4, class: 'map-tick', 'text-anchor': deg === 1080 ? 'end' : 'middle' }, svg).textContent = `${deg}°`;
      for (let r = 0; r < N_ROTORS; r++) this.pcLines.push(el('path', { class: `rotary-line r${r}` }, svg));
      this.pcCross = el('line', { class: 'map-cross', y1: PC.top, y2: PC_AXIS, visibility: 'hidden' }, svg);
      for (let i = 0; i < N_CH; i++) this.pcDots.push(el('circle', { class: `rotary-dot r${Math.floor(i / FLANKS)}`, r: 3.5 }, svg));
      const keys = div('cycle-legend', undefined, box);
      key(keys, 'rotary-r0', 'Front rotor');
      key(keys, 'rotary-r1', 'Rear rotor');
      key(keys, 'rotary-in', 'Intake open');
      key(keys, 'rotary-ex', 'Exhaust open');
      this.pcTip = new Tip(box, 'pulse-tip', [
        { key: 'r0', name: 'Front rotor' },
        { key: 'r1', name: 'Rear rotor' },
      ]);
      probeOn(svg, PC.x0, PC.x1, () => 0.5, 10 / CYCLE, (f) => {
        this.pcProbe = f < 0 ? -1 : f * CYCLE;
        this.drawProbe();
      });
    }

    // ── compression and seals ──
    {
      const box = this.charts.add('Compression and seals', 'What a compression tester reads on each face of the two rotors, and the state of the seals at their corners');
      const svg = el('svg', { viewBox: `0 0 ${W} ${CC_H}`, width: W, height: CC_H, class: 'map-svg', role: 'img' });
      svg.setAttribute('aria-label', 'Compression pressure of the six chambers, measured while cranking');
      box.append(svg);
      this.ccTitle = el('text', { x: CC.x0, y: 9, class: 'map-label' }, svg);
      for (let i = 0; i < 2; i++) {
        this.ccTicks.line.push(el('line', { x1: CC.x0, x2: CC.x1, class: 'map-grid' }, svg));
        this.ccTicks.text.push(el('text', { x: CC.x0 - 5, class: 'map-tick', 'text-anchor': 'end' }, svg));
      }
      const gap = (CC.x1 - CC.x0) / N_CH;
      FACES.forEach((i, k) => {
        const x = CC.x0 + gap * (k + 0.5) + (k < FLANKS ? -3 : 3);
        this.ccBars[i] = el('rect', { x: x - 11, width: 22, y: CC_AXIS, height: 0, rx: 2, class: `rotary-bar r${Math.floor(i / FLANKS)}` }, svg);
        this.ccValues[i] = el('text', { x, class: 'map-label', 'text-anchor': 'middle' }, svg);
        el('text', { x, y: CC_AXIS + 13, class: 'map-tick', 'text-anchor': 'middle' }, svg).textContent = chamberName(i);
      });
      el('line', { x1: CC.x0, x2: CC.x1, y1: ccy(CC_LIMIT), y2: ccy(CC_LIMIT), class: 'map-surge' }, svg);
      el('line', { x1: CC.x0, x2: CC.x1, y1: CC_AXIS, y2: CC_AXIS, class: 'map-axis' }, svg);
      const keys = div('cycle-legend', undefined, box);
      key(keys, 'asked', 'Lowest that will do');
      this.ccNote = div('i4-readout', undefined, box);
      for (let r = 0; r < N_ROTORS; r++) {
        const row = div('rotary-seals', undefined, box);
        span('rotary-seals-name', r ? 'Rear seals' : 'Front seals', row);
        this.seals.push(
          Array.from({ length: FLANKS }, (_, k) => {
            const s = span('rotary-seal', undefined, row);
            // the seal at a corner parts the face behind it from the face ahead
            s.title = `The seal between faces ${chamberName(FLANKS * r + ((k + 2) % 3))} and ${chamberName(FLANKS * r + k)}`;
            return s;
          }),
        );
        this.films.push(span('rotary-film', undefined, row));
        this.films[r].title = 'Oil film the seals run on';
      }
    }
    this.charts.open(window.innerWidth >= 1800 && window.innerHeight >= 900 ? 0 : -1);
  }

  update(units: UnitSystem, viewTheta: number, bins: number[]): void {
    const sim = this.sim;
    this.units = units;
    const at = Array.from({ length: N_CH }, (_, i) => cycleDeg(viewTheta, i));
    // the table counts in the 720 degrees of a piston engine's cycle
    this.strokes.update(units, { cyl: sim.ch, amb: sim.amb }, bins, (i) => at[i] / 1.5);
    for (const r of this.strokes.rows) toggleClass(r.row, 'dead', sim.running && sim.ch[r.cyl].fireRate < 0.35 && !sim.fuelCut);
    if (this.charts.isOpen(0)) this.updatePressure(units, at);
    if (this.charts.isOpen(1)) this.updateCompression(units);
    this.fit.update(this.charts.anyOpen);
  }

  /** Pressure of a rotor's chambers at a point of their cycle (deg): the mean of the three faces, and of the bins about it. */
  private pressure(rotor: number, ca: number): number {
    const b = Math.floor((ca / CYCLE) * BINS);
    let sum = 0;
    let n = 0;
    for (let k = 0; k < FLANKS; k++) {
      const tr = this.sim.ch[FLANKS * rotor + k].trP;
      for (const d of [-1, 0, 1]) {
        const p = tr[(b + d + BINS) % BINS];
        if (!(p > 0)) continue;
        sum += p;
        n++;
      }
    }
    return n ? sum / n : this.sim.amb.p;
  }

  private pcy(p: number): number {
    return PC_AXIS - (clamp(p, 0, this.pcScale) / this.pcScale) * PC.height;
  }

  private updatePressure(units: UnitSystem, at: number[]): void {
    const lines = Array.from({ length: N_ROTORS }, (_, r) => {
      const pts: number[] = [];
      for (let b = 0; b <= BINS; b += STEP) pts.push(this.pressure(r, ((b / BINS) * CYCLE + CYCLE / 2) % CYCLE));
      return pts;
    });
    const peak = Math.max(...lines.map((l) => Math.max(...l)));
    const steps = units === 'imperial' ? SCALE_IMPERIAL : SCALE_METRIC;
    const wanted = steps.find((s) => peak <= s) ?? steps[steps.length - 1];
    // up at once, down only when the peaks have fallen well below the next figure
    if (!steps.includes(this.pcScale) || wanted > this.pcScale || peak < 0.8 * wanted) this.pcScale = wanted;
    const unit = units === 'imperial' ? PSI : BAR;
    setText(this.pcTitle, `Pressure, ${units === 'imperial' ? 'psi' : 'bar'}, by shaft angle`);
    setText(this.pcTop, (this.pcScale / unit).toFixed(0));
    setText(this.pcMid, (this.pcScale / unit / 2).toFixed(0));
    lines.forEach((l, r) => {
      const d = l.map((p, i) => `${i ? 'L' : 'M'}${pcx(((i * STEP) / BINS) * CYCLE).toFixed(1)} ${this.pcy(p).toFixed(1)}`).join('');
      this.pcLines[r].setAttribute('d', d);
    });
    at.forEach((ca, i) => {
      this.pcDots[i].setAttribute('cx', pcx(along(ca)).toFixed(1));
      this.pcDots[i].setAttribute('cy', this.pcy(this.pressure(Math.floor(i / FLANKS), ca)).toFixed(1));
    });
    if (this.pcProbe >= 0) this.drawProbe();
  }

  private drawProbe(): void {
    const deg = this.pcProbe;
    const shown = deg >= 0;
    this.pcCross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.pcTip.element.hidden = !shown;
    if (!shown) return;
    const x = pcx(deg);
    this.pcCross.setAttribute('x1', x.toFixed(1));
    this.pcCross.setAttribute('x2', x.toFixed(1));
    this.pcTip.head.textContent = `${STROKE_NAMES[Math.min(3, Math.floor(deg / 270))]}, ${Math.round(deg)}°`;
    for (let r = 0; r < N_ROTORS; r++) this.pcTip.set(r, formatValue(this.pressure(r, (deg + CYCLE / 2) % CYCLE), 'pressure', this.units, 1));
    this.pcTip.place(x);
  }

  private updateCompression(units: UnitSystem): void {
    const sim = this.sim;
    const imperial = units === 'imperial';
    const unit = imperial ? PSI : BAR;
    setText(this.ccTitle, `Compression, ${imperial ? 'psi' : 'bar'}`);
    (imperial ? [60 * PSI, 120 * PSI] : [4 * BAR, 8 * BAR]).forEach((p, i) => {
      const y = ccy(p);
      this.ccTicks.line[i].setAttribute('y1', y.toFixed(1));
      this.ccTicks.line[i].setAttribute('y2', y.toFixed(1));
      this.ccTicks.text[i].setAttribute('y', (y + 3.5).toFixed(1));
      setText(this.ccTicks.text[i], (p / unit).toFixed(0));
    });
    let measured = false;
    for (let i = 0; i < N_CH; i++) {
      const p = sim.ch[i].compression;
      if (p > 0) measured = true;
      const y = ccy(p);
      this.ccBars[i].setAttribute('y', y.toFixed(1));
      this.ccBars[i].setAttribute('height', (CC_AXIS - y).toFixed(1));
      this.ccBars[i].classList.toggle('low', p < CC_LIMIT);
      this.ccValues[i].setAttribute('y', (y - 4).toFixed(1));
      setText(this.ccValues[i], p > 0 ? (p / unit).toFixed(imperial ? 0 : 1) : '');
    }
    setText(this.ccNote, measured ? 'From the last cranking without fire' : 'Not measured yet: crank with TEST on, pedal to the floor');
    sim.rot.forEach((rot, r) => {
      rot.wear.forEach((w, k) => {
        const s = this.seals[r][k];
        const text = rot.broken[k] ? 'broken' : w < 0.02 ? 'new' : w > 0.98 ? 'worn' : `${Math.round((1 - w) * 100)} %`;
        setText(s, text);
        s.classList.toggle('bad', rot.broken[k] || w > 0.5);
      });
      setText(this.films[r], `oil ${Math.round(clamp(rot.film, 0, 1) * 100)} %`);
      this.films[r].classList.toggle('bad', rot.film < 0.4);
    });
  }
}
