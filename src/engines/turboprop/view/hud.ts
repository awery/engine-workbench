import * as THREE from 'three';
import { DEG, clamp } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { cssColor, gasColor } from '../../shared/gasColor';
import { HudFit } from '../../shared/hudFit';
import { nearestLimit } from '../checklists';
import { PROPELLER, type TurbopropSim } from '../sim';
import { ITT_LIMIT, ITT_START_LIMIT, NG_LIMIT, NP_MAX, PITCH, TORQUE_LIMIT } from '../spec';

/**
 * The turboprop's overlay.
 *
 * At the top, the three limits the pilot flies the engine against: torque,
 * because the gearbox and propeller are only built for so much; interturbine
 * temperature, because the turbine blades are only good for so much heat; and
 * gas generator speed. Which of them is reached first depends on the day: on a
 * cold day at sea level torque comes first and there is temperature in hand,
 * on a hot day or high up it is the other way round. The one nearest its limit
 * is marked. Below, the gas at each station.
 *
 * The panel that folds away shows the propeller: the blade angle on a scale
 * from reverse through beta and the flight range to feather, a section of the
 * blade at three quarters of its length with the air meeting it, and the
 * propeller speed against the governor's setting.
 */

const SVG = 'http://www.w3.org/2000/svg';
const K = 273.15;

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

interface Meter {
  row: HTMLElement;
  fill: HTMLElement;
  tick: HTMLElement;
  value: HTMLElement;
}

interface StationRow {
  swatch: HTMLElement;
  a: HTMLElement;
  b: HTMLElement;
}

// the blade angle scale, in px
const SW = 278;
const SH = 50;
const A_MIN = -20;
const A_MAX = 92;
const ax = (deg: number) => 8 + ((clamp(deg, A_MIN, A_MAX) - A_MIN) / (A_MAX - A_MIN)) * (SW - 16);
const BANDS = [
  { cls: 'reverse', from: PITCH.reverse, to: PITCH.groundFine, label: 'Reverse' },
  { cls: 'beta', from: PITCH.groundFine, to: PITCH.flightIdle, label: 'Beta' },
  { cls: 'flight', from: PITCH.flightIdle, to: 58, label: 'Flight range' },
  { cls: 'feather', from: 80, to: PITCH.feather, label: 'Feather' },
];

// the blade section, in px
const BW = 120;
const BH = 92;
const CX = 64;
const CY = 52;

const tmp = new THREE.Color();
const MODE_TEXT: Record<string, string> = {
  feather: 'Feathering: oil let out of the hub',
  beta: 'Beta: blade angle set by the power lever',
  overspeed: 'Overspeed governor dumping oil from the hub',
  spring: 'No oil pressure: the spring drives the blades toward feather',
  stop: 'On the flight idle stop: too little power to govern',
};

export class TurbopropHud {
  readonly element: HTMLElement;
  private meters: Record<'torque' | 'itt' | 'ng', Meter>;
  private binding: HTMLElement;
  private rows: StationRow[] = [];
  private toggle: HTMLButtonElement;
  private panel: HTMLElement;
  private pointer: SVGGElement;
  private chord: SVGGElement;
  private wind: SVGLineElement;
  private windHead: SVGPathElement;
  private alphaText: HTMLElement;
  private betaText: HTMLElement;
  private np: Meter;
  private mode: HTMLElement;
  private fit: HudFit;
  private ittTick = -1;

  constructor(private sim: TurbopropSim) {
    const root = (this.element = div('cycle-hud gas-hud tp-hud'));
    this.fit = new HudFit(root);
    div('cycle-title', 'Limits', root);
    const meters = div('loco-meters tp-limits', undefined, root);
    const meter = (label: string, parent: HTMLElement): Meter => {
      const row = div('loco-meter-row', undefined, parent);
      span('loco-meter-name', label, row);
      const track = span('loco-meter', undefined, row);
      const fill = span('loco-meter-fill', undefined, track);
      const tick = span('loco-meter-tick', undefined, track);
      const value = span('loco-meter-value', undefined, row);
      return { row, fill, tick, value };
    };
    this.meters = { torque: meter('Torque', meters), itt: meter('ITT', meters), ng: meter('Ng', meters) };
    this.binding = div('tp-binding', undefined, meters);

    const table = div('gas-table', undefined, root);
    for (const name of ['Intake', 'Compressor delivery', 'Turbine entry', 'Between turbines', 'Exhaust stacks']) {
      const row = div('gas-row', undefined, table);
      const swatch = div('gas-swatch', undefined, row);
      div('gas-name', name, row);
      const a = div('gas-num', undefined, row);
      const b = div('gas-num', undefined, row);
      this.rows.push({ swatch, a, b });
    }

    // the propeller panel folds away
    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'gas-toggle';
    this.toggle.textContent = 'Propeller';
    this.toggle.title = 'Blade angle, the air meeting the blade, and propeller speed against the governor';
    this.toggle.addEventListener('click', () => (this.panelVisible = !this.panelVisible));
    root.append(this.toggle);
    this.panel = div('gas-map tp-prop', undefined, root);

    // ── blade angle scale ──
    const scale = el('svg', { viewBox: `0 0 ${SW} ${SH}`, width: SW, height: SH, class: 'tp-scale', role: 'img' });
    scale.setAttribute('aria-label', 'Blade angle on a scale from reverse through beta and the flight range to feather');
    this.panel.append(scale);
    // band names above the bands; the reverse band is too narrow for its name, which starts at the left edge instead
    for (const b of BANDS) {
      el('rect', { x: ax(b.from), y: 14, width: Math.max(1, ax(b.to) - ax(b.from)), height: 8, rx: 2, class: `tp-band ${b.cls}` }, scale);
      const first = b.cls === 'reverse';
      el('text', { x: first ? 2 : (ax(b.from) + ax(b.to)) / 2, y: 10, class: 'map-tick', 'text-anchor': first ? 'start' : 'middle' }, scale).textContent = b.label;
    }
    for (const deg of [-10, 0, 20, 40, 60, 80]) {
      el('line', { x1: ax(deg), x2: ax(deg), y1: 32, y2: 35, class: 'map-axis' }, scale);
      el('text', { x: ax(deg), y: 46, class: 'map-tick', 'text-anchor': 'middle' }, scale).textContent = `${deg}°`;
    }
    // the pointer crosses the band and points up at it from below, clear of the names
    this.pointer = el('g', { class: 'tp-pointer' }, scale);
    el('line', { x1: 0, x2: 0, y1: 12, y2: 24 }, this.pointer);
    el('path', { d: 'M0 23 L-4.5 31 L4.5 31 Z' }, this.pointer);

    // ── the blade at 75 % radius, with the air meeting it ──
    const row = div('tp-blade-row', undefined, this.panel);
    const blade = el('svg', { viewBox: `0 0 ${BW} ${BH}`, width: BW, height: BH, class: 'tp-blade', role: 'img' });
    blade.setAttribute('aria-label', 'Section of a blade at three quarters of its length: its angle to the plane of rotation, and the direction the air meets it from');
    row.append(blade);
    el('line', { x1: 6, x2: BW - 6, y1: CY, y2: CY, class: 'map-grid tp-plane' }, blade);
    // the caption sits below the blade's reach, which is a little over a half chord either side of the middle at any angle
    el('text', { x: 4, y: BH - 3, class: 'map-tick' }, blade).textContent = 'plane of rotation';
    el('line', { x1: 12, x2: 12, y1: 26, y2: 10, class: 'map-axis' }, blade);
    el('path', { d: 'M12 6 L9 12 L15 12 Z', class: 'tp-axis-head' }, blade);
    el('text', { x: 17, y: 13, class: 'map-tick' }, blade).textContent = 'forward';
    this.chord = el('g', { class: 'tp-chord' }, blade);
    // an aerofoil, leading edge to the right: the way the blade moves
    el('path', { d: 'M26 0 C22 -4.5 6 -5.5 -14 -3.5 C-22 -2.6 -27 -1.2 -28 0 C-27 1 -22 1.6 -14 1.8 C6 2.2 22 3 26 0 Z' }, this.chord);
    this.wind = el('line', { class: 'tp-wind' }, blade);
    this.windHead = el('path', { class: 'tp-wind-head' }, blade);
    const legend = div('tp-blade-text', undefined, row);
    const line = (cls: string, label: string) => {
      const d = div(`tp-blade-line ${cls}`, undefined, legend);
      span('tp-blade-key', label, d);
      return span('tp-blade-value', '', d);
    };
    this.betaText = line('beta', 'Blade angle');
    this.alphaText = line('alpha', 'Angle of attack');

    // ── propeller speed against the governor's setting ──
    const npBox = div('loco-meters tp-np', undefined, this.panel);
    this.np = meter('Np', npBox);
    this.mode = div('tp-mode', undefined, this.panel);

    this.panelVisible = false;
    this.update('metric');
  }

  set panelVisible(on: boolean) {
    this.panel.hidden = !on;
    this.toggle.setAttribute('aria-expanded', String(on));
  }
  get panelVisible(): boolean {
    return !this.panel.hidden;
  }

  update(units: UnitSystem): void {
    const s = this.sim;
    const o = s.outputs;
    const c = s.cycle;
    const set = (e: Element, text: string) => {
      if (e.textContent !== text) e.textContent = text;
    };
    const pc = (x: number) => `${(clamp(x, 0, 1) * 100).toFixed(1)}%`;

    // ── limits ──
    const starting = s.starterOn || (!s.running && s.lit);
    const ittLimit = starting ? ITT_START_LIMIT : ITT_LIMIT;
    const showMeter = (m: Meter, value: number, limit: number, top: number, text: string) => {
      m.fill.style.width = pc(value / top);
      m.tick.style.left = pc(limit / top);
      m.row.classList.toggle('over', value > limit * 1.001);
      set(m.value, text);
    };
    showMeter(this.meters.torque, Math.max(0, o.torque), TORQUE_LIMIT, TORQUE_LIMIT * 1.25, formatValue(o.torque, 'torque', units));
    showMeter(this.meters.itt, Math.max(0, o.itt), ittLimit, 1100, formatValue(o.itt, 'temperature', units));
    showMeter(this.meters.ng, o.n * 100, NG_LIMIT * 100, 112, `${(o.n * 100).toFixed(1)} %`);
    if (this.ittTick !== ittLimit) {
      this.ittTick = ittLimit;
      this.meters.itt.tick.title = starting ? 'Starting limit' : 'Limit in running';
    }
    const near = nearestLimit(s);
    for (const k of ['torque', 'itt', 'ng'] as const) this.meters[k].row.classList.toggle('binding', s.running && k === near.which);
    const NAME = { torque: 'torque', itt: 'temperature (ITT)', ng: 'gas generator speed' } as const;
    let text: string;
    if (s.seized) text = 'The gas generator has seized';
    else if (starting) text = `Starting: watch the ITT, ${formatValue(ITT_START_LIMIT, 'temperature', units)} at most`;
    else if (!s.running) text = s.n > 0.05 ? 'Gas generator running down' : 'Engine stopped';
    else if (near.fraction >= 0.985) text = `At the ${NAME[near.which]} limit: the others have something in hand`;
    else text = `Nearest limit: ${NAME[near.which]}, ${Math.round(near.fraction * 100)} % of the way there`;
    set(this.binding, text);

    // ── gas ──
    const station = (i: number, T: number, P: number) => {
      const r = this.rows[i];
      set(r.a, formatValue(P, 'pressure', units));
      set(r.b, formatValue(T - K, 'temperature', units));
      r.swatch.style.background = cssColor(gasColor(T, tmp));
    };
    station(0, s.T2, s.P2);
    station(1, c.T3, c.P3);
    station(2, c.T4, c.P4);
    station(3, c.T45, c.P45);
    station(4, c.T8, c.P5);

    this.fit.update(this.panelVisible);
    if (this.panel.hidden) return;

    // ── propeller ──
    const pitch = s.pitch;
    this.pointer.setAttribute('transform', `translate(${ax(pitch).toFixed(1)} 0)`);
    this.chord.setAttribute('transform', `translate(${CX} ${CY}) rotate(${(-pitch).toFixed(1)})`);
    // the air meets the blade from ahead and from the side it moves toward
    const R75 = 0.75 * PROPELLER.radius;
    const u = s.omegaP * R75;
    const v = s.inputs.airspeed + s.prop.induced;
    const speed = Math.hypot(u, v);
    const moving = speed > 2;
    const phi = Math.atan2(v, Math.max(1e-6, u));
    const alpha = pitch - phi / DEG;
    const len = 18 + 26 * clamp(speed / 160, 0, 1);
    const x0 = CX + (len + 10) * Math.cos(phi);
    const y0 = CY - (len + 10) * Math.sin(phi);
    const x1 = CX + 30 * Math.cos(phi);
    const y1 = CY - 30 * Math.sin(phi);
    this.wind.setAttribute('visibility', moving ? 'visible' : 'hidden');
    this.windHead.setAttribute('visibility', moving ? 'visible' : 'hidden');
    if (moving) {
      this.wind.setAttribute('x1', x0.toFixed(1));
      this.wind.setAttribute('y1', y0.toFixed(1));
      this.wind.setAttribute('x2', x1.toFixed(1));
      this.wind.setAttribute('y2', y1.toFixed(1));
      const ux = -Math.cos(phi);
      const uy = Math.sin(phi);
      const hx = x1 + 1 * ux;
      const hy = y1 + 1 * uy;
      this.windHead.setAttribute('d', `M${hx.toFixed(1)} ${hy.toFixed(1)} L${(hx - 7 * ux - 3.5 * uy).toFixed(1)} ${(hy - 7 * uy + 3.5 * ux).toFixed(1)} L${(hx - 7 * ux + 3.5 * uy).toFixed(1)} ${(hy - 7 * uy - 3.5 * ux).toFixed(1)} Z`);
    }
    set(this.betaText, formatValue(pitch, 'angle', units, 1));
    set(this.alphaText, moving ? formatValue(alpha, 'angle', units, 1) : '–');

    const npRef = o.npRef;
    const top = NP_MAX * 1.15;
    this.np.fill.style.width = pc(s.np / top);
    this.np.tick.style.left = pc((npRef > 0 ? npRef : 0) / top);
    this.np.tick.style.visibility = npRef > 0 ? 'visible' : 'hidden';
    this.np.row.classList.toggle('over', s.np > NP_MAX * 1.02);
    set(this.np.value, formatValue(s.np, 'rpm', units));
    let mode = MODE_TEXT[s.pitchMode];
    if (!mode) mode = npRef > 0 ? `Governing at ${formatValue(npRef, 'rpm', units)}` : 'Governor';
    if (s.pitchMode === 'governor' && s.np < 100) mode = 'Propeller at rest';
    set(this.mode, mode);
  }
}
