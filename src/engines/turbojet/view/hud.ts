import * as THREE from 'three';
import { clamp } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { BLEED_CLOSES, type MapCondition, chokeFlow, speedLinePR, staticInlet, steadyFuel, surgeFlow, surgePR } from '../cycle';
import type { TurbojetSim } from '../sim';
import { gasColor } from './gasPath';

/**
 * The turbojet's overlay: what the gas is doing at each station along the
 * engine, and where the compressor is working on its map.
 *
 * The map is the picture that explains surge. Each grey curve is the pressure
 * the compressor can hold at one speed, against the air it passes; the dashed
 * line joins the points where the flow breaks down. The engine normally lives
 * on the blue line, a safe distance below. Too much fuel too quickly drives
 * the working point up toward the dashed line.
 */

const SVG = 'http://www.w3.org/2000/svg';
const K = 273.15;

// plot area of the compressor map, in px
const W = 278;
const H = 168;
const PLOT = { x0: 30, x1: W - 8, y0: 8, y1: H - 30 };
const FLOW_MAX = 1.15;
const PR_MIN = 1;
const PR_MAX = 7;
const sx = (w: number) => PLOT.x0 + (clamp(w, 0, FLOW_MAX) / FLOW_MAX) * (PLOT.x1 - PLOT.x0);
const sy = (pr: number) => PLOT.y1 - ((clamp(pr, PR_MIN, PR_MAX) - PR_MIN) / (PR_MAX - PR_MIN)) * (PLOT.y1 - PLOT.y0);
const SPEED_LINES = [0.4, 0.6, 0.8, 1.0];
const TRAIL = 36;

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

const path = (pts: [number, number][]) => pts.map(([w, pr], i) => `${i ? 'L' : 'M'}${sx(w).toFixed(1)} ${sy(pr).toFixed(1)}`).join('');

/** Value of a line given as points sorted by x, at x; null outside it. */
function valueAt(pts: [number, number][], x: number): number | null {
  if (pts.length < 2 || x < pts[0][0] || x > pts[pts.length - 1][0]) return null;
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return null;
}

interface StationRow {
  swatch: HTMLElement;
  a: HTMLElement;
  b: HTMLElement;
}

const tmp = new THREE.Color();
const cssOf = (c: THREE.Color) => `rgb(${Math.round(255 * Math.min(1, c.r))}, ${Math.round(255 * Math.min(1, c.g))}, ${Math.round(255 * Math.min(1, c.b))})`;

export class TurbojetHud {
  readonly element: HTMLElement;
  private rows: StationRow[] = [];
  private mapBox: HTMLElement;
  private toggle: HTMLButtonElement;
  private surgePath: SVGPathElement;
  private speedPaths: SVGPathElement[] = [];
  private speedLabels: SVGTextElement[] = [];
  private surgeLabel: SVGTextElement;
  private trail: SVGPolylineElement;
  private point: SVGCircleElement;
  private cross: SVGLineElement;
  private tip: HTMLElement;
  private tipFlow: HTMLElement;
  private tipSurge: HTMLElement;
  private tipSteady: HTMLElement;
  private steady: [number, number][] = [];
  private surge: [number, number][] = [];
  private mapKey = '';
  private history: number[] = [];
  /** flow the crosshair stands at, or -1 when it is not shown */
  private probe = -1;

  constructor(private sim: TurbojetSim) {
    const root = (this.element = div('cycle-hud gas-hud'));
    div('cycle-title', 'Gas path', root);
    const table = div('gas-table', undefined, root);
    for (const name of ['Intake', 'Compressor delivery', 'Turbine entry', 'Jet pipe', 'Nozzle']) {
      const row = div('gas-row', undefined, table);
      const swatch = div('gas-swatch', undefined, row);
      div('gas-name', name, row);
      const a = div('gas-num', undefined, row);
      const b = div('gas-num', undefined, row);
      this.rows.push({ swatch, a, b });
    }

    // the map folds away: it is the larger half of the display, and not always wanted
    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'gas-toggle';
    this.toggle.textContent = 'Compressor map';
    this.toggle.title = 'Where the compressor is working, and how far it is from surge';
    this.toggle.addEventListener('click', () => (this.mapVisible = !this.mapVisible));
    root.append(this.toggle);
    this.mapBox = div('gas-map', undefined, root);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'map-svg', tabindex: 0, role: 'img' });
    svg.setAttribute('aria-label', 'Compressor map: pressure ratio against air flow, with the surge line, the steady running line and the present working point');
    this.mapBox.append(svg);

    // grid and axes: hairlines, with the pressure ratio read off the left and the flow off the bottom
    for (const pr of [1, 3, 5, 7]) {
      el('line', { x1: PLOT.x0, x2: PLOT.x1, y1: sy(pr), y2: sy(pr), class: pr === 1 ? 'map-axis' : 'map-grid' }, svg);
      el('text', { x: PLOT.x0 - 5, y: sy(pr) + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg).textContent = String(pr);
    }
    for (const w of [0, 0.5, 1]) {
      el('line', { x1: sx(w), x2: sx(w), y1: PLOT.y1, y2: PLOT.y1 + 3, class: 'map-axis' }, svg);
      el('text', { x: sx(w), y: PLOT.y1 + 14, class: 'map-tick', 'text-anchor': 'middle' }, svg).textContent = `${w * 100}`;
    }
    el('text', { x: (PLOT.x0 + PLOT.x1) / 2, y: H - 3, class: 'map-title', 'text-anchor': 'middle' }, svg).textContent = 'Air flow, % of full (corrected)';
    const yTitle = el('text', { x: 9, y: (PLOT.y0 + PLOT.y1) / 2, class: 'map-title', 'text-anchor': 'middle', transform: `rotate(-90 9 ${(PLOT.y0 + PLOT.y1) / 2})` }, svg);
    yTitle.textContent = 'Pressure ratio';

    // lines of constant speed, named where they reach the bottom; the last two end close together, so the last name sits a line higher
    for (const n of SPEED_LINES) {
      this.speedPaths.push(el('path', { class: 'map-speed' }, svg));
      const last = n === SPEED_LINES[SPEED_LINES.length - 1];
      const label = el('text', { class: 'map-tick', y: PLOT.y1 - (last ? 16 : 4) }, svg);
      label.textContent = `${n * 100} %`;
      this.speedLabels.push(label);
    }
    this.surgePath = el('path', { class: 'map-surge' }, svg);
    this.surgeLabel = el('text', { class: 'map-label', 'text-anchor': 'end' }, svg);
    this.surgeLabel.textContent = 'Surge line';

    // where the engine settles at each speed, on the stand at sea level
    for (let n = 0.2; n <= 1.051; n += 0.05) {
      const p = steadyFuel(n, staticInlet({ bleed: n < BLEED_CLOSES, wear: 0, distortion: 0 }));
      if (p) this.steady.push([p.state.wCorr, p.state.PR]);
    }
    el('path', { class: 'map-steady', d: path(this.steady) }, svg);

    this.cross = el('line', { class: 'map-cross', y1: PLOT.y0, y2: PLOT.y1, visibility: 'hidden' }, svg);
    this.trail = el('polyline', { class: 'map-trail' }, svg);
    this.point = el('circle', { class: 'map-point', r: 4.5 }, svg);

    const legend = div('cycle-legend', undefined, this.mapBox);
    const key = (cls: string, text: string) => {
      const item = document.createElement('span');
      item.className = `map-key ${cls}`;
      item.textContent = text;
      legend.append(item);
    };
    key('steady', 'Steady running');
    key('now', 'Now');
    key('speed', 'Constant rpm');

    // read-out under the pointer: every line at that air flow
    this.tip = div('map-tip', undefined, this.mapBox);
    this.tip.hidden = true;
    this.tipFlow = div('map-tip-head', undefined, this.tip);
    const tipRow = (cls: string, name: string): HTMLElement => {
      const row = div('map-tip-row', undefined, this.tip);
      const stroke = document.createElement('i');
      stroke.className = cls;
      const value = document.createElement('b');
      const label = document.createElement('span');
      label.textContent = name;
      row.append(stroke, value, label);
      return value;
    };
    this.tipSurge = tipRow('surge', 'Surge line');
    this.tipSteady = tipRow('steady', 'Steady running');

    const probeAt = (clientX: number) => {
      const box = svg.getBoundingClientRect();
      const x = ((clientX - box.left) / box.width) * W;
      this.setProbe((clamp(x, PLOT.x0, PLOT.x1) - PLOT.x0) / (PLOT.x1 - PLOT.x0) * FLOW_MAX);
    };
    svg.addEventListener('pointermove', (e) => probeAt(e.clientX));
    svg.addEventListener('pointerleave', () => {
      if (document.activeElement !== svg) this.setProbe(-1);
    });
    svg.addEventListener('focus', () => {
      if (this.probe < 0) this.setProbe(clamp(this.sim.cycle.wCorr, 0, FLOW_MAX));
    });
    svg.addEventListener('blur', () => this.setProbe(-1));
    svg.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0;
      if (!step) return;
      e.preventDefault();
      this.setProbe(clamp((this.probe < 0 ? this.sim.cycle.wCorr : this.probe) + step, 0, FLOW_MAX));
    });

    this.mapVisible = false;
    this.update('metric');
  }

  set mapVisible(on: boolean) {
    this.mapBox.hidden = !on;
    this.toggle.setAttribute('aria-expanded', String(on));
    if (on) this.clearTrail();
  }
  get mapVisible(): boolean {
    return !this.mapBox.hidden;
  }

  private setProbe(flow: number): void {
    this.probe = flow;
    this.drawProbe();
  }

  private drawProbe(): void {
    const flow = this.probe;
    const shown = flow >= 0;
    this.cross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.tip.hidden = !shown;
    if (!shown) return;
    const x = sx(flow);
    this.cross.setAttribute('x1', x.toFixed(1));
    this.cross.setAttribute('x2', x.toFixed(1));
    this.tipFlow.textContent = `Air flow ${(flow * 100).toFixed(0)} %`;
    const surge = valueAt(this.surge, flow);
    const steady = valueAt(this.steady, flow);
    this.tipSurge.textContent = surge === null ? '–' : surge.toFixed(2);
    this.tipSteady.textContent = steady === null ? '–' : steady.toFixed(2);
    // beside the crosshair, on whichever side has room
    const left = x > W * 0.56;
    this.tip.style.left = left ? '' : `${x + 10}px`;
    this.tip.style.right = left ? `${W - x + 10}px` : '';
  }

  /** Redraw the lines that move when the compressor's condition changes: bleed, damage, ice. */
  private drawMap(c: MapCondition): void {
    this.surge = [];
    for (let n = 0.15; n <= 1.081; n += 0.03) this.surge.push([surgeFlow(n, c), surgePR(n, c)]);
    this.surgePath.setAttribute('d', path(this.surge.filter(([, pr]) => pr <= PR_MAX + 0.4)));
    SPEED_LINES.forEach((n, i) => {
      const ws = surgeFlow(n, c);
      const wc = chokeFlow(n, c);
      const pts: [number, number][] = [];
      for (let k = 0; k <= 16; k++) {
        const w = ws + ((wc - ws) * k) / 16;
        pts.push([w, speedLinePR(n, w, c)]);
      }
      this.speedPaths[i].setAttribute('d', path(pts));
      const last = n === SPEED_LINES[SPEED_LINES.length - 1];
      this.speedLabels[i].setAttribute('x', (sx(wc) + (last ? -4 : 4)).toFixed(1));
      this.speedLabels[i].setAttribute('text-anchor', last ? 'end' : 'start');
    });
    // name the surge line where it is steep and has room on its left
    const at = 0.86;
    this.surgeLabel.setAttribute('x', (sx(surgeFlow(at, c)) - 7).toFixed(1));
    this.surgeLabel.setAttribute('y', (sy(surgePR(at, c)) + 1).toFixed(1));
    if (this.probe >= 0) this.drawProbe();
  }

  update(units: UnitSystem): void {
    const s = this.sim;
    const c = s.cycle;
    const set = (e: HTMLElement, text: string) => {
      if (e.textContent !== text) e.textContent = text;
    };
    const station = (i: number, T: number, first: string) => {
      const r = this.rows[i];
      set(r.a, first);
      set(r.b, formatValue(T - K, 'temperature', units));
      r.swatch.style.background = cssOf(gasColor(T, tmp));
    };
    station(0, s.T2, formatValue(s.P2, 'pressure', units));
    station(1, c.T3, formatValue(c.P3, 'pressure', units));
    station(2, c.T4, formatValue(c.P4, 'pressure', units));
    station(3, c.T5, formatValue(c.P5, 'pressure', units));
    station(4, c.T8, formatValue(c.V8, 'velocity', units));

    if (this.mapBox.hidden) return;
    const m = s.mapCondition;
    const key = `${m.bleed ? 1 : 0}|${m.wear.toFixed(2)}|${m.distortion.toFixed(2)}`;
    if (key !== this.mapKey) {
      this.mapKey = key;
      this.drawMap(m);
    }
    const x = sx(c.wCorr);
    const y = sy(c.PR);
    this.point.setAttribute('cx', x.toFixed(1));
    this.point.setAttribute('cy', y.toFixed(1));
    const h = this.history;
    h.push(x, y);
    if (h.length > TRAIL * 2) h.splice(0, h.length - TRAIL * 2);
    let pts = '';
    for (let i = 0; i < h.length; i += 2) pts += `${h[i].toFixed(1)},${h[i + 1].toFixed(1)} `;
    this.trail.setAttribute('points', pts);
  }

  /** Forget where the working point has been, after a reset. */
  clearTrail(): void {
    this.history.length = 0;
  }
}
