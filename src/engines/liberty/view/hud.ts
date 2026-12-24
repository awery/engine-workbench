import { TAU, clamp, clamp01 } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatNumber, formatValue } from '../../../core/units';
import { HudFit } from '../../shared/hudFit';
import { satT } from '../../shared/steamTable';
import { travelAt } from '../linkgear';
import { CYL_NAMES, CYL_SHORT, PHASE, PSI, SWEPT, volTop } from '../params';
import { ATM, BINS, type LibertySim } from '../sim';
import { gauge, power } from './format';
import { steamCss } from './steamColor';

/**
 * The overlay of the triple-expansion engine.
 *
 * At the top, the steam on its way down: pressure and temperature in the
 * boilers, before each cylinder and in the condenser. Below, how much of the
 * work each cylinder does. The designer wanted three equal shares, and the
 * engineer gets them back with the linking-up screws.
 *
 * The chart that folds away is the indicator diagram. For one cylinder it
 * shows both sides of the piston, against its position. "All three" lays one
 * side of each piston over the others on a single scale of pressure and
 * volume, where equal areas are equal work: a tall narrow loop, a middling
 * one, and a wide low one that reaches below the pressure of the air. The
 * dashed line above them is what the same steam would do if it could expand
 * in a single cylinder without any loss.
 */

const SVG = 'http://www.w3.org/2000/svg';
const BAR = 1e5;
const CUFT = 35.3147;
const ALL = 3;

const W = 288;
const H = 176;
const PLOT = { x0: 34, x1: W - 10, y0: 14, y1: 140 };
const PW = PLOT.x1 - PLOT.x0;
const PH = PLOT.y1 - PLOT.y0;
const TRAVEL = Float32Array.from({ length: BINS }, (_, b) => travelAt(((b + 0.5) * TAU) / BINS));
/** the end of the volume scale, m3 */
const V_END = 3.4;

interface Scale {
  lo: number;
  hi: number;
  ticks: number[];
}
/** Pressures shown for each choice, in bar and in psi, above the air outside. */
const SCALES: Record<UnitSystem, Scale[]> = {
  metric: [
    { lo: 0, hi: 16, ticks: [0, 4, 8, 12, 16] },
    { lo: -1, hi: 7, ticks: [-1, 1, 3, 5, 7] },
    { lo: -1, hi: 1.5, ticks: [-1, -0.5, 0, 0.5, 1, 1.5] },
    { lo: -1, hi: 15, ticks: [-1, 0, 5, 10, 15] },
  ],
  imperial: [
    { lo: 0, hi: 240, ticks: [0, 60, 120, 180, 240] },
    { lo: -15, hi: 105, ticks: [-15, 15, 45, 75, 105] },
    { lo: -15, hi: 20, ticks: [-15, -10, -5, 0, 5, 10, 15, 20] },
    { lo: -15, hi: 225, ticks: [-15, 0, 75, 150, 225] },
  ],
};
const minus = (x: number): string => `${x}`.replace('-', '−');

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
const put = (e: Element, text: string): void => {
  if (e.textContent !== text) e.textContent = text;
};

const STATIONS = ['Boilers', 'HP chest', 'MP receiver', 'LP receiver', 'Condenser'];
const HINTS = ['As the boilers send it.', 'Before the high pressure cylinder, behind the throttle.', 'What the high pressure cylinder lets out and the medium pressure cylinder takes in.', 'What the medium pressure cylinder lets out and the low pressure cylinder takes in.', 'Behind the low pressure cylinder: nearly nothing, and that is what makes it pull.'];

export class LibertyHud {
  readonly element: HTMLElement;
  private rows: { swatch: HTMLElement; a: HTMLElement; b: HTMLElement }[] = [];
  private work: { fill: HTMLElement; value: HTMLElement; share: HTMLElement }[] = [];
  private toggle: HTMLButtonElement;
  private chartBox: HTMLElement;
  private picks: HTMLButtonElement[] = [];
  private svg: SVGSVGElement;
  /** upper and lower side of one piston */
  private loops: SVGPathElement[] = [];
  private points: SVGCircleElement[] = [];
  /** the upper sides of all three */
  private three: SVGPathElement[] = [];
  private threePoints: SVGCircleElement[] = [];
  private names: SVGTextElement[] = [];
  private ideal: SVGPathElement;
  private marks: SVGCircleElement[] = [];
  private cross: SVGLineElement;
  private grid: { line: SVGLineElement; text: SVGTextElement }[] = [];
  private xTicks: SVGTextElement[] = [];
  private xLabel: SVGTextElement;
  private yLabel: SVGTextElement;
  private keyOne: HTMLElement;
  private keyAll: HTMLElement;
  private figures: HTMLElement;
  private tip: HTMLElement;
  private tipHead: HTMLElement;
  private tipRows: { row: HTMLElement; line: HTMLElement; value: HTMLElement; label: HTMLElement }[] = [];
  private units: UnitSystem = 'metric';
  private pick = ALL;
  private probe = -1;
  private drawn = '';
  private fit: HudFit;

  constructor(private sim: LibertySim) {
    const root = (this.element = div('cycle-hud gas-hud loco-hud steam-hud liberty-hud'));
    this.fit = new HudFit(root);
    div('cycle-title', 'Steam on its way', root);
    const table = div('gas-table', undefined, root);
    STATIONS.forEach((name, i) => {
      const row = div('gas-row', undefined, table);
      row.title = HINTS[i];
      const swatch = div('gas-swatch', undefined, row);
      div('gas-name', name, row);
      const a = div('gas-num', undefined, row);
      const b = div('gas-num', undefined, row);
      this.rows.push({ swatch, a, b });
    });

    const meters = div('loco-meters', undefined, root);
    div('steam-heat-title', 'Work done by each cylinder', meters);
    CYL_NAMES.forEach((name, k) => {
      const row = div('loco-meter-row', undefined, meters);
      row.title = `${name} cylinder: power on its piston, and its share of the whole.`;
      span('loco-meter-name', CYL_SHORT[k], row);
      const track = span('loco-meter', undefined, row);
      const fill = document.createElement('i');
      fill.className = `loco-meter-fill cyl-${k}`;
      track.append(fill);
      this.work.push({ fill, value: span('loco-meter-value', undefined, row), share: span('loco-meter-value', undefined, row) });
    });

    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'gas-toggle';
    this.toggle.textContent = 'Indicator diagrams';
    this.toggle.title = 'Pressure in the cylinders over the last turn. The area inside a loop is the work of one stroke.';
    this.toggle.addEventListener('click', () => (this.chartVisible = !this.chartVisible));
    root.append(this.toggle);
    this.chartBox = div('gas-map', undefined, root);

    const pick = div('unit-pick', undefined, this.chartBox);
    pick.setAttribute('role', 'group');
    pick.setAttribute('aria-label', 'Cylinder whose diagram is shown');
    [...CYL_SHORT, 'All three'].forEach((name, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'unit-btn';
      b.textContent = name;
      b.title = i < ALL ? `Both sides of the ${CYL_NAMES[i].toLowerCase()} piston` : 'One side of each piston, on one scale of pressure and volume';
      b.addEventListener('click', () => this.choose(i));
      pick.append(b);
      this.picks.push(b);
    });

    const svg = (this.svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'map-svg', tabindex: 0, role: 'img' }));
    this.chartBox.append(svg);
    for (let k = 0; k < 8; k++) this.grid.push({ line: el('line', { x1: PLOT.x0, x2: PLOT.x1, class: 'map-grid' }, svg), text: el('text', { x: PLOT.x0 - 5, class: 'map-tick', 'text-anchor': 'end' }, svg) });
    this.yLabel = el('text', { x: PLOT.x0 + 4, y: PLOT.y0 - 4, class: 'map-label' }, svg);
    for (let i = 0; i < 4; i++) this.xTicks.push(el('text', { y: PLOT.y1 + 14, class: 'map-tick' }, svg));
    this.xLabel = el('text', { x: PLOT.x0 + PW / 2, y: H - 5, class: 'map-tick', 'text-anchor': 'middle' }, svg);
    this.ideal = el('path', { class: 'steam-ideal' }, svg);
    for (const c of ['lower', 'upper']) this.loops.push(el('path', { class: `steam-loop ${c}` }, svg));
    this.loops.reverse(); // the upper side is drawn over the lower one
    for (const k of [2, 1, 0]) this.three[k] = el('path', { class: `steam-loop cyl-${k}` }, svg);
    for (const k of [0, 1, 2]) {
      this.names.push(el('text', { class: 'map-label', 'text-anchor': 'middle' }, svg));
      this.names[k].textContent = CYL_SHORT[k];
    }
    this.cross = el('line', { class: 'map-cross', y1: PLOT.y0, y2: PLOT.y1, visibility: 'hidden' }, svg);
    for (let k = 0; k < 6; k++) this.marks.push(el('circle', { r: 3.5, class: 'steam-mark', visibility: 'hidden' }, svg));
    for (const c of ['upper', 'lower']) this.points.push(el('circle', { r: 4.5, class: `steam-point ${c}` }, svg));
    for (const k of [0, 1, 2]) this.threePoints.push(el('circle', { r: 4.5, class: `steam-point cyl-${k}` }, svg));

    this.keyOne = div('cycle-legend loco-key steam-key', undefined, this.chartBox);
    span('map-key upper', 'above the piston', this.keyOne);
    span('map-key lower', 'below it', this.keyOne);
    this.keyAll = div('cycle-legend loco-key steam-key', undefined, this.chartBox);
    CYL_SHORT.forEach((n, k) => span(`map-key cyl-${k}`, n, this.keyAll));
    span('map-key ideal', 'one cylinder, no loss', this.keyAll);
    this.figures = div('card-figures', undefined, this.chartBox);

    this.tip = div('map-tip loco-tip', undefined, this.chartBox);
    this.tip.hidden = true;
    this.tipHead = div('map-tip-head', undefined, this.tip);
    for (let k = 0; k < 6; k++) {
      const row = div('map-tip-row', undefined, this.tip);
      const line = document.createElement('i');
      const value = document.createElement('b');
      const label = document.createElement('span');
      row.append(line, value, label);
      this.tipRows.push({ row, line, value, label });
    }
    const probeAt = (clientX: number) => {
      const box = svg.getBoundingClientRect();
      const x = ((clientX - box.left) / box.width) * W;
      this.setProbe((clamp(x, PLOT.x0, PLOT.x1) - PLOT.x0) / PW);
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

    this.choose(ALL);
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

  private choose(i: number): void {
    this.pick = i;
    this.drawn = '';
    this.picks.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
    const all = i === ALL;
    this.svg.setAttribute('class', `map-svg ${all ? 'all' : `cyl-${i}`}`);
    this.keyOne.className = `cycle-legend loco-key steam-key ${all ? '' : `cyl-${i}`}`;
    this.tip.className = `map-tip loco-tip ${all ? '' : `cyl-${i}`}`;
    this.svg.setAttribute('aria-label', all ? 'Indicator diagrams of the three cylinders on one scale: pressure above each piston against the volume there, over one turn' : `Indicator diagram of the ${CYL_NAMES[i].toLowerCase()} cylinder: pressure above and below the piston against its position, over one turn`);
    this.keyOne.hidden = all;
    this.keyAll.hidden = !all;
    const show = (e: Element, on: boolean) => e.setAttribute('visibility', on ? 'visible' : 'hidden');
    for (const e of [...this.loops, ...this.points]) show(e, !all);
    for (const e of [...this.three, ...this.threePoints, ...this.names, this.ideal]) show(e, all);
    this.figures.title = all ? 'What the three pistons do together, and the steam they take for it.' : 'Mean pressure: the steady pressure on the piston that would do the same work, taken over both strokes.';
    this.setProbe(-1);
  }
  private setProbe(t: number): void {
    this.probe = t;
    this.drawProbe();
  }

  private scale(): Scale {
    return SCALES[this.units][this.pick];
  }
  /** Height of an absolute pressure on the chart. */
  private sy(p: number): number {
    const s = this.scale();
    const v = (p - ATM) / (this.units === 'imperial' ? PSI : BAR);
    return PLOT.y1 - clamp01((v - s.lo) / (s.hi - s.lo)) * PH;
  }
  private sx(t: number): number {
    return PLOT.x0 + clamp01(t) * PW;
  }

  /** Ticks and labels for the chosen cylinder and units. */
  private axes(): void {
    const s = this.scale();
    this.grid.forEach(({ line, text }, i) => {
      const v = s.ticks[i];
      const on = v !== undefined;
      line.setAttribute('visibility', on ? 'visible' : 'hidden');
      text.setAttribute('visibility', on ? 'visible' : 'hidden');
      if (!on) return;
      const y = PLOT.y1 - ((v - s.lo) / (s.hi - s.lo)) * PH;
      line.setAttribute('y1', y.toFixed(1));
      line.setAttribute('y2', y.toFixed(1));
      line.setAttribute('class', i === 0 ? 'map-axis' : v === 0 ? 'map-grid steam-air' : 'map-grid');
      // on the scale for all three, nought and the full vacuum stand close together
      text.setAttribute('y', (y + (i === 0 && this.pick === ALL ? 7 : 3.5)).toFixed(1));
      text.textContent = minus(v);
    });
    this.yLabel.textContent = `Pressure, ${this.units === 'imperial' ? 'psi' : 'bar'}${s.lo < 0 ? ' above and below the air' : ''}`;
    const imperial = this.units === 'imperial';
    const ticks: [number, string, string][] =
      this.pick === ALL
        ? [0, 1, 2, 3].map((i) => {
            const v = imperial ? (i * 40) / CUFT : i;
            return [v / V_END, `${imperial ? i * 40 : i}`, i ? 'middle' : 'start'];
          })
        : [
            [0, 'top', 'start'],
            [0.5, 'half stroke', 'middle'],
            [1, 'bottom', 'end'],
          ];
    this.xTicks.forEach((t, i) => {
      const on = !!ticks[i];
      t.setAttribute('visibility', on ? 'visible' : 'hidden');
      if (!on) return;
      t.setAttribute('x', this.sx(ticks[i][0]).toFixed(1));
      t.setAttribute('text-anchor', ticks[i][2]);
      t.textContent = ticks[i][1];
    });
    this.xLabel.textContent = this.pick === ALL ? `Room for the steam, ${imperial ? 'cubic feet' : 'cubic metres'}` : 'Position of the piston';
  }

  private drawProbe(): void {
    const t = this.probe;
    const shown = t >= 0;
    this.cross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.tip.hidden = !shown;
    for (const m of this.marks) m.setAttribute('visibility', 'hidden');
    if (!shown) return;
    const x = this.sx(t);
    this.cross.setAttribute('x1', x.toFixed(1));
    this.cross.setAttribute('x2', x.toFixed(1));
    const line: { cls: string; x: number; p: number; label: string }[] = [];
    const nearest = (share: number): number => {
      let b = 0;
      for (let n = 1; n < BINS / 2; n++) if (Math.abs(TRAVEL[n] - share) < Math.abs(TRAVEL[b] - share)) b = n;
      return b;
    };
    const ahead = this.sim.omega >= 0;
    if (this.pick === ALL) {
      const v = t * V_END;
      put(this.tipHead, this.units === 'imperial' ? `At ${(v * CUFT).toFixed(0)} cubic feet` : `At ${v.toFixed(2)} m³`);
      for (let k = 0; k < 3; k++) {
        const share = (v - volTop(k, 0)) / SWEPT[k];
        if (share < 0 || share > 1) continue;
        const down = nearest(share);
        const c = this.sim.cyl[k];
        const [push, out] = ahead ? [down, BINS - 1 - down] : [BINS - 1 - down, down];
        line.push({ cls: `cyl-${k}`, x, p: c.trTop[push], label: `${CYL_SHORT[k]}, pushing` }, { cls: `cyl-${k}`, x, p: c.trTop[out], label: `${CYL_SHORT[k]}, going out` });
      }
    } else {
      const c = this.sim.cyl[this.pick];
      const down = nearest(t);
      const up = BINS - 1 - down;
      put(this.tipHead, t < 0.005 ? 'Piston at the top' : t > 0.995 ? 'Piston at the bottom' : `Piston ${(t * 100).toFixed(0)} % of the way down`);
      const [a, b] = ahead ? [down, up] : [up, down];
      for (const [cls, trace, bin, label] of [
        ['upper', c.trTop, a, 'above, pushing'],
        ['upper', c.trTop, b, 'above, going out'],
        ['lower', c.trBottom, b, 'below, pushing'],
        ['lower', c.trBottom, a, 'below, going out'],
      ] as [string, Float32Array, number, string][])
        line.push({ cls, x: this.sx(TRAVEL[bin]), p: trace[bin], label });
    }
    this.tipRows.forEach((r, i) => {
      const l = line[i];
      r.row.hidden = !l;
      if (!l) return;
      r.line.className = l.cls;
      put(r.value, gauge(l.p - ATM, this.units));
      put(r.label, l.label);
      const m = this.marks[i];
      m.setAttribute('class', `steam-mark ${l.cls}`);
      m.setAttribute('cx', l.x.toFixed(1));
      m.setAttribute('cy', this.sy(l.p || ATM).toFixed(1));
      m.setAttribute('visibility', 'visible');
    });
    // to the left of the line wherever there is room for it, or else out over the edge into the view
    const left = x - 10 - this.tip.offsetWidth > -8;
    this.tip.style.left = left ? '' : `${x + 10}px`;
    this.tip.style.right = left ? `${W - x + 10}px` : '';
  }

  /** @param theta angle of the HP crank, rad */
  update(units: UnitSystem, theta: number): void {
    const { sim } = this;
    const o = sim.outputs;
    this.fit.update(this.chartVisible);
    const T = (c: number) => formatValue(c, 'temperature', units);
    const flowing = o.steam > 0.05;
    const table: [number, string][] = [
      [o.boilerP, T(sim.steamTemp)],
      [o.chestP, flowing || o.chestP > 0.2e5 ? T(satT(Math.max(0.05e5, o.chestP + ATM))) : '–'],
      [o.receiver1, flowing || o.receiver1 > 0.2e5 ? T(satT(Math.max(0.05e5, o.receiver1 + ATM))) : '–'],
      [o.receiver2, flowing || Math.abs(o.receiver2) > 0.2e5 ? T(satT(Math.max(0.05e5, o.receiver2 + ATM))) : '–'],
      [-o.vacuum, T(sim.condT)],
    ];
    table.forEach(([p, b], i) => {
      const r = this.rows[i];
      r.swatch.style.background = steamCss(p + ATM);
      put(r.a, gauge(p, units));
      put(r.b, b);
    });

    const P = [o.powerHP, o.powerMP, o.powerLP];
    const sum = P.reduce((a, b) => a + Math.max(0, b), 0);
    P.forEach((p, k) => {
      const share = sum > 20e3 ? Math.max(0, p) / sum : 0;
      const w = this.work[k];
      w.fill.style.width = `${(clamp01(p / 900e3) * 100).toFixed(1)}%`;
      put(w.value, sum > 20e3 ? power(p, units) : '–');
      put(w.share, sum > 20e3 ? `${(share * 100).toFixed(0)} %` : '');
    });

    if (this.chartBox.hidden) return;
    const key = `${units}${this.pick}`;
    if (key !== this.drawn) {
      this.drawn = key;
      this.units = units;
      this.axes();
    }
    const turning = Math.abs(sim.omega) > 0.4 && sim.inputs.turning < 0.5;
    const binAt = (k: number) => Math.floor(((((theta + PHASE[k]) / TAU) % 1) + 1) % 1 * BINS) % BINS;
    if (this.pick === ALL) this.drawAll(turning, binAt, units);
    else this.drawOne(turning, binAt(this.pick), units);
    if (this.probe >= 0) this.drawProbe();
  }

  private drawOne(turning: boolean, bin: number, units: UnitSystem): void {
    const c = this.sim.cyl[this.pick];
    const mean = [0, 0];
    this.loops.forEach((path, end) => {
      const trace = end ? c.trBottom : c.trTop;
      let d = '';
      let area = 0;
      for (let b = 0; b < BINS; b++) {
        const p = trace[b] || ATM;
        d += `${b ? 'L' : 'M'}${this.sx(TRAVEL[b]).toFixed(1)} ${this.sy(p).toFixed(1)}`;
        const n = (b + 1) % BINS;
        area += 0.5 * (p + (trace[n] || ATM)) * (TRAVEL[n] - TRAVEL[b]);
      }
      path.setAttribute('d', `${d}Z`);
      path.classList.toggle('stale', !turning);
      mean[end] = end ? -area : area;
      const at = turning ? trace[bin] || ATM : (end ? c.bottom : c.top).p;
      this.points[end].setAttribute('cx', this.sx(TRAVEL[bin]).toFixed(1));
      this.points[end].setAttribute('cy', this.sy(at).toFixed(1));
    });
    const mep = Math.sign(this.sim.omega || 1) * (mean[0] + mean[1]) * 0.5;
    const imperial = units === 'imperial';
    put(this.figures, turning ? `Mean pressure ${formatNumber(mep, 'pressure', units, imperial ? 0 : 2)} ${imperial ? 'psi' : 'bar'} · ${power(c.power, units)}` : `${CYL_NAMES[this.pick]}: standing. The loops are the last turn.`);
  }

  private drawAll(turning: boolean, binAt: (k: number) => number, units: UnitSystem): void {
    const { sim } = this;
    let constant = 0; // pressure times volume of the steam in the HP cylinder when its valve shuts
    for (let k = 0; k < 3; k++) {
      const trace = sim.cyl[k].trTop;
      let d = '';
      let area = 0;
      for (let b = 0; b < BINS; b++) {
        const v = volTop(k, TRAVEL[b]);
        const p = trace[b] || ATM;
        d += `${b ? 'L' : 'M'}${this.sx(v / V_END).toFixed(1)} ${this.sy(p).toFixed(1)}`;
        if (k === 0) constant = Math.max(constant, p * v);
        const n = (b + 1) % BINS;
        area += 0.5 * (p + (trace[n] || ATM)) * (volTop(k, TRAVEL[n]) - v);
      }
      this.three[k].setAttribute('d', `${d}Z`);
      this.three[k].classList.toggle('stale', !turning);
      const bin = binAt(k);
      const at = turning ? trace[bin] || ATM : sim.cyl[k].top.p;
      this.threePoints[k].setAttribute('cx', this.sx(volTop(k, TRAVEL[bin]) / V_END).toFixed(1));
      this.threePoints[k].setAttribute('cy', this.sy(at).toFixed(1));
      // the names of the first two stand inside their loops; the third is too low for that, and has its name above the dashed line
      const open = turning && Math.abs(area) > 2e3;
      this.names[k].setAttribute('visibility', open ? 'visible' : 'hidden');
      if (!open) continue;
      const most = trace.reduce((a, b) => Math.max(a, b), 0);
      const least = trace.reduce((a, b) => Math.min(a, b), 99e5);
      const x = this.sx(volTop(k, k === 2 ? 0.8 : 0.45) / V_END);
      const y = k === 2 ? this.sy(Math.max(most, constant / volTop(k, 0.7))) - 5 : this.sy((most + least) / 2 - (k ? 0.1 : 0.2) * (most - least)) + 3.5;
      this.names[k].setAttribute('x', x.toFixed(1));
      this.names[k].setAttribute('y', y.toFixed(1));
    }
    // ── the same steam in one great cylinder ──
    const running = turning && sim.outputs.power > 150e3;
    this.ideal.setAttribute('visibility', running ? 'visible' : 'hidden');
    if (running) {
      const top = sim.outputs.chestP + ATM;
      const v0 = constant / top;
      let d = `M${this.sx(0).toFixed(1)} ${this.sy(top).toFixed(1)}`;
      for (let i = 0; i <= 40; i++) {
        const v = v0 * Math.pow(V_END / v0, i / 40);
        d += `L${this.sx(v / V_END).toFixed(1)} ${this.sy(constant / v).toFixed(1)}`;
      }
      this.ideal.setAttribute('d', d);
    }
    const o = sim.outputs;
    const perTurn = Math.abs(o.rpm) > 5 ? (o.steam * 60) / Math.abs(o.rpm) : 0;
    put(this.figures, turning ? `${power(o.power, units)} from ${units === 'imperial' ? `${(perTurn * 2.20462).toFixed(1)} lb` : `${perTurn.toFixed(1)} kg`} of steam a turn` : 'Standing. The loops are the last turn.');
  }
}
