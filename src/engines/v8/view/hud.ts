import { clamp } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { BANK, EXHAUST, FIRE_ANGLE, FIRING_ORDER, N_CYL, bankIntervals, cycleAngleDeg, strokeOf } from '../params';
import { BINS, type V8Sim } from '../sim';

/**
 * The V8's overlay: which stroke each cylinder is on, in the order they fire,
 * and what that order does to the two exhaust manifolds.
 *
 * The eight cylinders fire evenly, one every ninety degrees. But the crank
 * pins of a cross-plane shaft send them to the two banks unevenly: each bank
 * gets two pulses close together, a long gap, then two more. The lower half
 * of the display shows the pressure in each bank's collector through one
 * cycle, with the number of each cylinder where its exhaust valve opens.
 */

const SVG = 'http://www.w3.org/2000/svg';
const STROKE_LABEL = { intake: 'Intake', compression: 'Compression', power: 'Power', exhaust: 'Exhaust' } as const;
const BANK_NAME = ['Left bank', 'Right bank'];

// the pulse chart, in px: two panels on one scale of crank angle and one of pressure
const W = 298;
const PANEL = { title: 10, labels: 23, top: 27, height: 32, pitch: 66 };
const PLOT = { x0: 34, x1: W - 8 };
const H = PANEL.pitch * 2 + 24;
const POINTS = BINS / 2;
/** how far below ambient the scale reaches, as a fraction of how far above */
const BELOW = 0.3;
const sx = (deg: number) => PLOT.x0 + (clamp(deg, 0, 720) / 720) * (PLOT.x1 - PLOT.x0);

function el<T extends keyof SVGElementTagNameMap>(tag: T, attrs: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[T] {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.append(e);
  return e;
}

function div(className: string, text?: string, parent?: Element): HTMLDivElement {
  const d = document.createElement('div');
  d.className = className;
  if (text !== undefined) d.textContent = text;
  parent?.append(d);
  return d;
}

function span(className: string, text?: string, parent?: Element): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = className;
  if (text !== undefined) s.textContent = text;
  parent?.append(s);
  return s;
}

/** The next round figure above a pressure in Pa, for the top of the scale. */
function roundUp(pa: number, steps: number[]): number {
  for (const s of steps) if (pa <= s) return s;
  return steps[steps.length - 1];
}
const SCALE_METRIC = [2e3, 5e3, 10e3, 20e3, 50e3, 100e3, 200e3, 500e3];
const PSI = 6894.76;
const SCALE_IMPERIAL = [0.5, 1, 2, 5, 10, 20, 50, 100].map((v) => v * PSI);

interface CycleRow {
  cyl: number;
  row: HTMLElement;
  cursor: HTMLElement;
  name: HTMLElement;
  pressure: HTMLElement;
}

export class V8Hud {
  readonly element: HTMLElement;
  private rows: CycleRow[] = [];
  private toggle: HTMLButtonElement;
  private chartBox: HTMLElement;
  private lines: SVGPathElement[] = [];
  private topTick: SVGTextElement[] = [];
  private chartTitle: SVGTextElement;
  private cursor: SVGLineElement;
  private cross: SVGLineElement;
  private tip: HTMLElement;
  private tipHead: HTMLElement;
  private tipValue: HTMLElement[] = [];
  private scale = SCALE_METRIC[0];
  private units: UnitSystem = 'metric';
  /** crank angle the crosshair stands at, degrees, or -1 when it is not shown */
  private probe = -1;
  private shownAngle = 0;

  constructor(private sim: V8Sim) {
    const root = (this.element = div('cycle-hud v8-hud'));
    div('cycle-title', `Firing order ${FIRING_ORDER.join('-')}`, root);

    // one row per cylinder, in the order they fire: the cursors step down the rows a quarter of a stroke apart
    for (const n of FIRING_ORDER) {
      const cyl = n - 1;
      const row = div('cycle-row', undefined, root);
      const num = span('cycle-num', String(n), row);
      span('cycle-bank', BANK[cyl] === 0 ? 'L' : 'R', num);
      num.title = `Cylinder ${n}, ${BANK[cyl] === 0 ? 'left' : 'right'} bank`;
      const bar = span('cycle-bar', undefined, row);
      for (const s of ['intake', 'compression', 'power', 'exhaust']) {
        const seg = document.createElement('i');
        seg.className = `cycle-seg ${s}`;
        bar.append(seg);
      }
      const cursor = document.createElement('b');
      cursor.className = 'cycle-cursor';
      bar.append(cursor);
      const name = span('cycle-name', undefined, row);
      const pressure = span('cycle-p', undefined, row);
      this.rows.push({ cyl, row, cursor, name, pressure });
    }
    const legend = div('cycle-legend', undefined, root);
    for (const s of ['intake', 'compression', 'power', 'exhaust'] as const) span(`cycle-key ${s}`, STROKE_LABEL[s], legend);

    // the pulse chart folds away
    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'gas-toggle';
    this.toggle.textContent = 'Exhaust pulses';
    this.toggle.title = `Pressure in each bank's exhaust collector through one cycle. The pulses of a bank arrive ${bankIntervals(0).join(', ')} degrees apart, not evenly: that is the beat of a cross-plane V8.`;
    this.toggle.addEventListener('click', () => (this.chartVisible = !this.chartVisible));
    root.append(this.toggle);
    this.chartBox = div('gas-map', undefined, root);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'map-svg', tabindex: 0, role: 'img' });
    svg.setAttribute('aria-label', 'Pressure in the left and right exhaust collectors against crank angle over one cycle of 720 degrees, with the cylinder numbers where each exhaust valve opens');
    this.chartBox.append(svg);

    for (const bank of [0, 1]) {
      const y0 = bank * PANEL.pitch;
      const top = y0 + PANEL.top;
      const bottom = top + PANEL.height;
      el('text', { x: PLOT.x0, y: y0 + PANEL.title, class: 'map-label' }, svg).textContent = BANK_NAME[bank];
      // top of the scale, and the line of ambient pressure
      el('line', { x1: PLOT.x0, x2: PLOT.x1, y1: top, y2: top, class: 'map-grid' }, svg);
      this.topTick.push(el('text', { x: PLOT.x0 - 5, y: top + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg));
      const zeroY = bottom - (BELOW / (1 + BELOW)) * PANEL.height;
      el('line', { x1: PLOT.x0, x2: PLOT.x1, y1: zeroY, y2: zeroY, class: 'map-axis' }, svg);
      el('text', { x: PLOT.x0 - 5, y: zeroY + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg).textContent = '0';
      // each cylinder of the bank, named where its exhaust valve opens
      for (let cyl = 0; cyl < N_CYL; cyl++) {
        if (BANK[cyl] !== bank) continue;
        const x = sx((FIRE_ANGLE[cyl] + EXHAUST.open) % 720);
        el('line', { x1: x, x2: x, y1: top - 2, y2: top + 3, class: 'pulse-mark' }, svg);
        el('text', { x, y: y0 + PANEL.labels, class: 'map-label', 'text-anchor': 'middle' }, svg).textContent = String(cyl + 1);
      }
      this.lines.push(el('path', { class: 'pulse-line' }, svg));
    }
    const axisY = PANEL.pitch + PANEL.top + PANEL.height;
    for (const deg of [0, 180, 360, 540, 720]) {
      el('line', { x1: sx(deg), x2: sx(deg), y1: axisY, y2: axisY + 3, class: 'map-axis' }, svg);
      el('text', { x: sx(deg), y: axisY + 14, class: 'map-tick', 'text-anchor': deg === 720 ? 'end' : 'middle' }, svg).textContent = `${deg}°`;
    }
    this.chartTitle = el('text', { x: W - 8, y: PANEL.title, class: 'map-title', 'text-anchor': 'end' }, svg);
    this.cross = el('line', { class: 'map-cross', y1: PANEL.top, y2: axisY, visibility: 'hidden' }, svg);
    this.cursor = el('line', { class: 'pulse-now', y1: PANEL.top - 2, y2: axisY }, svg);

    // read-out under the pointer: both banks at that crank angle
    this.tip = div('map-tip pulse-tip', undefined, this.chartBox);
    this.tip.hidden = true;
    this.tipHead = div('map-tip-head', undefined, this.tip);
    for (const bank of [0, 1]) {
      const row = div('map-tip-row', undefined, this.tip);
      const value = document.createElement('b');
      const label = document.createElement('span');
      label.textContent = BANK_NAME[bank];
      row.append(value, label);
      this.tipValue.push(value);
    }

    const probeAt = (clientX: number) => {
      const box = svg.getBoundingClientRect();
      const x = ((clientX - box.left) / box.width) * W;
      this.setProbe(((clamp(x, PLOT.x0, PLOT.x1) - PLOT.x0) / (PLOT.x1 - PLOT.x0)) * 720);
    };
    svg.addEventListener('pointermove', (e) => probeAt(e.clientX));
    svg.addEventListener('pointerleave', () => {
      if (document.activeElement !== svg) this.setProbe(-1);
    });
    svg.addEventListener('focus', () => {
      if (this.probe < 0) this.setProbe(this.shownAngle);
    });
    svg.addEventListener('blur', () => this.setProbe(-1));
    svg.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? -10 : e.key === 'ArrowRight' ? 10 : 0;
      if (!step) return;
      e.preventDefault();
      this.setProbe(clamp((this.probe < 0 ? this.shownAngle : this.probe) + step, 0, 720));
    });

    // open from the start only where the window leaves room for it beside the engine
    this.chartVisible = window.innerWidth >= 1800 && window.innerHeight >= 900;
  }

  set chartVisible(on: boolean) {
    this.chartBox.hidden = !on;
    this.toggle.setAttribute('aria-expanded', String(on));
  }
  get chartVisible(): boolean {
    return !this.chartBox.hidden;
  }

  private get unitName(): string {
    return this.units === 'imperial' ? 'psi' : 'kPa';
  }

  /** A pressure in the chart's unit, without the unit's name. */
  private figure(pa: number): string {
    const v = pa / (this.units === 'imperial' ? PSI : 1000);
    return Math.abs(v) < 10 ? v.toFixed(1).replace(/\.0$/, '') : v.toFixed(0);
  }

  /**
   * Collector pressure at a trace bin, averaged with its neighbours. At speed the simulation
   * steps past some bins, which then keep the figure of an earlier cycle; this takes the teeth out.
   */
  private smoothed(bank: number, bin: number): number {
    const tr = this.sim.trPex[bank];
    const at = (k: number) => tr[(((bin + k) % BINS) + BINS) % BINS];
    return (at(-2) + 2 * at(-1) + 3 * at(0) + 2 * at(1) + at(2)) / 9;
  }

  private setProbe(deg: number): void {
    this.probe = deg;
    this.drawProbe();
  }

  private drawProbe(): void {
    const deg = this.probe;
    const shown = deg >= 0;
    this.cross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.tip.hidden = !shown;
    if (!shown) return;
    const x = sx(deg);
    this.cross.setAttribute('x1', x.toFixed(1));
    this.cross.setAttribute('x2', x.toFixed(1));
    this.tipHead.textContent = `Crank angle ${Math.round(deg)}°`;
    const bin = Math.min(BINS - 1, Math.floor(deg / 2));
    for (const bank of [0, 1]) this.tipValue[bank].textContent = `${this.figure(this.smoothed(bank, bin) - this.sim.amb.p)} ${this.unitName}`;
    // beside the crosshair, on whichever side has room
    const left = x > W * 0.56;
    this.tip.style.left = left ? '' : `${x + 10}px`;
    this.tip.style.right = left ? `${W - x + 10}px` : '';
  }

  /**
   * @param viewTheta the crank angle being shown, rad
   * @param bins the trace bin of each cylinder at that angle
   */
  update(units: UnitSystem, viewTheta: number, bins: number[]): void {
    const sim = this.sim;
    for (const r of this.rows) {
      const ca = cycleAngleDeg(viewTheta, r.cyl);
      const stroke = strokeOf(ca);
      // the bar runs intake, compression, power, exhaust
      const pos = ((ca + 360) % 720) / 720;
      r.cursor.style.left = `${(pos * 100).toFixed(1)}%`;
      if (r.row.dataset.stroke !== stroke) {
        r.row.dataset.stroke = stroke;
        r.name.textContent = STROKE_LABEL[stroke];
      }
      const c = sim.cyl[r.cyl];
      const p = c.trP[bins[r.cyl]] > 0 ? c.trP[bins[r.cyl]] : sim.amb.p;
      const text = formatValue(p, 'pressure', units, 1);
      if (r.pressure.textContent !== text) r.pressure.textContent = text;
    }

    if (this.chartBox.hidden) return;
    let deg = ((viewTheta * 180) / Math.PI) % 720;
    if (deg < 0) deg += 720;
    this.shownAngle = deg;
    const cx = sx(deg).toFixed(1);
    this.cursor.setAttribute('x1', cx);
    this.cursor.setAttribute('x2', cx);

    // one scale for both banks, stepping between round figures so it does not breathe with every pulse
    const amb = sim.amb.p;
    let peak = 0;
    for (const bank of [0, 1]) {
      const tr = sim.trPex[bank];
      for (let i = 0; i < BINS; i++) if (tr[i] - amb > peak) peak = tr[i] - amb;
    }
    const steps = units === 'imperial' ? SCALE_IMPERIAL : SCALE_METRIC;
    const wanted = roundUp(peak, steps);
    // step up at once, but down only when the peaks have fallen well below the next figure
    const known = this.units === units && steps.includes(this.scale);
    if (!known || wanted > this.scale || peak < 0.8 * wanted) this.scale = wanted;
    this.units = units;
    const title = `${this.unitName} above ambient, by crank angle`;
    if (this.chartTitle.textContent !== title) this.chartTitle.textContent = title;
    const top = this.figure(this.scale);
    for (const bank of [0, 1]) {
      if (this.topTick[bank].textContent !== top) this.topTick[bank].textContent = top;
      const y0 = bank * PANEL.pitch + PANEL.top;
      const zeroY = y0 + PANEL.height / (1 + BELOW);
      const k = PANEL.height / (1 + BELOW) / this.scale;
      let d = '';
      for (let i = 0; i <= POINTS; i++) {
        const y = clamp(zeroY - (this.smoothed(bank, i * 2) - amb) * k, y0, y0 + PANEL.height);
        d += `${i ? 'L' : 'M'}${(PLOT.x0 + (i / POINTS) * (PLOT.x1 - PLOT.x0)).toFixed(1)} ${y.toFixed(1)}`;
      }
      this.lines[bank].setAttribute('d', d);
    }
    if (this.probe >= 0) this.drawProbe();
  }
}
