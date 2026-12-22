import * as THREE from 'three';
import { clamp, clamp01 } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { cssColor, gasColor } from '../../shared/gasColor';
import { HudFit } from '../../shared/hudFit';
import { fuelSchedules, type TurbofanSim } from '../sim';

/**
 * The turbofan's overlay: what the gas is doing at each station along both
 * streams, how the thrust divides between the fan air and the core, and how
 * the two spools keep step.
 *
 * The spool chart is the picture of a two-shaft engine. The control sets the
 * fuel; the fuel drives the core; the core's gas drives the fan through the
 * second turbine. Each fan speed has its own core speed, the blue line. The
 * light core answers first and the heavy fan follows: in an acceleration the
 * working point runs out to the right of the line and climbs back to it; in a
 * deceleration it runs above.
 */

const SVG = 'http://www.w3.org/2000/svg';
const K = 273.15;

// plot area of the spool chart, in px
const W = 278;
const H = 168;
const PLOT = { x0: 30, x1: W - 8, y0: 8, y1: H - 30 };
const N2_MIN = 0.2;
const N2_MAX = 1.1;
const N1_MAX = 1.1;
const sx = (n2: number) => PLOT.x0 + ((clamp(n2, N2_MIN, N2_MAX) - N2_MIN) / (N2_MAX - N2_MIN)) * (PLOT.x1 - PLOT.x0);
const sy = (n1: number) => PLOT.y1 - (clamp(n1, 0, N1_MAX) / N1_MAX) * (PLOT.y1 - PLOT.y0);
const TRAIL = 48;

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

const path = (pts: [number, number][]) => pts.map(([n2, n1], i) => `${i ? 'L' : 'M'}${sx(n2).toFixed(1)} ${sy(n1).toFixed(1)}`).join('');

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

export class TurbofanHud {
  readonly element: HTMLElement;
  private rows: StationRow[] = [];
  private split: { fan: HTMLElement; core: HTMLElement; fanText: HTMLElement; coreText: HTMLElement };
  private mapBox: HTMLElement;
  private toggle: HTMLButtonElement;
  private trail: SVGPolylineElement;
  private point: SVGCircleElement;
  private target: SVGLineElement;
  private cross: SVGLineElement;
  private tip: HTMLElement;
  private tipHead: HTMLElement;
  private tipSteady: HTMLElement;
  private steady: [number, number][] = [];
  private history: number[] = [];
  private fit: HudFit;
  /** core speed the crosshair stands at, or -1 when it is not shown */
  private probe = -1;

  constructor(private sim: TurbofanSim) {
    const root = (this.element = div('cycle-hud gas-hud fan-hud'));
    this.fit = new HudFit(root);
    div('cycle-title', 'Gas path', root);
    const table = div('gas-table', undefined, root);
    for (const name of ['Fan face', 'Fan delivery', 'Booster delivery', 'Compressor delivery', 'Turbine entry', 'Between turbines', 'Core nozzle', 'Fan nozzle']) {
      const row = div('gas-row', undefined, table);
      const swatch = div('gas-swatch', undefined, row);
      div('gas-name', name, row);
      const a = div('gas-num', undefined, row);
      const b = div('gas-num', undefined, row);
      this.rows.push({ swatch, a, b });
    }

    // where the thrust comes from: the fan's air or the core's gas
    const box = div('fan-split', undefined, root);
    const bar = div('fan-split-bar', undefined, box);
    bar.setAttribute('aria-hidden', 'true');
    const fan = div('fan-split-fan', undefined, bar);
    const core = div('fan-split-core', undefined, bar);
    const legend = div('fan-split-legend', undefined, box);
    const fanText = document.createElement('span');
    fanText.className = 'fan-key fan';
    const coreText = document.createElement('span');
    coreText.className = 'fan-key core';
    legend.append(fanText, coreText);
    this.split = { fan, core, fanText, coreText };

    // the chart folds away: it is the larger half of the display, and not always wanted
    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'gas-toggle';
    this.toggle.textContent = 'Spool matching';
    this.toggle.title = 'How the fan speed follows the core speed, in steady running and on the way';
    this.toggle.addEventListener('click', () => (this.mapVisible = !this.mapVisible));
    root.append(this.toggle);
    this.mapBox = div('gas-map', undefined, root);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'map-svg', tabindex: 0, role: 'img' });
    svg.setAttribute('aria-label', 'Spool matching: fan speed against core speed, with the steady running line, the fan speed asked for and the present working point');
    this.mapBox.append(svg);

    for (const n1 of [0, 0.25, 0.5, 0.75, 1]) {
      el('line', { x1: PLOT.x0, x2: PLOT.x1, y1: sy(n1), y2: sy(n1), class: n1 === 0 ? 'map-axis' : 'map-grid' }, svg);
      el('text', { x: PLOT.x0 - 5, y: sy(n1) + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg).textContent = `${n1 * 100}`;
    }
    for (const n2 of [0.2, 0.4, 0.6, 0.8, 1]) {
      el('line', { x1: sx(n2), x2: sx(n2), y1: PLOT.y1, y2: PLOT.y1 + 3, class: 'map-axis' }, svg);
      el('text', { x: sx(n2), y: PLOT.y1 + 14, class: 'map-tick', 'text-anchor': 'middle' }, svg).textContent = `${Math.round(n2 * 100)}`;
    }
    el('text', { x: (PLOT.x0 + PLOT.x1) / 2, y: H - 3, class: 'map-title', 'text-anchor': 'middle' }, svg).textContent = 'Core speed N2, % (corrected)';
    el('text', { x: 9, y: (PLOT.y0 + PLOT.y1) / 2, class: 'map-title', 'text-anchor': 'middle', transform: `rotate(-90 9 ${(PLOT.y0 + PLOT.y1) / 2})` }, svg).textContent = 'Fan speed N1, %';

    // the steady running line, as the control's schedules found it on the test bed
    const sch = fuelSchedules();
    for (let i = 0; i < sch.n2.length; i++) if (sch.steady[i] > 0) this.steady.push([sch.n2[i], sch.n1[i]]);
    el('path', { class: 'map-steady', d: path(this.steady) }, svg);
    const idle = valueAt(this.steady, 0.6);
    if (idle !== null) {
      const label = el('text', { x: sx(0.6) + 6, y: sy(idle) + 12, class: 'map-label' }, svg);
      label.textContent = 'Idle';
      el('circle', { cx: sx(0.6), cy: sy(idle), r: 2.5, class: 'map-mark' }, svg);
    }

    this.target = el('line', { class: 'map-surge', x1: PLOT.x0, x2: PLOT.x1, visibility: 'hidden' }, svg);
    this.cross = el('line', { class: 'map-cross', y1: PLOT.y0, y2: PLOT.y1, visibility: 'hidden' }, svg);
    this.trail = el('polyline', { class: 'map-trail' }, svg);
    this.point = el('circle', { class: 'map-point', r: 4.5 }, svg);

    const keys = div('cycle-legend', undefined, this.mapBox);
    const key = (cls: string, text: string) => {
      const item = document.createElement('span');
      item.className = `map-key ${cls}`;
      item.textContent = text;
      keys.append(item);
    };
    key('steady', 'Steady running');
    key('now', 'Now');
    key('asked', 'Fan speed asked');

    // read-out under the pointer: the steady fan speed at that core speed
    this.tip = div('map-tip', undefined, this.mapBox);
    this.tip.hidden = true;
    this.tipHead = div('map-tip-head', undefined, this.tip);
    const row = div('map-tip-row', undefined, this.tip);
    const stroke = document.createElement('i');
    this.tipSteady = document.createElement('b');
    const label = document.createElement('span');
    label.textContent = 'fan speed, steady';
    row.append(stroke, this.tipSteady, label);

    const probeAt = (clientX: number) => {
      const b = svg.getBoundingClientRect();
      const x = ((clientX - b.left) / b.width) * W;
      this.setProbe(N2_MIN + ((clamp(x, PLOT.x0, PLOT.x1) - PLOT.x0) / (PLOT.x1 - PLOT.x0)) * (N2_MAX - N2_MIN));
    };
    svg.addEventListener('pointermove', (e) => probeAt(e.clientX));
    svg.addEventListener('pointerleave', () => {
      if (document.activeElement !== svg) this.setProbe(-1);
    });
    svg.addEventListener('focus', () => {
      if (this.probe < 0) this.setProbe(clamp(this.sim.n2Corrected, N2_MIN, N2_MAX));
    });
    svg.addEventListener('blur', () => this.setProbe(-1));
    svg.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0;
      if (!step) return;
      e.preventDefault();
      this.setProbe(clamp((this.probe < 0 ? this.sim.n2Corrected : this.probe) + step, N2_MIN, N2_MAX));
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

  private setProbe(n2: number): void {
    this.probe = n2;
    this.drawProbe();
  }

  private drawProbe(): void {
    const n2 = this.probe;
    const shown = n2 >= 0;
    this.cross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.tip.hidden = !shown;
    if (!shown) return;
    const x = sx(n2);
    this.cross.setAttribute('x1', x.toFixed(1));
    this.cross.setAttribute('x2', x.toFixed(1));
    this.tipHead.textContent = `Core speed ${(n2 * 100).toFixed(0)} %`;
    const n1 = valueAt(this.steady, n2);
    this.tipSteady.textContent = n1 === null ? '–' : `${(n1 * 100).toFixed(0)} %`;
    // beside the crosshair, on whichever side has room
    const left = x > W * 0.56;
    this.tip.style.left = left ? '' : `${x + 10}px`;
    this.tip.style.right = left ? `${W - x + 10}px` : '';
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
      r.swatch.style.background = cssColor(gasColor(T, tmp));
    };
    const p = (x: number) => formatValue(x, 'pressure', units);
    station(0, s.T2, p(s.P2));
    station(1, c.T13, p(c.P13));
    station(2, c.T25, p(c.P25));
    station(3, c.T3, p(c.P3));
    station(4, c.T4, p(c.P4));
    station(5, c.T45, p(c.P45));
    station(6, c.T8, formatValue(Math.max(0, c.V8), 'velocity', units));
    station(7, c.T18, formatValue(Math.max(0, c.V18), 'velocity', units));

    // the thrust split: shares of the gross push, so that a reversed fan still shows as the larger part
    const fan = c.thrustBypass;
    const core = c.thrustCore;
    const total = Math.abs(fan) + Math.abs(core);
    const share = total > 50 ? Math.abs(fan) / total : 0.5;
    this.split.fan.style.flexGrow = String(total > 50 ? share : 0);
    this.split.core.style.flexGrow = String(total > 50 ? 1 - share : 0);
    this.split.fan.classList.toggle('reversed', fan < -50);
    const kN = (x: number) => formatValue(x, 'force', units);
    set(this.split.fanText, total > 50 ? `Fan air ${fan < 0 ? '−' : ''}${kN(Math.abs(fan))}${fan < -50 ? ' reversed' : ` (${(share * 100).toFixed(0)} %)`}` : 'Fan air');
    set(this.split.coreText, total > 50 ? `Core ${kN(core)}` : 'Core');

    this.fit.update(this.mapVisible);
    if (this.mapBox.hidden) return;
    const x = sx(s.n2Corrected);
    const y = sy(s.n1Corrected);
    this.point.setAttribute('cx', x.toFixed(1));
    this.point.setAttribute('cy', y.toFixed(1));
    // the fan speed the control is asking for, corrected as the chart is
    const asked = s.running && s.n1Target > 0 ? s.n1Target / Math.sqrt(s.T2 / 288.15) : -1;
    this.target.setAttribute('visibility', asked > 0 ? 'visible' : 'hidden');
    if (asked > 0) {
      const ty = sy(clamp01(asked / N1_MAX) * N1_MAX).toFixed(1);
      this.target.setAttribute('y1', ty);
      this.target.setAttribute('y2', ty);
    }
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
