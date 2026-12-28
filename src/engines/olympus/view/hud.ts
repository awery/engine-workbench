import * as THREE from 'three';
import { clamp } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { cssColor, gasColor } from '../../shared/gasColor';
import { HeatPanel, type HeatRow } from '../../shared/heatPanel';
import { HudFit, STROBE_LABEL } from '../../shared/hudFit';
import { div, el } from '../../shared/hudDom';
import { rampSchedule, shockRecovery, shocks } from '../intake';
import type { OlympusSim } from '../sim';

/**
 * The Olympus's overlay: what the gas is doing at each station from the air
 * outside to the jet, on which part of the machine the thrust acts, and what
 * the movable ramps are for.
 *
 * The bars are forces: what the gas pushes on the walls of the intake, on the
 * engine with its jet pipe, and on the secondary nozzle. Standing still the
 * engine does all of it. At Mach 2 it does little more than a third.
 *
 * Below them, where the heat of the kerosene goes. Work is force times
 * distance: with the aircraft standing, all that thrust does none.
 *
 * The chart below shows how much of the pressure of the oncoming air the
 * intake brings to the engine. The grey line is what a plain hole would do,
 * with one square shock in front of it.
 */

const K = 273.15;

// plot area of the chart, in px
const W = 278;
const H = 168;
const PLOT = { x0: 32, x1: W - 8, y0: 8, y1: H - 30 };
const M_MIN = 0.8;
const M_MAX = 2.2;
const R_MIN = 0.6;
const sx = (mach: number) => PLOT.x0 + ((clamp(mach, M_MIN, M_MAX) - M_MIN) / (M_MAX - M_MIN)) * (PLOT.x1 - PLOT.x0);
const sy = (r: number) => PLOT.y1 - ((clamp(r, R_MIN, 1) - R_MIN) / (1 - R_MIN)) * (PLOT.y1 - PLOT.y0);
const TRAIL = 60;
/** what the walls of the duct cost on top of the shocks, as the simulation has it at cruise */
const DUCT = 0.984;
const withRamps = (M: number): number => DUCT * shocks(M, rampSchedule(M)).recovery;
const plainShock = (M: number): number => DUCT * shockRecovery(M);

const line = (fn: (M: number) => number): string => {
  let d = '';
  for (let i = 0; i <= 70; i++) {
    const M = M_MIN + ((M_MAX - M_MIN) * i) / 70;
    d += `${i ? 'L' : 'M'}${sx(M).toFixed(1)} ${sy(fn(M)).toFixed(1)}`;
  }
  return d;
};

const STATIONS = ['Outside air', 'Engine face', 'Between compressors', 'Compressor delivery', 'Turbine entry', 'Behind turbines', 'End of jet pipe', 'Jet'];
const PARTS = [
  { key: 'intake', label: 'Intake', hint: 'push of the air on the walls of the intake, less the drag of taking it aboard' },
  { key: 'engine', label: 'Engine', hint: 'push on the engine, its jet pipe and the primary nozzle' },
  { key: 'nozzle', label: 'Nozzle', hint: 'push of the widening jet on the walls of the secondary nozzle' },
] as const;

const HEAT: HeatRow[] = [
  { kind: 'useful', label: 'Thrust', hint: 'Work done on the aircraft: thrust times speed. Standing still there is none, however hard the engine pushes. At Mach 2 it is more than a third of the heat, which few engines of its time could match.' },
  { kind: 'lost', label: 'Wake', hint: 'Air left in motion behind the aircraft. The less the speed of the jet differs from that of the aircraft, the less stays behind.' },
  { kind: 'exhaust', label: 'Hot exhaust', hint: 'Heat still in the jet as it leaves, and in the hot air bled off for the aircraft.' },
  { kind: 'unburned', label: 'Not burned', hint: 'Fuel that leaves without giving its heat. The reheat flame burns less completely than the one in the engine.' },
];

const tmp = new THREE.Color();

export class OlympusHud {
  readonly element: HTMLElement;
  private rows: { swatch: HTMLElement; a: HTMLElement; b: HTMLElement }[] = [];
  private bars: { bar: HTMLElement; value: HTMLElement }[] = [];
  private heat: HeatPanel;
  private mapBox: HTMLElement;
  private toggle: HTMLButtonElement;
  private trail: SVGPolylineElement;
  private point: SVGCircleElement;
  private cross: SVGLineElement;
  private tip: HTMLElement;
  private tipHead: HTMLElement;
  private tipRamps: HTMLElement;
  private tipPlain: HTMLElement;
  private history: number[] = [];
  private fit: HudFit;
  /** Mach number the crosshair stands at, or -1 when it is not shown */
  private probe = -1;

  constructor(private sim: OlympusSim) {
    const root = (this.element = div('cycle-hud gas-hud fan-hud oly-hud'));
    div('cycle-title', 'Gas path', root);
    const table = div('gas-table', undefined, root);
    for (const name of STATIONS) {
      const row = div('gas-row', undefined, table);
      const swatch = div('gas-swatch', undefined, row);
      div('gas-name', name, row);
      const a = div('gas-num', undefined, row);
      const b = div('gas-num', undefined, row);
      this.rows.push({ swatch, a, b });
    }

    // what the thrust pushes on: bars to the right push forward, to the left hold back
    const box = div('oly-thrust', undefined, root);
    div('oly-thrust-title', 'Where the thrust acts', box);
    for (const p of PARTS) {
      const row = div('oly-row', undefined, box);
      row.title = p.hint;
      div('oly-name', p.label, row);
      const track = div('oly-track', undefined, row);
      track.setAttribute('aria-hidden', 'true');
      const bar = div('oly-bar', undefined, track);
      const value = div('gas-num', undefined, row);
      this.bars.push({ bar, value });
    }

    this.heat = new HeatPanel(root, 'kerosene', HEAT, 2e6);
    this.fit = new HudFit(root, ['hud-tight', 'hud-tighter'], STROBE_LABEL, this.heat);

    // the chart folds away: it is the larger half of the display, and not always wanted
    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'gas-toggle';
    this.toggle.textContent = 'What the ramps gain';
    this.toggle.title = 'How much of the pressure of the oncoming air the intake keeps, at every Mach number';
    this.toggle.addEventListener('click', () => (this.mapVisible = !this.mapVisible));
    root.append(this.toggle);
    this.mapBox = div('gas-map', undefined, root);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'map-svg', tabindex: 0, role: 'img' });
    svg.setAttribute('aria-label', 'Share of the pressure of the oncoming air that reaches the engine, against the Mach number: with the ramps, with one plain shock, and now');
    this.mapBox.append(svg);
    for (const r of [0.6, 0.7, 0.8, 0.9, 1]) {
      el('line', { x1: PLOT.x0, x2: PLOT.x1, y1: sy(r), y2: sy(r), class: r === 0.6 ? 'map-axis' : 'map-grid' }, svg);
      el('text', { x: PLOT.x0 - 5, y: sy(r) + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg).textContent = `${Math.round(r * 100)}`;
    }
    for (const M of [0.8, 1, 1.2, 1.4, 1.6, 1.8, 2, 2.2]) {
      el('line', { x1: sx(M), x2: sx(M), y1: PLOT.y1, y2: PLOT.y1 + 3, class: 'map-axis' }, svg);
      el('text', { x: sx(M), y: PLOT.y1 + 14, class: 'map-tick', 'text-anchor': 'middle' }, svg).textContent = M.toFixed(1);
    }
    el('text', { x: (PLOT.x0 + PLOT.x1) / 2, y: H - 3, class: 'map-title', 'text-anchor': 'middle' }, svg).textContent = 'Mach number';
    el('text', { x: 9, y: (PLOT.y0 + PLOT.y1) / 2, class: 'map-title', 'text-anchor': 'middle', transform: `rotate(-90 9 ${(PLOT.y0 + PLOT.y1) / 2})` }, svg).textContent = 'Pressure recovered, %';
    el('path', { class: 'map-surge', d: line(plainShock) }, svg);
    el('path', { class: 'map-steady', d: line(withRamps) }, svg);
    this.cross = el('line', { class: 'map-cross', y1: PLOT.y0, y2: PLOT.y1, visibility: 'hidden' }, svg);
    this.trail = el('polyline', { class: 'map-trail' }, svg);
    this.point = el('circle', { class: 'map-point', r: 4.5 }, svg);

    const keys = div('cycle-legend', undefined, this.mapBox);
    for (const [cls, text] of [
      ['steady', 'This intake'],
      ['asked', 'One plain shock'],
      ['now', 'Now'],
    ]) {
      const item = document.createElement('span');
      item.className = `map-key ${cls}`;
      item.textContent = text;
      keys.append(item);
    }

    // read-out under the pointer: both lines at that Mach number
    this.tip = div('map-tip oly-tip', undefined, this.mapBox);
    this.tip.hidden = true;
    this.tipHead = div('map-tip-head', undefined, this.tip);
    const tipRow = (cls: string, text: string): HTMLElement => {
      const row = div('map-tip-row', undefined, this.tip);
      const stroke = document.createElement('i');
      if (cls) stroke.className = cls;
      const b = document.createElement('b');
      const label = document.createElement('span');
      label.textContent = text;
      row.append(stroke, b, label);
      return b;
    };
    this.tipRamps = tipRow('', 'this intake');
    this.tipPlain = tipRow('surge', 'one plain shock');

    const probeAt = (clientX: number) => {
      const b = svg.getBoundingClientRect();
      const x = ((clientX - b.left) / b.width) * W;
      this.setProbe(M_MIN + ((clamp(x, PLOT.x0, PLOT.x1) - PLOT.x0) / (PLOT.x1 - PLOT.x0)) * (M_MAX - M_MIN));
    };
    svg.addEventListener('pointermove', (e) => probeAt(e.clientX));
    svg.addEventListener('pointerleave', () => {
      if (document.activeElement !== svg) this.setProbe(-1);
    });
    svg.addEventListener('focus', () => {
      if (this.probe < 0) this.setProbe(clamp(this.sim.mach, M_MIN, M_MAX));
    });
    svg.addEventListener('blur', () => this.setProbe(-1));
    svg.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? -0.05 : e.key === 'ArrowRight' ? 0.05 : 0;
      if (!step) return;
      e.preventDefault();
      this.setProbe(clamp((this.probe < 0 ? this.sim.mach : this.probe) + step, M_MIN, M_MAX));
    });

    this.mapVisible = false;
    this.update('metric');
  }

  set mapVisible(on: boolean) {
    this.mapBox.hidden = !on;
    this.toggle.setAttribute('aria-expanded', String(on));
    if (on) this.heat.yield();
    if (on) this.clearTrail();
  }
  get mapVisible(): boolean {
    return !this.mapBox.hidden;
  }

  private setProbe(M: number): void {
    this.probe = M;
    const shown = M >= 0;
    this.cross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.tip.hidden = !shown;
    if (!shown) return;
    const x = sx(M);
    this.cross.setAttribute('x1', x.toFixed(1));
    this.cross.setAttribute('x2', x.toFixed(1));
    this.tipHead.textContent = `Mach ${M.toFixed(2)}`;
    this.tipRamps.textContent = `${(withRamps(M) * 100).toFixed(0)} %`;
    this.tipPlain.textContent = `${(plainShock(M) * 100).toFixed(0)} %`;
    // beside the crosshair, on whichever side has room
    const left = x > W * 0.5;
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
    station(0, s.amb.T, p(s.amb.p));
    station(1, s.T2, p(s.P2));
    station(2, c.T25, p(c.P25));
    station(3, c.T3, p(c.P3));
    station(4, c.T4, p(c.P4));
    station(5, c.T5, p(c.P5));
    station(6, c.T7, p(c.P7));
    station(7, c.T9, formatValue(Math.max(0, c.V9), 'velocity', units));

    const parts = s.thrustParts();
    const values = PARTS.map((q) => parts[q.key]);
    // the longest bar fills its side; the zero line moves over when something holds back
    const ahead = Math.max(2000, ...values);
    const back = Math.max(0, ...values.map((v) => -v));
    const span = ahead + back;
    for (let i = 0; i < PARTS.length; i++) {
      const v = values[i];
      const { bar, value } = this.bars[i];
      bar.style.left = `${((back + Math.min(0, v)) / span) * 100}%`;
      bar.style.width = `${(Math.abs(v) / span) * 100}%`;
      bar.classList.toggle('back', v < 0);
      set(value, Math.abs(v) < 50 ? '–' : `${v < 0 ? '−' : ''}${formatValue(Math.abs(v), 'force', units)}`);
    }

    const heat = s.heatFlows();
    this.heat.update(s.time, [heat.thrust, heat.wake, heat.exhaust, heat.unburned], heat.fuel);

    // no room for both, and the shares of the heat were asked for last: the chart folds
    if (!this.fit.update(this.mapVisible) && this.heat.chosen && this.heat.open) this.mapVisible = false;
    if (this.mapBox.hidden) return;
    const inRange = s.mach >= M_MIN;
    this.point.setAttribute('visibility', inRange ? 'visible' : 'hidden');
    const x = sx(s.mach);
    const y = sy(s.outputs.recovery ?? 1);
    this.point.setAttribute('cx', x.toFixed(1));
    this.point.setAttribute('cy', y.toFixed(1));
    const h = this.history;
    if (inRange) h.push(x, y);
    else h.length = 0;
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
