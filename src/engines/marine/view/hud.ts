import { DEG, clamp, clamp01 } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatNumber, formatValue } from '../../../core/units';
import { HudFit } from '../../shared/hudFit';
import { EXHAUST, FIRING_ORDER, KNOT, N_CYL, OVERSPEED_RPM, SCAVENGE, START_AIR, STROKE, pistonTravel } from '../params';
import { BINS, type MarineSim, START_AIR_PRESSURE } from '../sim';

/**
 * The marine engine's overlay.
 *
 * At the top, the six units in the order they fire. Each bar is one turn of
 * the crankshaft: the power stroke, then the exhaust valve opening, the ports
 * uncovered for scavenging, the valve closing after them, and compression.
 * Beside it the pressure in the cylinder and the temperature of its exhaust:
 * a unit that has stopped firing shows at once. Below, what the engineer
 * watches while manoeuvring: speed against the speed asked for, the fuel index
 * against its limit, scavenge air, starting air and the speed of the ship.
 *
 * A chart that folds away is the indicator card of one unit: pressure against
 * the position of the piston, the oldest instrument there is for looking
 * inside a cylinder. The area of the loop is the work of one turn.
 */

const SVG = 'http://www.w3.org/2000/svg';
const K = 273.15;
const BAR = 1e5;
const PSI = 6894.76;
const SEGMENTS = ['power', 'exhaust', 'scavenge', 'exhaust', 'compression'] as const;
const SEGMENT_LABEL = { power: 'Power', exhaust: 'Exhaust valve open', scavenge: 'Ports open', compression: 'Compression' } as const;

// the card, in px
const W = 288;
const H = 172;
const PLOT = { x0: 36, x1: W - 10, y0: 12, y1: 136 };
const sx = (travel: number) => PLOT.x0 + clamp01(travel) * (PLOT.x1 - PLOT.x0);

/** Share of the stroke the piston has gone down at the middle of each trace bin. */
const TRAVEL = Float32Array.from({ length: BINS }, (_, b) => pistonTravel(((b + 0.5) * 360 * DEG) / BINS) / STROKE);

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

interface CycleRow {
  cyl: number;
  row: HTMLElement;
  segments: HTMLElement[];
  cursor: HTMLElement;
  pressure: HTMLElement;
  egt: HTMLElement;
}

interface Meter {
  fill: HTMLElement;
  tick: HTMLElement | null;
  value: HTMLElement;
}

export class MarineHud {
  readonly element: HTMLElement;
  private rows: CycleRow[] = [];
  private meters: Meter[] = [];
  private toggle: HTMLButtonElement;
  private chartBox: HTMLElement;
  private picks: HTMLButtonElement[] = [];
  private loop: SVGPathElement;
  private now: SVGCircleElement;
  private yTicks: SVGTextElement[] = [];
  private yLabel: SVGTextElement;
  private cross: SVGLineElement;
  private marks: SVGCircleElement[] = [];
  private figures: HTMLElement;
  private tip: HTMLElement;
  private tipHead: HTMLElement;
  private tipValue: HTMLElement[] = [];
  private units: UnitSystem = 'metric';
  /** the unit whose card is drawn */
  private unit = 0;
  private fit: HudFit;
  /** where the crosshair stands, as a share of the stroke, or -1 when it is not shown */
  private probe = -1;
  private dir = 0;

  constructor(private sim: MarineSim) {
    const root = (this.element = div('cycle-hud loco-hud marine-hud'));
    this.fit = new HudFit(root);
    div('cycle-title', 'Six units, in firing order', root);
    for (const n of FIRING_ORDER) {
      const cyl = n - 1;
      const row = div('cycle-row', undefined, root);
      const name = span('cycle-num', `${cyl + 1}`, row);
      name.title = `Unit ${cyl + 1}, counted from the forward end`;
      const bar = span('cycle-bar', undefined, row);
      bar.title = 'One turn of the crankshaft, from top dead centre round to top dead centre';
      const segments = SEGMENTS.map((s) => {
        const seg = document.createElement('i');
        seg.className = `cycle-seg ${s}`;
        bar.append(seg);
        return seg;
      });
      const cursor = document.createElement('b');
      cursor.className = 'cycle-cursor';
      bar.append(cursor);
      const pressure = span('cycle-p', undefined, row);
      pressure.title = 'Pressure in the cylinder';
      const egt = span('cycle-p', undefined, row);
      egt.title = 'Temperature of the exhaust leaving this unit';
      this.rows.push({ cyl, row, segments, cursor, pressure, egt });
    }
    const legend = div('cycle-legend', undefined, root);
    for (const s of ['power', 'exhaust', 'scavenge', 'compression'] as const) span(`cycle-key ${s}`, SEGMENT_LABEL[s], legend);
    span('cycle-key air', 'Starting air', legend).title = 'While the engine is being started, the first part of each down stroke is lit: compressed air is pushing that piston.';

    // what the engineer watches while manoeuvring
    const meters = div('loco-meters', undefined, root);
    const meter = (label: string, hint: string, mark: boolean) => {
      const row = div('loco-meter-row', undefined, meters);
      row.title = hint;
      span('loco-meter-name', label, row);
      const track = span('loco-meter', undefined, row);
      const fill = document.createElement('i');
      fill.className = 'loco-meter-fill';
      track.append(fill);
      let tick: HTMLElement | null = null;
      if (mark) {
        tick = document.createElement('b');
        tick.className = 'loco-meter-tick';
        track.append(tick);
      }
      const value = span('loco-meter-value', undefined, row);
      this.meters.push({ fill, tick, value });
    };
    meter('Speed', 'Shaft speed. The mark is the speed the governor is working to: it moves the fuel index until the two agree.', true);
    meter('Fuel index', 'How much fuel each injection gets. The mark is as far as the limiters let the index go at the present speed and scavenge pressure.', true);
    meter('Scavenge', 'Pressure of the air in the scavenge receiver above the atmosphere. It follows the turbocharger, which follows the exhaust, which follows the fuel: always some seconds behind.', false);
    meter('Start air', 'Pressure in the starting air bottles. Every start takes a bite out of it; the mark is at 12 bar, below which only a few starts are left.', true);
    meter('Ship', 'Speed of the ship through the water. Forty-five thousand tonnes answer slowly: the engine is at its new speed long before the ship is.', false);

    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'gas-toggle';
    this.toggle.textContent = 'Indicator card';
    this.toggle.title = 'Pressure in one cylinder against the position of its piston, over the last turn. The area inside the loop is the work the gas did on the piston.';
    this.toggle.addEventListener('click', () => (this.chartVisible = !this.chartVisible));
    root.append(this.toggle);
    this.chartBox = div('gas-map', undefined, root);

    const pick = div('unit-pick', undefined, this.chartBox);
    pick.setAttribute('role', 'group');
    pick.setAttribute('aria-label', 'Unit whose card is shown');
    span('unit-pick-label', 'Unit', pick);
    for (let i = 0; i < N_CYL; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'unit-btn';
      b.textContent = `${i + 1}`;
      b.title = `Show the card of unit ${i + 1}`;
      b.addEventListener('click', () => this.setUnit(i));
      pick.append(b);
      this.picks.push(b);
    }

    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'map-svg', tabindex: 0, role: 'img' });
    svg.setAttribute('aria-label', 'Indicator card: pressure in the cylinder against the position of the piston over one turn. The upper branch of the loop is the power stroke, the lower one compression.');
    this.chartBox.append(svg);
    for (let k = 0; k <= 4; k++) {
      const y = PLOT.y1 - (k / 4) * (PLOT.y1 - PLOT.y0);
      el('line', { x1: PLOT.x0, x2: PLOT.x1, y1: y, y2: y, class: k === 0 ? 'map-axis' : 'map-grid' }, svg);
      this.yTicks.push(el('text', { x: PLOT.x0 - 5, y: y + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg));
    }
    this.yLabel = el('text', { x: PLOT.x0 + 4, y: PLOT.y0 + 9, class: 'map-label' }, svg);
    for (const [t, text, anchor] of [
      [0, 'top', 'start'],
      [0.5, 'half stroke', 'middle'],
      [1, 'bottom', 'end'],
    ] as [number, string, string][]) {
      el('line', { x1: sx(t), x2: sx(t), y1: PLOT.y1, y2: PLOT.y1 + 3, class: 'map-axis' }, svg);
      el('text', { x: sx(t), y: PLOT.y1 + 14, class: 'map-tick', 'text-anchor': anchor }, svg).textContent = text;
    }
    el('text', { x: (PLOT.x0 + PLOT.x1) / 2, y: H - 5, class: 'map-tick', 'text-anchor': 'middle' }, svg).textContent = 'Position of the piston';
    this.loop = el('path', { class: 'map-steady card-loop' }, svg);
    this.cross = el('line', { class: 'map-cross', y1: PLOT.y0, y2: PLOT.y1, visibility: 'hidden' }, svg);
    for (let k = 0; k < 2; k++) this.marks.push(el('circle', { r: 4, class: 'card-mark', visibility: 'hidden' }, svg));
    this.now = el('circle', { r: 4.5, class: 'map-point' }, svg);

    const key = div('cycle-legend loco-key', undefined, this.chartBox);
    span('map-key steady', 'the last turn', key);
    span('map-key now', 'now', key);
    this.figures = div('card-figures', undefined, this.chartBox);
    this.figures.title = 'Mean indicated pressure: the steady pressure that would do the same work over one stroke. Compression pressure: at top dead centre before the fuel burns. Peak pressure: the highest in the turn.';

    // read-out under the pointer: both branches of the loop at that position of the piston
    this.tip = div('map-tip loco-tip', undefined, this.chartBox);
    this.tip.hidden = true;
    this.tipHead = div('map-tip-head', undefined, this.tip);
    for (const text of ['going down: power', 'coming up: compression']) {
      const row = div('map-tip-row', undefined, this.tip);
      const value = document.createElement('b');
      const label = document.createElement('span');
      label.textContent = text;
      row.append(value, label);
      this.tipValue.push(value);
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
      if (this.probe < 0) this.setProbe(0.1);
    });
    svg.addEventListener('blur', () => this.setProbe(-1));
    svg.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0;
      if (!step) return;
      e.preventDefault();
      this.setProbe(clamp((this.probe < 0 ? 0.1 : this.probe) + step, 0, 1));
    });

    this.setUnit(0);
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

  private setUnit(i: number): void {
    this.unit = i;
    this.picks.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
  }

  private setProbe(travel: number): void {
    this.probe = travel;
    this.drawProbe();
  }

  /** Top of the pressure scale, Pa. */
  private top(): number {
    return this.units === 'imperial' ? 3000 * PSI : 200 * BAR;
  }

  private sy(p: number): number {
    return PLOT.y1 - clamp01(p / this.top()) * (PLOT.y1 - PLOT.y0);
  }

  /** Pressure recorded in a bin of the unit shown, Pa. */
  private pressureAt(bin: number): number {
    const p = this.sim.cyl[this.unit].trP[bin];
    return p > 0 ? p : this.sim.amb.p;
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
    // the bin nearest that position of the piston, on the way down and on the way up
    const half = BINS / 2;
    let down = 0;
    for (let b = 1; b < half; b++) if (Math.abs(TRAVEL[b] - t) < Math.abs(TRAVEL[down] - t)) down = b;
    const up = BINS - 1 - down;
    [down, up].forEach((bin, k) => {
      const p = this.pressureAt(bin);
      this.marks[k].setAttribute('cx', sx(TRAVEL[bin]).toFixed(1));
      this.marks[k].setAttribute('cy', this.sy(p).toFixed(1));
      this.tipValue[k].textContent = formatValue(p, 'pressure', this.units, p < 20 * BAR ? 1 : 0);
    });
    this.tipHead.textContent = t < 0.005 ? 'Piston at the top' : t > 0.995 ? 'Piston at the bottom' : `Piston ${(t * 100).toFixed(0)} % of the way down`;
    // beside the crosshair, on whichever side has room
    const left = x > W * 0.5;
    this.tip.style.left = left ? '' : `${x + 10}px`;
    this.tip.style.right = left ? `${W - x + 10}px` : '';
  }

  /**
   * @param beta the cam angle of each unit at the crank angle being shown, degrees
   * @param bins the trace bin of each unit at that angle
   */
  update(units: UnitSystem, beta: number[], bins: number[]): void {
    const sim = this.sim;
    this.fit.update(this.chartVisible);
    const dir = sim.dirCam;
    // the exhaust cam is fixed on its shaft, so astern its two flanks change places
    const open = dir > 0 ? EXHAUST.open : 360 - EXHAUST.close;
    const close = dir > 0 ? EXHAUST.close : 360 - EXHAUST.open;
    if (dir !== this.dir) {
      this.dir = dir;
      const widths = [open, SCAVENGE.open - open, SCAVENGE.close - SCAVENGE.open, close - SCAVENGE.close, 360 - close];
      for (const r of this.rows) r.segments.forEach((seg, k) => (seg.style.flexGrow = String(widths[k])));
    }
    const turning = Math.abs(sim.omega) > 0.25;
    for (const r of this.rows) {
      const b = beta[r.cyl];
      const phase = b < open ? 'power' : b < SCAVENGE.open ? 'exhaust' : b < SCAVENGE.close ? 'scavenge' : b < close ? 'exhaust' : 'compression';
      r.cursor.style.left = `${((b / 360) * 100).toFixed(1)}%`;
      if (r.row.dataset.stroke !== phase) r.row.dataset.stroke = phase;
      const c = sim.cyl[r.cyl];
      const recorded = c.trP[bins[r.cyl]];
      const p = turning && recorded > 0 ? recorded : c.p > 0 ? c.p : sim.amb.p;
      const text = formatValue(p, 'pressure', units, p < 20 * BAR ? 1 : 0);
      if (r.pressure.textContent !== text) r.pressure.textContent = text;
      const egt = formatValue(c.egt - K, 'temperature', units);
      if (r.egt.textContent !== egt) r.egt.textContent = egt;
      // a unit that should be firing and is not
      const dead = sim.running && c.fireRate < 0.3;
      if (r.row.classList.contains('dead') !== dead) r.row.classList.toggle('dead', dead);
      // starting air is pushing this piston down
      const air = sim.airOn && b > START_AIR.open && b < START_AIR.close;
      if (r.row.classList.contains('air') !== air) r.row.classList.toggle('air', air);
    }

    const rpm = sim.rpmShown;
    const span_ = OVERSPEED_RPM + 1;
    const scav = Math.max(0, sim.pMan - sim.amb.p);
    const start = Math.max(0, sim.pStart - sim.amb.p);
    const knots = sim.shipV / KNOT;
    const set = (m: Meter, fill: number, tick: number, text: string) => {
      m.fill.style.width = `${(clamp01(fill) * 100).toFixed(1)}%`;
      if (m.tick) {
        m.tick.hidden = !(tick >= 0);
        if (tick >= 0) m.tick.style.left = `${(clamp01(tick) * 100).toFixed(1)}%`;
      }
      if (m.value.textContent !== text) m.value.textContent = text;
    };
    const way = (v: number, dead: number) => (v < -dead ? ' astern' : '');
    set(this.meters[0], Math.abs(rpm) / span_, sim.fuelOn && sim.speedRef > 0 ? sim.speedRef / span_ : -1, `${Math.round(Math.abs(rpm))} rpm${way(rpm, 0.5)}`);
    set(this.meters[1], sim.index, sim.indexLimit, `${(sim.index * 100).toFixed(0)} %`);
    set(this.meters[2], scav / (3 * BAR), -1, formatValue(scav, 'pressure', units, 2));
    set(this.meters[3], start / START_AIR_PRESSURE, (12 * BAR) / START_AIR_PRESSURE, formatValue(start, 'pressure', units, 1));
    set(this.meters[4], Math.abs(knots) / 16, -1, `${Math.abs(knots).toFixed(1)} kn${way(knots, 0.05)}`);

    if (this.chartBox.hidden) return;
    if (this.units !== units || !this.yLabel.textContent) {
      this.units = units;
      const imperial = units === 'imperial';
      this.yTicks.forEach((t, k) => (t.textContent = `${(imperial ? 750 : 50) * k}`));
      this.yLabel.textContent = `Pressure, ${imperial ? 'psi' : 'bar'}`;
    }
    const c = sim.cyl[this.unit];
    let d = '';
    for (let b = 0; b < BINS; b++) d += `${b ? 'L' : 'M'}${sx(TRAVEL[b]).toFixed(1)} ${this.sy(this.pressureAt(b)).toFixed(1)}`;
    this.loop.setAttribute('d', `${d}Z`);
    this.loop.classList.toggle('stale', !turning);
    const bin = bins[this.unit];
    const pNow = turning && c.trP[bin] > 0 ? c.trP[bin] : c.p > 0 ? c.p : sim.amb.p;
    this.now.setAttribute('cx', sx(pistonTravel(beta[this.unit] * DEG) / STROKE).toFixed(1));
    this.now.setAttribute('cy', this.sy(pNow).toFixed(1));
    // one line under the card: the unit is written once, after the last figure
    const n = (p: number, decimals: number) => formatNumber(p, 'pressure', units, decimals);
    const text = turning
      ? `Mean ${n(c.imep, units === 'imperial' ? 0 : 1)} · compression ${n(c.pCompression, 0)} · peak ${formatValue(c.peakPLast, 'pressure', units, 0)}`
      : `Unit ${this.unit + 1}: stopped. The loop is its last turn.`;
    if (this.figures.textContent !== text) this.figures.textContent = text;
    if (this.probe >= 0) this.drawProbe();
  }
}
