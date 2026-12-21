import { clamp, clamp01 } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { HudFit } from '../../shared/hudFit';
import { FIRING_SEQUENCE, IDLE_RPM, cycleAngleDeg, cylName, strokeOf } from '../params';
import type { LocomotiveSim } from '../sim';

/**
 * The locomotive's overlay.
 *
 * At the top, the twelve cylinders in the order they fire, with the stroke
 * each is on, its pressure and the temperature of its exhaust: a cylinder that
 * has stopped firing shows at once. Below, the governor's business: the speed
 * against the speed asked for, the fuel rack against the limit the boost
 * allows, and the air there is for the fuel. A chart that folds away shows the
 * same quantities over the last forty seconds, which is where the order of
 * events on a throttle change can be read: rack first, then the turbocharger,
 * then the load.
 */

const SVG = 'http://www.w3.org/2000/svg';
const K = 273.15;
const BAR = 1e5;
const PSI = 6894.76;
const HP = 745.7;
const STROKE_LABEL = { intake: 'Intake', compression: 'Compression', power: 'Power', exhaust: 'Exhaust' } as const;

// the chart, in px: four panels on one scale of time
const W = 288;
const PANEL = { label: 10, top: 16, height: 30, pitch: 54 };
const PLOT = { x0: 34, x1: W - 8 };
const SPAN = 40;
const N = 200;
const STEP = SPAN / N;
const AXIS_Y = PANEL.pitch * 3 + PANEL.top + PANEL.height;
const H = AXIS_Y + 18;
const sx = (ago: number) => PLOT.x1 - (clamp(ago, 0, SPAN) / SPAN) * (PLOT.x1 - PLOT.x0);

interface Trace {
  label: (u: UnitSystem) => string;
  /** top of the scale, in the simulation's unit */
  top: (u: UnitSystem) => number;
  /** the figure at the top of the scale */
  topText: (u: UnitSystem) => string;
  value: (s: LocomotiveSim) => number;
  /** what the value is held to or asked to reach, drawn dashed */
  ref?: (s: LocomotiveSim) => number;
  refName?: string;
  format: (v: number, u: UnitSystem) => string;
}

const rpmOf = (s: LocomotiveSim) => Math.abs(s.omega) * 9.5493;
const boostOf = (s: LocomotiveSim) => Math.max(0, s.pMan - s.amb.p);

const TRACES: Trace[] = [
  {
    label: () => 'Engine speed, rpm',
    top: () => 1200,
    topText: () => '1200',
    value: rpmOf,
    ref: (s) => (s.speedRef > 0 ? s.speedRef : NaN),
    refName: 'asked for',
    format: (v) => `${Math.round(v)} rpm`,
  },
  {
    label: () => 'Fuel rack, %',
    top: () => 1,
    topText: () => '100',
    value: (s) => s.rack,
    ref: (s) => s.rackLimit,
    refName: 'limit',
    format: (v) => `${(v * 100).toFixed(0)} %`,
  },
  {
    label: (u) => `Boost, ${u === 'imperial' ? 'psi' : 'bar'}`,
    top: (u) => (u === 'imperial' ? 45 * PSI : 3 * BAR),
    topText: (u) => (u === 'imperial' ? '45' : '3'),
    value: boostOf,
    format: (v, u) => formatValue(v, 'pressure', u, 2),
  },
  {
    label: (u) => `Alternator output, ${u === 'imperial' ? 'hp' : 'kW'}`,
    top: (u) => (u === 'imperial' ? 3500 * HP : 2.5e6),
    topText: (u) => (u === 'imperial' ? '3500' : '2500'),
    value: (s) => s.loadPower,
    format: (v, u) => formatValue(v, 'power', u),
  },
];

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
  cursor: HTMLElement;
  pressure: HTMLElement;
  egt: HTMLElement;
}

interface Meter {
  fill: HTMLElement;
  tick: HTMLElement | null;
  value: HTMLElement;
}

export class LocomotiveHud {
  readonly element: HTMLElement;
  private rows: CycleRow[] = [];
  private meters: Meter[] = [];
  private toggle: HTMLButtonElement;
  private chartBox: HTMLElement;
  private lines: SVGPathElement[] = [];
  private refs: (SVGPathElement | null)[] = [];
  private labels: SVGTextElement[] = [];
  private topTicks: SVGTextElement[] = [];
  private cross: SVGLineElement;
  private fit: HudFit;
  private tip: HTMLElement;
  private tipHead: HTMLElement;
  private tipValue: HTMLElement[] = [];
  private tipName: HTMLElement[] = [];
  private units: UnitSystem | null = null;
  /** how long ago the crosshair stands, s, or -1 when it is not shown */
  private probe = -1;

  // the record: the last forty seconds, oldest first from `head`
  private values = TRACES.map(() => new Float32Array(N));
  private refValues = TRACES.map(() => new Float32Array(N));
  private head = 0;
  private filled = 0;
  private lastSample = -1;

  constructor(private sim: LocomotiveSim) {
    const root = (this.element = div('cycle-hud loco-hud'));
    this.fit = new HudFit(root);
    div('cycle-title', 'Twelve cylinders, in firing order', root);
    for (const cyl of FIRING_SEQUENCE) {
      const row = div('cycle-row', undefined, root);
      const name = span('cycle-num', cylName(cyl), row);
      name.title = `Cylinder ${cylName(cyl)}: ${cylName(cyl)[0]} bank, number ${cylName(cyl)[1]} from the free end`;
      const bar = span('cycle-bar', undefined, row);
      for (const s of ['intake', 'compression', 'power', 'exhaust']) {
        const seg = document.createElement('i');
        seg.className = `cycle-seg ${s}`;
        bar.append(seg);
      }
      const cursor = document.createElement('b');
      cursor.className = 'cycle-cursor';
      bar.append(cursor);
      const pressure = span('cycle-p', undefined, row);
      pressure.title = 'Pressure in the cylinder';
      const egt = span('cycle-p', undefined, row);
      egt.title = 'Temperature of the exhaust leaving this cylinder';
      this.rows.push({ cyl, row, cursor, pressure, egt });
    }
    const legend = div('cycle-legend', undefined, root);
    for (const s of ['intake', 'compression', 'power', 'exhaust'] as const) span(`cycle-key ${s}`, STROKE_LABEL[s], legend);

    // the governor's business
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
    meter('Speed', 'Engine speed. The mark is the speed the throttle notch asks for: the governor moves the fuel rack until the two agree.', true);
    meter('Fuel rack', 'How much fuel each injection gets. The mark is as far as the fuel limiter lets the rack go at the present boost: no more fuel than there is air to burn it.', true);
    meter('Boost', 'Pressure of the charge air above ambient. It follows the turbocharger, which follows the exhaust, which follows the fuel: always a few seconds behind.', false);
    meter('Air excess', 'Air in the cylinders over the air the fuel needs (lambda). The mark is at 1.4: below that a diesel smokes.', true);

    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'gas-toggle';
    this.toggle.textContent = 'The last 40 seconds';
    this.toggle.title = 'Speed, fuel rack, boost and output over the last forty seconds. Move the throttle a few notches and watch the order in which they answer.';
    this.toggle.addEventListener('click', () => (this.chartVisible = !this.chartVisible));
    root.append(this.toggle);
    this.chartBox = div('gas-map', undefined, root);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'map-svg', tabindex: 0, role: 'img' });
    svg.setAttribute('aria-label', 'Engine speed, fuel rack, boost pressure and alternator output over the last forty seconds, each on its own scale, with the speed asked for and the rack limit as dashed lines');
    this.chartBox.append(svg);

    TRACES.forEach((t, k) => {
      const y0 = k * PANEL.pitch;
      const top = y0 + PANEL.top;
      const bottom = top + PANEL.height;
      this.labels.push(el('text', { x: PLOT.x0, y: y0 + PANEL.label, class: 'map-label' }, svg));
      el('line', { x1: PLOT.x0, x2: PLOT.x1, y1: top, y2: top, class: 'map-grid' }, svg);
      el('line', { x1: PLOT.x0, x2: PLOT.x1, y1: bottom, y2: bottom, class: 'map-axis' }, svg);
      this.topTicks.push(el('text', { x: PLOT.x0 - 5, y: top + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg));
      el('text', { x: PLOT.x0 - 5, y: bottom + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg).textContent = '0';
      this.refs.push(t.ref ? el('path', { class: 'loco-ref' }, svg) : null);
      this.lines.push(el('path', { class: 'loco-line' }, svg));
    });
    for (const ago of [40, 30, 20, 10, 0]) {
      el('line', { x1: sx(ago), x2: sx(ago), y1: AXIS_Y, y2: AXIS_Y + 3, class: 'map-axis' }, svg);
      el('text', { x: sx(ago), y: AXIS_Y + 14, class: 'map-tick', 'text-anchor': ago === 0 ? 'end' : ago === 40 ? 'start' : 'middle' }, svg).textContent = ago === 0 ? 'now' : `${ago} s ago`;
    }
    this.cross = el('line', { class: 'map-cross', y1: PANEL.top, y2: AXIS_Y, visibility: 'hidden' }, svg);
    const key = div('cycle-legend loco-key', undefined, this.chartBox);
    span('map-key steady', 'as measured', key);
    span('map-key limit', 'asked for, or allowed', key);

    // read-out under the pointer: all four at that moment
    this.tip = div('map-tip loco-tip', undefined, this.chartBox);
    this.tip.hidden = true;
    this.tipHead = div('map-tip-head', undefined, this.tip);
    for (let k = 0; k < TRACES.length; k++) {
      const row = div('map-tip-row', undefined, this.tip);
      const value = document.createElement('b');
      const label = document.createElement('span');
      row.append(value, label);
      this.tipValue.push(value);
      this.tipName.push(label);
    }

    const probeAt = (clientX: number) => {
      const box = svg.getBoundingClientRect();
      const x = ((clientX - box.left) / box.width) * W;
      this.setProbe(((PLOT.x1 - clamp(x, PLOT.x0, PLOT.x1)) / (PLOT.x1 - PLOT.x0)) * SPAN);
    };
    svg.addEventListener('pointermove', (e) => probeAt(e.clientX));
    svg.addEventListener('pointerleave', () => {
      if (document.activeElement !== svg) this.setProbe(-1);
    });
    svg.addEventListener('focus', () => {
      if (this.probe < 0) this.setProbe(0);
    });
    svg.addEventListener('blur', () => this.setProbe(-1));
    svg.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowRight' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      this.setProbe(clamp((this.probe < 0 ? 0 : this.probe) + step, 0, SPAN));
    });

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

  /** Index into the record of the sample taken `ago` seconds back, or -1 if the record does not reach that far. */
  private sampleAt(ago: number): number {
    const back = Math.round(ago / STEP);
    if (back >= this.filled) return -1;
    return (this.head - 1 - back + 2 * N) % N;
  }

  private setProbe(ago: number): void {
    this.probe = ago;
    this.drawProbe();
  }

  private drawProbe(): void {
    const ago = this.probe;
    const shown = ago >= 0;
    this.cross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.tip.hidden = !shown;
    if (!shown) return;
    const u = this.units ?? 'metric';
    const x = sx(ago);
    this.cross.setAttribute('x1', x.toFixed(1));
    this.cross.setAttribute('x2', x.toFixed(1));
    const at = this.sampleAt(ago);
    this.tipHead.textContent = ago < STEP / 2 ? 'Now' : `${ago.toFixed(0)} s ago`;
    TRACES.forEach((t, k) => {
      if (at < 0) {
        this.tipValue[k].textContent = '–';
        this.tipName[k].textContent = k === 0 ? 'no record yet' : '';
        return;
      }
      this.tipValue[k].textContent = t.format(this.values[k][at], u);
      const ref = this.refValues[k][at];
      const name = t.label(u).split(',')[0];
      this.tipName[k].textContent = t.ref && Number.isFinite(ref) ? `${name} (${t.refName} ${t.format(ref, u)})` : name;
    });
    // beside the crosshair, on whichever side has room
    const left = x > W * 0.5;
    this.tip.style.left = left ? '' : `${x + 10}px`;
    this.tip.style.right = left ? `${W - x + 10}px` : '';
  }

  private record(): void {
    const sim = this.sim;
    // a reset puts the clock back: start the record afresh
    if (sim.time < this.lastSample) {
      this.filled = 0;
      this.head = 0;
      this.lastSample = -1;
    }
    if (this.lastSample >= 0 && sim.time - this.lastSample < STEP) return;
    // after a long jump (fast forward) one sample stands for the gap
    this.lastSample = this.lastSample < 0 || sim.time - this.lastSample > 4 * STEP ? sim.time : this.lastSample + STEP;
    TRACES.forEach((t, k) => {
      this.values[k][this.head] = t.value(sim);
      this.refValues[k][this.head] = t.ref ? t.ref(sim) : NaN;
    });
    this.head = (this.head + 1) % N;
    if (this.filled < N) this.filled++;
  }

  /**
   * @param viewTheta the crank angle being shown, rad
   * @param bins the trace bin of each cylinder at that angle
   */
  update(units: UnitSystem, viewTheta: number, bins: number[]): void {
    const sim = this.sim;
    this.fit.update(this.chartVisible);
    for (const r of this.rows) {
      const ca = cycleAngleDeg(viewTheta, r.cyl);
      const stroke = strokeOf(ca);
      // the bar runs intake, compression, power, exhaust
      r.cursor.style.left = `${((((ca + 360) % 720) / 720) * 100).toFixed(1)}%`;
      if (r.row.dataset.stroke !== stroke) r.row.dataset.stroke = stroke;
      const c = sim.cyl[r.cyl];
      const p = c.trP[bins[r.cyl]] > 0 ? c.trP[bins[r.cyl]] : sim.amb.p;
      const text = formatValue(p, 'pressure', units, p < 20 * BAR ? 1 : 0);
      if (r.pressure.textContent !== text) r.pressure.textContent = text;
      const egt = formatValue(c.egt - K, 'temperature', units);
      if (r.egt.textContent !== egt) r.egt.textContent = egt;
      // a cylinder that should be firing and is not
      const dead = sim.running && c.fireRate < 0.3;
      if (r.row.classList.contains('dead') !== dead) r.row.classList.toggle('dead', dead);
    }

    const rpm = rpmOf(sim);
    const lambda = sim.outputs.lambda ?? 0;
    const set = (m: Meter, fill: number, tick: number, text: string) => {
      m.fill.style.width = `${(clamp01(fill) * 100).toFixed(1)}%`;
      if (m.tick) {
        m.tick.hidden = !(tick >= 0);
        if (tick >= 0) m.tick.style.left = `${(clamp01(tick) * 100).toFixed(1)}%`;
      }
      if (m.value.textContent !== text) m.value.textContent = text;
    };
    set(this.meters[0], rpm / 1200, sim.speedRef > 0 ? sim.speedRef / 1200 : -1, `${Math.round(rpm)} rpm`);
    set(this.meters[1], sim.rack, sim.rackLimit, `${(sim.rack * 100).toFixed(0)} %`);
    set(this.meters[2], boostOf(sim) / (3 * BAR), -1, formatValue(boostOf(sim), 'pressure', units, 2));
    // lambda from 1 to 5 across the bar; an idling diesel has far more air than that
    set(this.meters[3], lambda > 0 ? (lambda - 1) / 4 : 0, 0.1, lambda > 0 && rpm > IDLE_RPM * 0.5 ? (lambda >= 9.9 ? 'over 9' : lambda.toFixed(2)) : '–');

    this.record();
    if (this.chartBox.hidden) return;
    if (this.units !== units) {
      this.units = units;
      TRACES.forEach((t, k) => {
        this.labels[k].textContent = t.label(units);
        this.topTicks[k].textContent = t.topText(units);
      });
    }
    const dx = (PLOT.x1 - PLOT.x0) / (N - 1);
    TRACES.forEach((t, k) => {
      const y0 = k * PANEL.pitch + PANEL.top;
      const scale = PANEL.height / t.top(units);
      const path = (data: Float32Array): string => {
        let d = '';
        let pen = false;
        for (let j = 0; j < this.filled; j++) {
          const v = data[(this.head - this.filled + j + 2 * N) % N];
          if (!Number.isFinite(v)) {
            pen = false;
            continue;
          }
          const x = PLOT.x1 - (this.filled - 1 - j) * dx;
          const y = clamp(y0 + PANEL.height - v * scale, y0, y0 + PANEL.height);
          d += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
          pen = true;
        }
        return d;
      };
      this.lines[k].setAttribute('d', path(this.values[k]));
      this.refs[k]?.setAttribute('d', path(this.refValues[k]));
    });
    if (this.probe >= 0) this.drawProbe();
  }
}
