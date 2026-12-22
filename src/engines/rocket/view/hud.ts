import * as THREE from 'three';
import { clamp } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { cssColor, gasColor } from '../../shared/gasColor';
import { HudFit } from '../../shared/hudFit';
import { FLOW, css } from '../../shared/rigkit';
import { SEPARATION_RATIO, THROAT_AREA, flameTemp, machAt, machSubsonicAt, pressureRatio, temperatureRatio, wallPressureRatio } from '../cycle';
import { Y, Y_EXIT, Y_EXT_EXIT, chamberContour, extensionContour, radiusAt } from '../model/layout';
import type { RocketSim } from '../sim';
import { OXYGEN_COLOR } from './flows';

/**
 * The rocket's overlay: pressure and temperature at each station from the run
 * tanks to the nozzle exit, and a chart of the pressure on the nozzle's wall.
 *
 * The chart is the picture of what altitude does to a nozzle. From the
 * chamber the gas pressure falls through the throat and on down the bell, the
 * same shape at any throttle, only higher or lower. Where it is still above
 * the outside air at the exit the jet leaves pushing outward and goes on
 * spreading; where it is below, the air squeezes the jet. Too far below, about
 * four tenths of the outside pressure, the flow lets go of the wall before the
 * exit, and the rest of the bell does nothing but shake.
 */

const SVG = 'http://www.w3.org/2000/svg';
const K = 273.15;
const FUEL_T = 290;

// plot area of the nozzle chart, in px
const W = 278;
const H = 172;
const PLOT = { x0: 34, x1: W - 8, y0: 8, y1: H - 30 };
/** pressure axis, decades of bar */
const P_MIN = -2;
const P_MAX = 2.2;
const sy = (p: number) => {
  const l = Math.log10(Math.max(1e-9, p / 1e5));
  return PLOT.y1 - ((clamp(l, P_MIN, P_MAX) - P_MIN) / (P_MAX - P_MIN)) * (PLOT.y1 - PLOT.y0);
};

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

interface StationRow {
  swatch: HTMLElement;
  a: HTMLElement;
  b: HTMLElement;
}

/** A point on the nozzle: depth below the injector face, m, area ratio, and whether it is past the throat. */
interface Station {
  depth: number;
  eps: number;
  supersonic: boolean;
}

const tmp = new THREE.Color();
const STATIONS = ['Oxygen tank', 'Fuel tank', 'Oxygen pump out', 'Fuel pump out', 'Gas generator', 'Turbine exit', 'Chamber', 'Throat', 'Nozzle exit'];

export class RocketHud {
  readonly element: HTMLElement;
  private rows: StationRow[] = [];
  private mapBox: HTMLElement;
  private toggle: HTMLButtonElement;
  private wall: SVGPathElement;
  private dead: SVGPathElement;
  private air: SVGLineElement;
  private sep: SVGLineElement;
  private airLabel: SVGTextElement;
  private point: SVGCircleElement;
  private cross: SVGLineElement;
  private throatLine: SVGLineElement;
  private throatLabel: SVGTextElement;
  private bellLine: SVGLineElement;
  private bellLabel: SVGTextElement;
  private tip: HTMLElement;
  private tipHead: HTMLElement;
  private tipWall: HTMLElement;
  private tipAir: HTMLElement;
  private tipMach: HTMLElement;
  private status: HTMLElement;
  private ticks: SVGGElement;
  private fit: HudFit;
  /** the nozzle as the chart draws it: stations from the injector face to the exit */
  private stations: Station[] = [];
  private length = 1;
  private extension: boolean | null = null;
  /** depth the crosshair stands at, m, or -1 when it is not shown */
  private probe = -1;

  constructor(private sim: RocketSim) {
    const root = (this.element = div('cycle-hud gas-hud rocket-hud'));
    this.fit = new HudFit(root);
    div('cycle-title', 'Propellants and gas', root);
    const table = div('gas-table', undefined, root);
    for (const name of STATIONS) {
      const row = div('gas-row', undefined, table);
      const swatch = div('gas-swatch', undefined, row);
      div('gas-name', name, row);
      const a = div('gas-num', undefined, row);
      const b = div('gas-num', undefined, row);
      this.rows.push({ swatch, a, b });
    }
    this.rows[0].swatch.style.background = css(OXYGEN_COLOR);
    this.rows[1].swatch.style.background = css(FLOW.fuel);
    this.rows[2].swatch.style.background = css(OXYGEN_COLOR);
    this.rows[3].swatch.style.background = css(FLOW.fuel);

    // the chart folds away: it is the larger half of the display, and not always wanted
    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'gas-toggle';
    this.toggle.textContent = 'Nozzle wall pressure';
    this.toggle.title = 'The pressure of the gas on the wall from the chamber to the exit, against the pressure of the air outside';
    this.toggle.addEventListener('click', () => (this.mapVisible = !this.mapVisible));
    root.append(this.toggle);
    this.mapBox = div('gas-map', undefined, root);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'map-svg', tabindex: 0, role: 'img' });
    svg.setAttribute('aria-label', 'Nozzle wall pressure: the pressure of the gas on the wall from the injector to the exit, on a logarithmic scale, with the outside air pressure and the pressure at which the flow separates from the wall');
    this.mapBox.append(svg);

    for (let d = P_MIN; d <= 2; d++) {
      const y = sy(10 ** d * 1e5);
      el('line', { x1: PLOT.x0, x2: PLOT.x1, y1: y, y2: y, class: d === P_MIN ? 'map-axis' : 'map-grid' }, svg);
      el('text', { x: PLOT.x0 - 5, y: y + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg).textContent = d < 0 ? `0.${'0'.repeat(-d - 1)}1` : `${10 ** d}`;
    }
    this.ticks = el('g', {}, svg);
    el('text', { x: (PLOT.x0 + PLOT.x1) / 2, y: H - 3, class: 'map-title', 'text-anchor': 'middle' }, svg).textContent = 'Distance from the injector, m';
    el('text', { x: 9, y: (PLOT.y0 + PLOT.y1) / 2, class: 'map-title', 'text-anchor': 'middle', transform: `rotate(-90 9 ${(PLOT.y0 + PLOT.y1) / 2})` }, svg).textContent = 'Pressure, bar';

    this.throatLine = el('line', { class: 'map-grid', y1: PLOT.y0, y2: PLOT.y1 }, svg);
    this.throatLabel = el('text', { class: 'map-tick', y: PLOT.y0 + 9 }, svg);
    this.throatLabel.textContent = 'Throat';
    this.bellLine = el('line', { class: 'map-grid', y1: PLOT.y0, y2: PLOT.y1 }, svg);
    this.bellLabel = el('text', { class: 'map-tick', y: PLOT.y0 + 9 }, svg);
    this.sep = el('line', { class: 'map-sep', x1: PLOT.x0, x2: PLOT.x1 }, svg);
    this.air = el('line', { class: 'map-surge', x1: PLOT.x0, x2: PLOT.x1 }, svg);
    this.airLabel = el('text', { class: 'map-label', x: PLOT.x1 - 2, 'text-anchor': 'end' }, svg);
    this.dead = el('path', { class: 'map-dead' }, svg);
    this.wall = el('path', { class: 'map-steady' }, svg);
    this.cross = el('line', { class: 'map-cross', y1: PLOT.y0, y2: PLOT.y1, visibility: 'hidden' }, svg);
    this.point = el('circle', { class: 'map-point', r: 4.5 }, svg);

    const keys = div('cycle-legend', undefined, this.mapBox);
    const key = (cls: string, text: string) => {
      const item = document.createElement('span');
      item.className = `map-key ${cls}`;
      item.textContent = text;
      keys.append(item);
    };
    key('steady', 'Wall');
    key('asked', 'Outside air');
    key('sep', 'Separates');
    key('now', 'Exit');
    this.status = div('rocket-nozzle-status', undefined, this.mapBox);

    // read-out under the pointer: the gas at that point of the nozzle
    this.tip = div('map-tip', undefined, this.mapBox);
    this.tip.hidden = true;
    this.tipHead = div('map-tip-head', undefined, this.tip);
    const tipRow = (cls: string, label: string) => {
      const row = div('map-tip-row', undefined, this.tip);
      const stroke = document.createElement('i');
      if (cls) stroke.className = cls;
      const b = document.createElement('b');
      const span = document.createElement('span');
      span.textContent = label;
      row.append(stroke, b, span);
      return b;
    };
    this.tipWall = tipRow('', 'on the wall');
    this.tipAir = tipRow('surge', 'outside');
    this.tipMach = tipRow('none', 'Mach number');

    const probeAt = (clientX: number) => {
      const b = svg.getBoundingClientRect();
      const x = ((clientX - b.left) / b.width) * W;
      this.setProbe(((clamp(x, PLOT.x0, PLOT.x1) - PLOT.x0) / (PLOT.x1 - PLOT.x0)) * this.length);
    };
    svg.addEventListener('pointermove', (e) => probeAt(e.clientX));
    svg.addEventListener('pointerleave', () => {
      if (document.activeElement !== svg) this.setProbe(-1);
    });
    svg.addEventListener('focus', () => {
      if (this.probe < 0) this.setProbe(Y.injector - Y.throat);
    });
    svg.addEventListener('blur', () => this.setProbe(-1));
    svg.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? -0.05 : e.key === 'ArrowRight' ? 0.05 : 0;
      if (!step) return;
      e.preventDefault();
      this.setProbe(clamp((this.probe < 0 ? Y.injector - Y.throat : this.probe) + step, 0, this.length));
    });

    // on a large screen there is room for the chart from the start
    this.mapVisible = typeof window !== 'undefined' && window.innerWidth >= 1800 && window.innerHeight >= 1000;
    this.update('metric');
  }

  set mapVisible(on: boolean) {
    this.mapBox.hidden = !on;
    this.toggle.setAttribute('aria-expanded', String(on));
  }
  get mapVisible(): boolean {
    return !this.mapBox.hidden;
  }

  private sx(depth: number): number {
    return PLOT.x0 + (clamp(depth, 0, this.length) / this.length) * (PLOT.x1 - PLOT.x0);
  }

  /** Lay out the nozzle along the chart: with or without the extension. */
  private layout(extension: boolean): void {
    this.extension = extension;
    const main = chamberContour();
    const ext = extensionContour();
    const bottom = extension ? Y_EXT_EXIT : Y_EXIT;
    this.length = Y.injector - bottom;
    const rt = Math.sqrt(THROAT_AREA / Math.PI);
    this.stations = [];
    const n = 90;
    for (let i = 0; i <= n; i++) {
      const y = Y.injector - (this.length * i) / n;
      const r = y >= Y_EXIT ? radiusAt(main, y) : radiusAt(ext, y);
      this.stations.push({ depth: Y.injector - y, eps: Math.max(1, (r / rt) ** 2), supersonic: y < Y.throat });
    }
    // the throat exactly, so the curve passes through it
    this.stations.push({ depth: Y.injector - Y.throat, eps: 1, supersonic: true });
    this.stations.sort((a, b) => a.depth - b.depth);
    const xt = this.sx(Y.injector - Y.throat);
    this.throatLine.setAttribute('x1', xt.toFixed(1));
    this.throatLine.setAttribute('x2', xt.toFixed(1));
    this.throatLabel.setAttribute('x', (xt + 3).toFixed(1));
    const xb = this.sx(Y.injector - Y_EXIT);
    this.bellLine.setAttribute('x1', xb.toFixed(1));
    this.bellLine.setAttribute('x2', xb.toFixed(1));
    this.bellLine.setAttribute('visibility', extension ? 'visible' : 'hidden');
    this.bellLabel.setAttribute('x', (xb + 3).toFixed(1));
    this.bellLabel.textContent = extension ? 'Extension' : '';
    this.ticks.replaceChildren();
    const step = this.length > 2.5 ? 1 : 0.5;
    for (let d = 0; d <= this.length + 1e-6; d += step) {
      const x = this.sx(d);
      el('line', { x1: x, x2: x, y1: PLOT.y1, y2: PLOT.y1 + 3, class: 'map-axis' }, this.ticks);
      el('text', { x, y: PLOT.y1 + 14, class: 'map-tick', 'text-anchor': 'middle' }, this.ticks).textContent = step < 1 ? d.toFixed(1) : d.toFixed(0);
    }
  }

  /** Wall pressure over chamber pressure at a station, for a nozzle flowing full. */
  private static ratio(s: Station): number {
    return s.supersonic ? wallPressureRatio(s.eps) : pressureRatio(machSubsonicAt(s.eps));
  }

  private setProbe(depth: number): void {
    this.probe = depth;
    this.drawProbe(this.lastUnits);
  }

  private lastUnits: UnitSystem = 'metric';

  private drawProbe(units: UnitSystem): void {
    const depth = this.probe;
    const shown = depth >= 0;
    this.cross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.tip.hidden = !shown;
    if (!shown) return;
    const x = this.sx(depth);
    this.cross.setAttribute('x1', x.toFixed(1));
    this.cross.setAttribute('x2', x.toFixed(1));
    let st = this.stations[0];
    for (const s of this.stations) if (s.depth <= depth) st = s;
    const sim = this.sim;
    const p = (v: number) => formatValue(v, 'pressure', units, v < 1e4 ? 3 : v < 1e5 ? 2 : 1);
    const where = st.depth < Y.injector - Y.cylinderEnd ? 'Chamber' : !st.supersonic ? 'Converging' : st.eps < 1.02 ? 'Throat' : `Area ratio ${st.eps.toFixed(1)}`;
    this.tipHead.textContent = `${depth.toFixed(2)} m · ${where}`;
    const flowing = sim.pc > sim.pa * 1.2 && sim.lit;
    const separated = flowing && sim.nozzle.separated && st.supersonic && st.eps > sim.nozzle.epsFlow;
    this.tipWall.textContent = !flowing ? '–' : separated ? `≈ ${p(sim.pa)}` : p(sim.pc * RocketHud.ratio(st));
    this.tipAir.textContent = sim.pa > 0 ? p(sim.pa) : 'vacuum';
    const M = st.supersonic ? machAt(st.eps) : machSubsonicAt(st.eps);
    this.tipMach.textContent = !flowing ? '–' : separated ? 'separated' : M.toFixed(2);
    // beside the crosshair, on whichever side has room
    const left = x > W * 0.56;
    this.tip.style.left = left ? '' : `${x + 10}px`;
    this.tip.style.right = left ? `${W - x + 10}px` : '';
  }

  update(units: UnitSystem): void {
    const s = this.sim;
    this.lastUnits = units;
    const set = (e: HTMLElement, text: string) => {
      if (e.textContent !== text) e.textContent = text;
    };
    const p = (x: number) => formatValue(x, 'pressure', units, x < 1e5 ? 2 : 1);
    const T = (k: number) => formatValue(k - K, 'temperature', units);
    const row = (i: number, pressure: number, temp: number, gas = false, on = true) => {
      const r = this.rows[i];
      set(r.a, on ? p(pressure) : '–');
      set(r.b, on ? T(temp) : '–');
      if (gas) r.swatch.style.background = on ? cssColor(gasColor(temp, tmp)) : 'var(--grid)';
    };
    const lit = s.lit;
    const Tc = lit ? flameTemp(s.mr) : 288;
    row(0, s.pTankO, s.Tlox);
    row(1, s.pTankF, FUEL_T);
    row(2, s.pOutO, s.Tpump, false, s.fillO > 0.05 || s.n > 0.02);
    row(3, s.pOutF, FUEL_T, false, s.fillF > 0.05 || s.n > 0.02);
    row(4, s.pGG, s.ggLit ? s.Tgg : s.Tte, true, s.ggLit || s.wSpin > 0.02);
    row(5, s.pTE, s.Tte, true, s.ggLit || s.wSpin > 0.02);
    row(6, s.pc, Tc, true, lit);
    row(7, s.pc * pressureRatio(1), Tc * temperatureRatio(1), true, lit);
    row(8, s.nozzle.pe, Tc * temperatureRatio(s.nozzle.me || 1), true, lit && s.pc > s.pa * 1.5);

    this.fit.update(this.mapVisible);
    if (this.mapBox.hidden) return;
    if (this.extension !== s.extension) this.layout(s.extension);

    // the air outside, and the pressure below which the flow would leave the wall
    const pa = s.pa;
    const vac = pa < 1;
    const ya = sy(pa);
    this.air.setAttribute('y1', ya.toFixed(1));
    this.air.setAttribute('y2', ya.toFixed(1));
    this.airLabel.setAttribute('y', (ya - 4).toFixed(1));
    this.airLabel.textContent = vac ? 'vacuum' : pa < 2e3 ? '' : 'outside air';
    this.air.setAttribute('visibility', vac ? 'hidden' : 'visible');
    const ys = sy(SEPARATION_RATIO * pa);
    this.sep.setAttribute('y1', ys.toFixed(1));
    this.sep.setAttribute('y2', ys.toFixed(1));
    this.sep.setAttribute('visibility', vac || SEPARATION_RATIO * pa < 1e3 ? 'hidden' : 'visible');

    // the wall pressure: the same shape at any throttle, raised or lowered by the chamber pressure
    const flowing = lit && s.pc > s.pa * 1.2;
    const pc = s.pc;
    const sepEps = s.nozzle.separated ? s.nozzle.epsFlow : Infinity;
    let d = '';
    let dead = '';
    let ex = this.sx(this.length);
    let ey = sy(s.nozzle.pe);
    if (flowing) {
      let past = false;
      for (const st of this.stations) {
        const x = this.sx(st.depth).toFixed(1);
        if (st.supersonic && st.eps > sepEps) {
          if (!past) {
            past = true;
            // the flow lets go: the wall pressure jumps back up toward the outside air
            ex = this.sx(st.depth);
            ey = sy(pc * wallPressureRatio(sepEps));
            dead = `M${ex.toFixed(1)} ${ey.toFixed(1)}L${(ex + 4).toFixed(1)} ${sy(0.85 * pa).toFixed(1)}`;
          }
          dead += `L${x} ${sy(0.97 * pa).toFixed(1)}`;
          continue;
        }
        d += `${d ? 'L' : 'M'}${x} ${sy(pc * RocketHud.ratio(st)).toFixed(1)}`;
      }
      if (!past) ey = sy(pc * RocketHud.ratio(this.stations[this.stations.length - 1]));
    }
    this.wall.setAttribute('d', d);
    this.dead.setAttribute('d', dead);
    this.point.setAttribute('visibility', flowing ? 'visible' : 'hidden');
    this.point.setAttribute('cx', ex.toFixed(1));
    this.point.setAttribute('cy', ey.toFixed(1));

    // in words: how the exit pressure stands against the air
    let text = 'Not firing';
    if (flowing) {
      const r = vac ? Infinity : s.nozzle.pe / pa;
      if (s.nozzle.separated) text = `Flow separates at area ratio ${s.nozzle.epsFlow.toFixed(1)} of ${s.eps.toFixed(0)}`;
      else if (vac) text = 'Vacuum: the jet spreads without limit';
      else if (r > 1.15) text = `Under-expanded: exit at ${r.toFixed(1)} × outside`;
      else if (r < 0.87) text = `Over-expanded: exit at ${r.toFixed(2)} × outside`;
      else text = 'Exit pressure matches the air: ideal expansion';
    }
    set(this.status, text);
    if (this.probe >= 0) this.drawProbe(units);
  }
}
