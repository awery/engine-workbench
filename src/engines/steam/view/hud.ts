import * as THREE from 'three';
import { DEG, clamp, clamp01 } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatNumber, formatValue } from '../../../core/units';
import { cssColor, gasColor } from '../../shared/gasColor';
import { HudFit } from '../../shared/hudFit';
import { CYL_NAMES, PHASE, SWEPT } from '../params';
import { ATM, BINS, type SteamSim } from '../sim';
import { satT } from '../../shared/steamTable';
import { ROD, ROD_INSIDE, travelAt } from '../valvegear';
import { vacuumShort } from './format';

/**
 * The locomotive's overlay.
 *
 * At the top, pressure and temperature on the way of the heat: from the fire
 * into the water, through the superheater to the cylinders, and out by the
 * blast pipe that draws the fire. Below, what becomes of the heat of the
 * coal. The share that turns the wheels is small, and most of the rest leaves
 * with the exhaust steam, whose latent heat no piston can use.
 *
 * The chart that folds away is the indicator diagram, the instrument by which
 * steam engines were understood from Watt's time on: pressure in the cylinder
 * against the position of the piston, one loop for each end. The area of a
 * loop is the work of one stroke. Shortening the cut-off and closing the
 * regulator both make it smaller, and the difference between the two is
 * plain to see.
 */

const SVG = 'http://www.w3.org/2000/svg';
const BAR = 1e5;
const PSI = 6894.76;
const K = 273.15;

const W = 288;
const H = 172;
const PLOT = { x0: 34, x1: W - 10, y0: 12, y1: 136 };
const sx = (t: number) => PLOT.x0 + clamp01(t) * (PLOT.x1 - PLOT.x0);
/** Share of the stroke behind the piston at the middle of each bin: for the outside cylinders and for the inside one. */
const TRAVEL = [ROD, ROD_INSIDE].map((rod) => Float32Array.from({ length: BINS }, (_, b) => travelAt(((b + 0.5) * 360 * DEG) / BINS, rod)));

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

const STATIONS = ['Firebox', 'Smokebox', 'Boiler', 'Steam chests', 'Blast pipe'];
const HEAT = [
  { label: 'Pistons', hint: 'Work done on the pistons. Some of it is lost again in the bearings and in moving the engine itself.' },
  { label: 'Exhaust steam', hint: 'Heat that leaves with the used steam: mostly what it took to boil the water, which no piston can get back. It is not all wasted, as the exhaust draws the fire.' },
  { label: 'Chimney gas', hint: 'Heat still in the gas after it has been through the tubes.' },
  { label: 'Not burned', hint: 'Sparks torn off the grate by a hard blast, and gas that left as smoke.' },
];
const tmp = new THREE.Color();

export class SteamHud {
  readonly element: HTMLElement;
  private rows: { swatch: HTMLElement; a: HTMLElement; b: HTMLElement }[] = [];
  private heat: { fill: HTMLElement; value: HTMLElement }[] = [];
  private share = [0, 0, 0, 0];
  private last = -1;
  private toggle: HTMLButtonElement;
  private chartBox: HTMLElement;
  private picks: HTMLButtonElement[] = [];
  private loops: SVGPathElement[] = [];
  private points: SVGCircleElement[] = [];
  private marks: SVGCircleElement[] = [];
  private cross: SVGLineElement;
  private cut: SVGLineElement;
  private yTicks: SVGTextElement[] = [];
  private yLabel: SVGTextElement;
  private figures: HTMLElement;
  private tip: HTMLElement;
  private tipHead: HTMLElement;
  private tipRows: HTMLElement[] = [];
  private units: UnitSystem = 'metric';
  private cyl = 0;
  private probe = -1;
  private fit: HudFit;

  constructor(private sim: SteamSim) {
    const root = (this.element = div('cycle-hud gas-hud loco-hud steam-hud'));
    this.fit = new HudFit(root);
    div('cycle-title', 'Heat on its way', root);
    const table = div('gas-table', undefined, root);
    for (const name of STATIONS) {
      const row = div('gas-row', undefined, table);
      const swatch = div('gas-swatch', undefined, row);
      div('gas-name', name, row);
      const a = div('gas-num', undefined, row);
      const b = div('gas-num', undefined, row);
      this.rows.push({ swatch, a, b });
    }

    const meters = div('loco-meters', undefined, root);
    div('steam-heat-title', 'Where the heat of the coal goes', meters);
    for (const h of HEAT) {
      const row = div('loco-meter-row', undefined, meters);
      row.title = h.hint;
      span('loco-meter-name', h.label, row);
      const track = span('loco-meter', undefined, row);
      const fill = document.createElement('i');
      fill.className = 'loco-meter-fill';
      track.append(fill);
      this.heat.push({ fill, value: span('loco-meter-value', undefined, row) });
    }

    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'gas-toggle';
    this.toggle.textContent = 'Indicator diagram';
    this.toggle.title = 'Pressure on each side of a piston against its position, over the last turn. The area inside a loop is the work of one stroke.';
    this.toggle.addEventListener('click', () => (this.chartVisible = !this.chartVisible));
    root.append(this.toggle);
    this.chartBox = div('gas-map', undefined, root);

    const pick = div('unit-pick', undefined, this.chartBox);
    pick.setAttribute('role', 'group');
    pick.setAttribute('aria-label', 'Cylinder whose diagram is shown');
    CYL_NAMES.forEach((name, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'unit-btn';
      b.textContent = name;
      b.title = `Show the ${name.toLowerCase()}${i === 1 ? '' : '-hand'} cylinder`;
      b.addEventListener('click', () => this.setCylinder(i));
      pick.append(b);
      this.picks.push(b);
    });

    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'map-svg', tabindex: 0, role: 'img' });
    svg.setAttribute('aria-label', 'Indicator diagram: pressure on the front and on the back of the piston against its position, over one turn of the wheels');
    this.chartBox.append(svg);
    for (let k = 0; k <= 4; k++) {
      const y = PLOT.y1 - (k / 4) * (PLOT.y1 - PLOT.y0);
      el('line', { x1: PLOT.x0, x2: PLOT.x1, y1: y, y2: y, class: k === 0 ? 'map-axis' : 'map-grid' }, svg);
      this.yTicks.push(el('text', { x: PLOT.x0 - 5, y: y + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg));
    }
    this.yLabel = el('text', { x: PLOT.x0 + 4, y: PLOT.y0 - 3, class: 'map-label' }, svg);
    for (const [t, text, anchor] of [
      [0, 'front', 'start'],
      [0.5, 'half stroke', 'middle'],
      [1, 'back', 'end'],
    ] as [number, string, string][]) {
      el('line', { x1: sx(t), x2: sx(t), y1: PLOT.y1, y2: PLOT.y1 + 3, class: 'map-axis' }, svg);
      el('text', { x: sx(t), y: PLOT.y1 + 14, class: 'map-tick', 'text-anchor': anchor }, svg).textContent = text;
    }
    el('text', { x: (PLOT.x0 + PLOT.x1) / 2, y: H - 5, class: 'map-tick', 'text-anchor': 'middle' }, svg).textContent = 'Position of the piston';
    this.cut = el('line', { class: 'steam-cut', y1: PLOT.y0 + 2, y2: PLOT.y1 }, svg);
    for (const c of ['front', 'back']) this.loops.push(el('path', { class: `steam-loop ${c}` }, svg));
    this.cross = el('line', { class: 'map-cross', y1: PLOT.y0, y2: PLOT.y1, visibility: 'hidden' }, svg);
    for (let k = 0; k < 4; k++) this.marks.push(el('circle', { r: 3.5, class: `steam-mark ${k < 2 ? 'front' : 'back'}`, visibility: 'hidden' }, svg));
    for (const c of ['front', 'back']) this.points.push(el('circle', { r: 4.5, class: `steam-point ${c}` }, svg));

    const key = div('cycle-legend loco-key steam-key', undefined, this.chartBox);
    span('map-key front', 'in front of the piston', key);
    span('map-key back', 'behind it', key);
    span('map-key cut', 'cut-off', key);
    this.figures = div('card-figures', undefined, this.chartBox);
    this.figures.title = 'Mean pressure: the steady pressure on the piston that would do the same work, taken over both strokes.';

    this.tip = div('map-tip loco-tip', undefined, this.chartBox);
    this.tip.hidden = true;
    this.tipHead = div('map-tip-head', undefined, this.tip);
    for (const [text, end] of [
      ['in front, pushing', 'front'],
      ['in front, going out', 'front'],
      ['behind, pushing', 'back'],
      ['behind, going out', 'back'],
    ]) {
      const row = div('map-tip-row', undefined, this.tip);
      const line = document.createElement('i');
      line.className = end;
      const value = document.createElement('b');
      const label = document.createElement('span');
      label.textContent = text;
      row.append(line, value, label);
      this.tipRows.push(value);
    }
    const probeAt = (clientX: number) => {
      const box = svg.getBoundingClientRect();
      const x = ((clientX - box.left) / box.width) * W;
      this.setProbe((clamp(x, PLOT.x0, PLOT.x1) - PLOT.x0) / (PLOT.x1 - PLOT.x0));
    };
    svg.addEventListener('pointermove', (e) => probeAt(e.clientX));
    svg.addEventListener('pointerleave', () => {
      if (document.activeElement !== svg) this.setProbe(-1);
    });
    svg.addEventListener('focus', () => {
      if (this.probe < 0) this.setProbe(0.25);
    });
    svg.addEventListener('blur', () => this.setProbe(-1));
    svg.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0;
      if (!step) return;
      e.preventDefault();
      this.setProbe(clamp((this.probe < 0 ? 0.25 : this.probe) + step, 0, 1));
    });

    this.setCylinder(0);
    // open from the start only where the window leaves room for it beside the engine
    this.chartVisible = window.innerWidth >= 1800 && window.innerHeight >= 1000;
  }

  set chartVisible(on: boolean) {
    this.chartBox.hidden = !on;
    this.toggle.setAttribute('aria-expanded', String(on));
  }
  get chartVisible(): boolean {
    return !this.chartBox.hidden;
  }

  private setCylinder(i: number): void {
    this.cyl = i;
    this.picks.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
  }
  private setProbe(t: number): void {
    this.probe = t;
    this.drawProbe();
  }
  /** Top of the scale, Pa above the atmosphere. */
  private top(): number {
    return this.units === 'imperial' ? 240 * PSI : 16 * BAR;
  }
  private sy(p: number): number {
    return PLOT.y1 - clamp01((p - ATM) / this.top()) * (PLOT.y1 - PLOT.y0);
  }
  private trace(end: number): Float32Array | Float64Array | number[] {
    const c = this.sim.cyl[this.cyl];
    return end ? c.trBack : c.trFront;
  }

  private drawProbe(): void {
    const t = this.probe;
    const shown = t >= 0;
    this.cross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    for (const m of this.marks) m.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.tip.hidden = !shown;
    if (!shown) return;
    const x = sx(t);
    this.cross.setAttribute('x1', x.toFixed(1));
    this.cross.setAttribute('x2', x.toFixed(1));
    const tr = TRAVEL[this.cyl === 1 ? 1 : 0];
    let away = 0; // piston on its way to the back
    for (let b = 1; b < BINS / 2; b++) if (Math.abs(tr[b] - t) < Math.abs(tr[away] - t)) away = b;
    const home = BINS - 1 - away;
    // running forward the front end is pushing on the way back, the back end on the way forward
    [
      [0, away],
      [0, home],
      [1, home],
      [1, away],
    ].forEach(([end, bin], k) => {
      const p = this.trace(end)[bin] || ATM;
      this.marks[k].setAttribute('cx', sx(tr[bin]).toFixed(1));
      this.marks[k].setAttribute('cy', this.sy(p).toFixed(1));
      this.tipRows[k].textContent = formatValue(Math.max(0, p - ATM), 'pressure', this.units, 1);
    });
    this.tipHead.textContent = t < 0.005 ? 'Piston at the front' : t > 0.995 ? 'Piston at the back' : `Piston ${(t * 100).toFixed(0)} % of the way back`;
    const left = x > W * 0.5;
    this.tip.style.left = left ? '' : `${x + 10}px`;
    this.tip.style.right = left ? `${W - x + 10}px` : '';
  }

  /** @param theta angle of the right-hand crank as it is shown, rad */
  update(units: UnitSystem, theta: number, cutoff: number): void {
    const sim = this.sim;
    const o = sim.outputs;
    this.fit.update(this.chartVisible);
    const flowing = o.steam > 0.05;
    const t = (c: number) => formatValue(c, 'temperature', units);
    const p = (x: number) => formatValue(x, 'pressure', units, x < BAR ? 2 : 1);
    const blastT = flowing ? Math.max(satT(sim.exhaust.p), 100) : NaN;
    const table: [number, string, string][] = [
      [sim.flameT, '', t(sim.flameT)],
      [sim.smokeboxT, vacuumShort(o.draught, units), t(sim.smokeboxT)],
      [satT(sim.boilerP), p(o.boilerP), t(satT(sim.boilerP))],
      [flowing ? o.steamTemp : satT(ATM), p(o.chestP), flowing ? t(o.steamTemp) : '–'],
      [flowing ? blastT : 60, p(o.exhaustP), flowing ? t(blastT) : '–'],
    ];
    table.forEach(([T, a, b], i) => {
      const r = this.rows[i];
      r.swatch.style.background = cssColor(gasColor(T + K, tmp));
      if (r.a.textContent !== a) r.a.textContent = a;
      if (r.b.textContent !== b) r.b.textContent = b;
    });

    // ── heat: what is going out by each way, evened out over some seconds ──
    const work = Math.max(0, o.power);
    const taken = Math.max(0, sim.heatSuper + o.steam * 2.65e6);
    const out = [work, Math.max(0, taken - work), Math.max(0, sim.heatChimney), Math.max(0, sim.heatUnburnt)];
    const sum = out.reduce((a, b) => a + b, 0);
    if (sim.time < this.last) this.share = [0, 0, 0, 0];
    const dt = clamp(sim.time - this.last, 0, 1);
    this.last = sim.time;
    const lit = this.share[0] + this.share[1] + this.share[2] + this.share[3] > 0.5;
    const k = lit ? 1 - Math.exp(-dt / 2.5) : 1;
    out.forEach((q, i) => {
      if (sum > 2e5) this.share[i] += (q / sum - this.share[i]) * k;
      this.heat[i].fill.style.width = `${(clamp01(this.share[i]) * 100).toFixed(1)}%`;
      const text = lit ? `${(this.share[i] * 100).toFixed(i ? 0 : 1)} %` : '–';
      if (this.heat[i].value.textContent !== text) this.heat[i].value.textContent = text;
    });

    if (this.chartBox.hidden) return;
    if (this.units !== units || !this.yLabel.textContent) {
      this.units = units;
      const imperial = units === 'imperial';
      this.yTicks.forEach((tick, i) => (tick.textContent = `${(imperial ? 60 : 4) * i}`));
      this.yLabel.textContent = `Pressure, ${imperial ? 'psi' : 'bar'}`;
    }
    const tr = TRAVEL[this.cyl === 1 ? 1 : 0];
    const turning = Math.abs(sim.wheelV) > 0.15;
    const mean = [0, 0];
    this.loops.forEach((path, end) => {
      const trace = this.trace(end);
      let d = '';
      let area = 0;
      for (let b = 0; b < BINS; b++) {
        const pb = trace[b] || ATM;
        d += `${b ? 'L' : 'M'}${sx(tr[b]).toFixed(1)} ${this.sy(pb).toFixed(1)}`;
        const n = (b + 1) % BINS;
        area += 0.5 * (pb + (trace[n] || ATM)) * (tr[n] - tr[b]);
      }
      path.setAttribute('d', `${d}Z`);
      path.classList.toggle('stale', !turning);
      mean[end] = end ? -area : area;
    });
    // where the present moment stands on each loop
    const a = theta + PHASE[this.cyl];
    const bin = Math.floor(((((a / (2 * Math.PI)) % 1) + 1) % 1) * BINS) % BINS;
    this.points.forEach((pt, end) => {
      const q = turning ? this.trace(end)[bin] || ATM : (end ? sim.cyl[this.cyl].back : sim.cyl[this.cyl].front).p;
      pt.setAttribute('cx', sx(tr[bin]).toFixed(1));
      pt.setAttribute('cy', this.sy(q).toFixed(1));
    });
    const cx = sx(cutoff).toFixed(1);
    this.cut.setAttribute('x1', cx);
    this.cut.setAttribute('x2', cx);
    this.cut.setAttribute('visibility', cutoff > 0.05 ? 'visible' : 'hidden');
    const imep = Math.sign(sim.wheelV || 1) * (mean[0] + mean[1]) * 0.5;
    const revs = Math.abs(o.wheelRpm) / 60;
    const text = turning ? `Mean ${formatNumber(imep, 'pressure', units, units === 'imperial' ? 0 : 1)} ${units === 'imperial' ? 'psi' : 'bar'} · ${formatValue(2 * imep * SWEPT * revs, 'power', units)}` : `${CYL_NAMES[this.cyl]}: standing. The loops are the last turn.`;
    if (this.figures.textContent !== text) this.figures.textContent = text;
    if (this.probe >= 0) this.drawProbe();
  }
}
