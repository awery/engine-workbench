import { R_AIR } from '../../../core/atmosphere';
import { clamp } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { HudFit } from '../../shared/hudFit';
import { LOAD_MAX, MAP_RPM_MAX, PR_LIMIT, boostMap, camMap, sparkMap } from '../ecu';
import { EXHAUST, FIRE_ANGLE, FIRING_ORDER, N_CYL, cycleAngleDeg, strokeOf } from '../params';
import { BINS, type InlineFourSim } from '../sim';

/**
 * The inline four's overlay.
 *
 * At the top, the four cylinders in the order they fire, 1-3-4-2, one every
 * half turn, with the stroke each is on and its pressure. Below, three charts
 * that fold away, one open at a time:
 *
 * - the compressor map: the pressure ratio the compressor can make against the
 *   air it passes, one grey curve for each shaft speed, the surge line where
 *   those curves turn over, and where the compressor is working now. Turbo lag
 *   is the point climbing the map after the pedal goes down; a surge is the
 *   point thrown back across the dashed line when the throttle shuts on a full
 *   charge and the diverter valve does not open.
 * - the control unit's maps: the spark advance and the intake camshaft advance
 *   it looks up from speed and manifold pressure, and the boost it asks for at
 *   full pedal, each with the engine's present working point.
 * - the exhaust pulses: the pressure in the manifold in front of the turbine
 *   through one cycle, with the intake manifold's pressure beside it. Where the
 *   intake stands above the exhaust while both valves are open, the fresh
 *   charge blows the last of the exhaust out.
 */

const SVG = 'http://www.w3.org/2000/svg';
const STROKE_LABEL = { intake: 'Intake', compression: 'Compression', power: 'Power', exhaust: 'Exhaust' } as const;
const PSI = 6894.76;
const ATM = 101325;
const KG_S_TO_LB_MIN = 60 / 0.453592;

/** Width of every chart, px. */
const W = 298;

// ── compressor map ──
const CM = { x0: 34, x1: W - 8, y0: 8, y1: 146 };
const CM_H = CM.y1 + 30;
/** right end of the flow axis, kg/s of sea-level air */
const FLOW_MAX = 0.22;
const PR_MIN = 1;
const PR_MAX = 3.2;
/** shaft speeds drawn as lines, rpm */
const SPEED_LINES = [80e3, 120e3, 160e3, 200e3];
const TRAIL = 40;
const cmx = (flow: number) => CM.x0 + (clamp(flow, 0, FLOW_MAX) / FLOW_MAX) * (CM.x1 - CM.x0);
const cmy = (pr: number) => CM.y1 - ((clamp(pr, PR_MIN, PR_MAX) - PR_MIN) / (PR_MAX - PR_MIN)) * (CM.y1 - CM.y0);

// ── control unit maps: three panels on one scale of engine speed ──
const EM = { x0: 34, x1: W - 30 };
const EM_PANEL = { title: 10, top: 16, height: 34, pitch: 62 };
const EM_AXIS = EM_PANEL.pitch * 2 + EM_PANEL.top + EM_PANEL.height;
const EM_H = EM_AXIS + 18;
const emx = (rpm: number) => EM.x0 + (clamp(rpm, 0, MAP_RPM_MAX) / MAP_RPM_MAX) * (EM.x1 - EM.x0);
/** manifold pressures drawn for reference in the spark and cam panels, kPa, and as load (over standard sea-level pressure) */
const REF_KPA = [30, 100, 220];
const LOADS = REF_KPA.map((kpa) => (kpa * 1000) / 101325);
const EM_POINTS = 66;

interface EcuPanel {
  title: string;
  lo: number;
  hi: number;
  ticks: number[];
}
const SPARK: EcuPanel = { title: 'Spark advance, ° before top centre', lo: -5, hi: 45, ticks: [0, 20, 40] };
const CAM: EcuPanel = { title: 'Intake camshaft advance, °', lo: 0, hi: 50, ticks: [0, 25, 50] };
const BOOST_LO = 80e3;
const BOOST_HI = 320e3;

// ── exhaust pulses ──
const EP = { x0: 34, x1: W - 8, title: 10, labels: 23, top: 27, height: 58 };
const EP_AXIS = EP.top + EP.height;
const EP_H = EP_AXIS + 18;
const POINTS = BINS / 2;
const epx = (deg: number) => EP.x0 + (clamp(deg, 0, 720) / 720) * (EP.x1 - EP.x0);
const SCALE_METRIC = [150e3, 200e3, 300e3, 400e3, 500e3, 700e3];
const SCALE_IMPERIAL = [20, 30, 40, 60, 80, 100].map((v) => v * PSI);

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

function setText(e: Element, text: string): void {
  if (e.textContent !== text) e.textContent = text;
}

/** An SVG path through points, breaking wherever a point is missing. */
function pathOf(pts: ([number, number] | null)[]): string {
  let d = '';
  let pen = false;
  for (const p of pts) {
    if (!p) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
    pen = true;
  }
  return d;
}

/** A legend entry: a key mark drawn by its class, and a name. */
function key(parent: Element, cls: string, text: string): HTMLSpanElement {
  return span(`map-key ${cls}`, text, parent);
}

/** A read-out under the pointer: a heading, then a row for each line at that place. */
class Tip {
  readonly element: HTMLElement;
  readonly head: HTMLElement;
  private values: HTMLElement[] = [];

  constructor(parent: Element, cls: string, rows: { key?: string; name: string }[]) {
    this.element = div(`map-tip ${cls}`, undefined, parent);
    this.element.hidden = true;
    this.head = div('map-tip-head', undefined, this.element);
    for (const r of rows) {
      const row = div('map-tip-row', undefined, this.element);
      if (r.key !== undefined) {
        const stroke = document.createElement('i');
        stroke.className = r.key;
        row.append(stroke);
      }
      const value = document.createElement('b');
      const label = document.createElement('span');
      label.textContent = r.name;
      row.append(value, label);
      this.values.push(value);
    }
  }

  set(i: number, text: string): void {
    setText(this.values[i], text);
  }

  /** Beside the crosshair at x, on whichever side has room. */
  place(x: number): void {
    const left = x > W * 0.56;
    this.element.style.left = left ? '' : `${x + 10}px`;
    this.element.style.right = left ? `${W - x + 10}px` : '';
  }
}

/**
 * Pointer and keyboard handling shared by the charts: reports where along the
 * horizontal axis the crosshair should stand, as a fraction of the plot, or -1.
 */
function probeOn(svg: SVGSVGElement, x0: number, x1: number, current: () => number, step: number, set: (f: number) => void): void {
  let shown = -1;
  const to = (f: number) => {
    shown = f;
    set(f);
  };
  svg.addEventListener('pointermove', (e) => {
    const box = svg.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * W;
    to((clamp(x, x0, x1) - x0) / (x1 - x0));
  });
  svg.addEventListener('pointerleave', () => {
    if (document.activeElement !== svg) to(-1);
  });
  svg.addEventListener('focus', () => {
    if (shown < 0) to(clamp(current(), 0, 1));
  });
  svg.addEventListener('blur', () => to(-1));
  svg.addEventListener('keydown', (e) => {
    const s = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    if (!s) return;
    e.preventDefault();
    to(clamp((shown < 0 ? current() : shown) + s, 0, 1));
  });
}

interface CycleRow {
  cyl: number;
  row: HTMLElement;
  cursor: HTMLElement;
  name: HTMLElement;
  pressure: HTMLElement;
}

interface Section {
  toggle: HTMLButtonElement;
  box: HTMLElement;
}

export class InlineFourHud {
  readonly element: HTMLElement;
  private rows: CycleRow[] = [];
  private sections: Section[] = [];
  private fit: HudFit;
  private units: UnitSystem | null = null;
  private lastTime = -1;

  // compressor map
  private cmFlowTicks: SVGTextElement[] = [];
  private cmFlowTickMarks: SVGLineElement[] = [];
  private cmFlowTitle: SVGTextElement;
  private cmTrail: SVGPolylineElement;
  private cmPoint: SVGCircleElement;
  private cmCross: SVGLineElement;
  private cmTip: Tip;
  private cmReadout: HTMLElement;
  private cmProbe = -1;
  private cmAxisUnits: UnitSystem | null = null;
  private cmFlow = 0;
  private cmPr = 1;
  private cmHistory: number[] = [];

  // control unit maps
  private emNow: SVGPathElement[] = [];
  private emRef: SVGTextElement[][] = [];
  private emPoint: SVGCircleElement[] = [];
  private emAsked: SVGCircleElement;
  private emBoostLine: SVGPathElement;
  private emBoostTicks: SVGTextElement[] = [];
  private emBoostGrid: SVGLineElement[] = [];
  private emBoostTitle: SVGTextElement;
  private emCross: SVGLineElement;
  private emTip: Tip;
  private emRefKey: HTMLElement;
  private emProbe = -1;

  // exhaust pulses
  private epLine: SVGPathElement;
  private epIntake: SVGPathElement;
  private epTop: SVGTextElement;
  private epTitle: SVGTextElement;
  private epCursor: SVGLineElement;
  private epCross: SVGLineElement;
  private epTip: Tip;
  private epProbe = -1;
  private epScale = SCALE_METRIC[0];
  private epScaleUnits: UnitSystem | null = null;
  private shownAngle = 0;

  constructor(private sim: InlineFourSim) {
    const root = (this.element = div('cycle-hud i4-hud'));
    this.fit = new HudFit(root);
    div('cycle-title', `Firing order ${FIRING_ORDER.join('-')}`, root);

    // one row per cylinder, in the order they fire: the cursors step down the rows half a stroke apart
    for (const n of FIRING_ORDER) {
      const cyl = n - 1;
      const row = div('cycle-row', undefined, root);
      const num = span('cycle-num', String(n), row);
      num.title = `Cylinder ${n}, counted from the front of the engine`;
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
      pressure.title = 'Pressure in the cylinder';
      this.rows.push({ cyl, row, cursor, name, pressure });
    }
    const legend = div('cycle-legend', undefined, root);
    for (const s of ['intake', 'compression', 'power', 'exhaust'] as const) span(`cycle-key ${s}`, STROKE_LABEL[s], legend);

    // ── the three charts, each folding away; opening one closes the others ──
    const section = (label: string, hint: string): HTMLElement => {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'gas-toggle';
      toggle.textContent = label;
      toggle.title = hint;
      const index = this.sections.length;
      toggle.addEventListener('click', () => this.open(this.sections[index].box.hidden ? index : -1));
      root.append(toggle);
      const box = div('gas-map', undefined, root);
      this.sections.push({ toggle, box });
      return box;
    };

    // compressor map
    {
      const box = section('Compressor map', 'Where the compressor is working on its map: the air it passes, the pressure it makes, and how far it is from surge');
      const svg = el('svg', { viewBox: `0 0 ${W} ${CM_H}`, width: W, height: CM_H, class: 'map-svg', tabindex: 0, role: 'img' });
      svg.setAttribute('aria-label', 'Compressor map: pressure ratio against corrected air flow, with lines of constant turbocharger speed, the surge line and the present working point');
      box.append(svg);
      for (const pr of [1, 1.5, 2, 2.5, 3]) {
        el('line', { x1: CM.x0, x2: CM.x1, y1: cmy(pr), y2: cmy(pr), class: pr === 1 ? 'map-axis' : 'map-grid' }, svg);
        el('text', { x: CM.x0 - 5, y: cmy(pr) + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg).textContent = String(pr);
      }
      for (let i = 0; i < 6; i++) {
        this.cmFlowTickMarks.push(el('line', { y1: CM.y1, y2: CM.y1 + 3, class: 'map-axis' }, svg));
        this.cmFlowTicks.push(el('text', { y: CM.y1 + 14, class: 'map-tick', 'text-anchor': 'middle' }, svg));
      }
      this.cmFlowTitle = el('text', { x: (CM.x0 + CM.x1) / 2, y: CM_H - 3, class: 'map-title', 'text-anchor': 'middle' }, svg);
      const mid = (CM.y0 + CM.y1) / 2;
      el('text', { x: 9, y: mid, class: 'map-title', 'text-anchor': 'middle', transform: `rotate(-90 9 ${mid})` }, svg).textContent = 'Pressure ratio';

      // lines of constant shaft speed, from the surge line down to where they run out of pressure or off the plot
      const tb = sim.turbo;
      const designRpm = tb.spec.speedDesign * 9.549297;
      const phiS = tb.spec.surgeFlow ?? 0.6;
      for (const rpm of SPEED_LINES) {
        const U = rpm / designRpm;
        const start = phiS * U * tb.spec.flowDesign;
        const pts: ([number, number] | null)[] = [];
        let last: [number, number] | null = null;
        for (let k = 0; k <= 48; k++) {
          const f = start + ((FLOW_MAX - start) * k) / 48;
          const pr = tb.ratioAt(U, f);
          if (!(pr >= PR_MIN)) break;
          if (pr > PR_MAX) {
            pts.push(null);
            continue;
          }
          last = [cmx(f), cmy(pr)];
          pts.push(last);
        }
        el('path', { class: 'map-speed', d: pathOf(pts) }, svg);
        if (last) {
          // named where the line leaves the plot: at the foot, or at the right-hand edge
          const atEdge = last[0] > CM.x1 - 2;
          const label = el('text', { class: 'map-tick', x: atEdge ? CM.x1 - 2 : last[0] + 3, y: atEdge ? last[1] - 4 : CM.y1 - 4, 'text-anchor': atEdge ? 'end' : 'start' }, svg);
          label.textContent = `${rpm / 1000}k`;
        }
      }
      // the surge line: the top of each speed line
      const surge: ([number, number] | null)[] = [];
      for (let k = 1; k <= 60; k++) {
        const f = (FLOW_MAX * k) / 60;
        const pr = tb.surgeRatio(f);
        if (pr > PR_MAX) break;
        surge.push([cmx(f), cmy(pr)]);
      }
      el('path', { class: 'map-surge', d: pathOf(surge) }, svg);
      // named on its right, near the top, where only the fastest speed line passes
      const labelPr = 2.95;
      let labelFlow = 0;
      for (let f = 0; f < FLOW_MAX; f += 0.002) if (tb.surgeRatio(f) < labelPr) labelFlow = f;
      const sl = el('text', { class: 'map-label', x: cmx(labelFlow) + 7, y: cmy(labelPr) + 3 }, svg);
      sl.textContent = 'Surge line';

      this.cmCross = el('line', { class: 'map-cross', y1: CM.y0, y2: CM.y1, visibility: 'hidden' }, svg);
      this.cmTrail = el('polyline', { class: 'map-trail' }, svg);
      this.cmPoint = el('circle', { class: 'map-point', r: 4.5 }, svg);

      const keys = div('cycle-legend', undefined, box);
      key(keys, 'now', 'Now');
      key(keys, 'speed', 'Constant turbo speed, rpm');
      this.cmReadout = div('i4-readout', undefined, box);
      this.cmTip = new Tip(box, 'i4-tip', [
        { key: 'surge', name: 'Surge line' },
        { key: 'speed', name: 'At the present turbo speed' },
      ]);
      probeOn(svg, CM.x0, CM.x1, () => this.cmFlow / FLOW_MAX, 0.02, (f) => {
        this.cmProbe = f < 0 ? -1 : f * FLOW_MAX;
        this.drawCmProbe();
      });
    }

    // control unit maps
    {
      const box = section('Control unit maps', 'The spark advance, camshaft timing and boost the control unit looks up for the present speed and manifold pressure');
      const svg = el('svg', { viewBox: `0 0 ${W} ${EM_H}`, width: W, height: EM_H, class: 'map-svg', tabindex: 0, role: 'img' });
      svg.setAttribute('aria-label', 'Control unit maps against engine speed: spark advance and intake camshaft advance at three manifold pressures and at the present one, and the boost asked for at full pedal, each with the present working point');
      box.append(svg);
      const panels = [SPARK, CAM];
      panels.forEach((p, i) => {
        const y0 = i * EM_PANEL.pitch;
        const top = y0 + EM_PANEL.top;
        const bottom = top + EM_PANEL.height;
        const sy = (v: number) => bottom - ((clamp(v, p.lo, p.hi) - p.lo) / (p.hi - p.lo)) * EM_PANEL.height;
        el('text', { x: EM.x0, y: y0 + EM_PANEL.title, class: 'map-label' }, svg).textContent = p.title;
        for (const t of p.ticks) {
          el('line', { x1: EM.x0, x2: EM.x1, y1: sy(t), y2: sy(t), class: t === 0 ? 'map-axis' : 'map-grid' }, svg);
          el('text', { x: EM.x0 - 5, y: sy(t) + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg).textContent = String(t);
        }
        const fn = i === 0 ? sparkMap : camMap;
        const ends: number[] = [];
        for (const load of LOADS) {
          const pts: [number, number][] = [];
          for (let k = 0; k <= EM_POINTS; k++) {
            const rpm = (MAP_RPM_MAX * k) / EM_POINTS;
            pts.push([emx(rpm), sy(fn(Math.max(rpm, 600), load))]);
          }
          el('path', { class: 'map-speed', d: pathOf(pts) }, svg);
          ends.push(pts[pts.length - 1][1]);
        }
        // each line named at its right-hand end; names that would overlap are spread apart
        const order = ends.map((_, k) => k).sort((a, b) => ends[a] - ends[b]);
        for (let k = 1; k < order.length; k++) ends[order[k]] = Math.max(ends[order[k]], ends[order[k - 1]] + 9);
        this.emRef.push(ends.map((y) => el('text', { class: 'map-tick', x: EM.x1 + 4, y: y + 3.5 }, svg)));
        this.emNow.push(el('path', { class: 'map-steady' }, svg));
        this.emPoint.push(el('circle', { class: 'map-point', r: 4 }, svg));
      });
      // the boost asked for at full pedal
      {
        const y0 = 2 * EM_PANEL.pitch;
        const top = y0 + EM_PANEL.top;
        this.emBoostTitle = el('text', { x: EM.x0, y: y0 + EM_PANEL.title, class: 'map-label' }, svg);
        for (let k = 0; k < 3; k++) {
          this.emBoostGrid.push(el('line', { x1: EM.x0, x2: EM.x1, class: 'map-grid' }, svg));
          this.emBoostTicks.push(el('text', { x: EM.x0 - 5, class: 'map-tick', 'text-anchor': 'end' }, svg));
        }
        el('line', { x1: EM.x0, x2: EM.x1, y1: top + EM_PANEL.height, y2: top + EM_PANEL.height, class: 'map-axis' }, svg);
        this.emBoostLine = el('path', { class: 'map-steady' }, svg);
        this.emAsked = el('circle', { class: 'i4-asked', r: 4.5 }, svg);
        this.emPoint.push(el('circle', { class: 'map-point', r: 4 }, svg));
      }
      for (const rpm of [0, 2000, 4000, 6000]) {
        el('line', { x1: emx(rpm), x2: emx(rpm), y1: EM_AXIS, y2: EM_AXIS + 3, class: 'map-axis' }, svg);
        el('text', { x: emx(rpm), y: EM_AXIS + 14, class: 'map-tick', 'text-anchor': 'middle' }, svg).textContent = String(rpm);
      }
      el('text', { x: EM.x1 + 22, y: EM_AXIS + 14, class: 'map-tick', 'text-anchor': 'end' }, svg).textContent = 'rpm';
      this.emCross = el('line', { class: 'map-cross', y1: EM_PANEL.top, y2: EM_AXIS, visibility: 'hidden' }, svg);

      const keys = div('cycle-legend', undefined, box);
      key(keys, 'now', 'Now');
      key(keys, 'steady', 'Map at present load');
      this.emRefKey = key(keys, 'speed', '');
      const keys2 = div('cycle-legend i4-legend-2', undefined, box);
      key(keys2, 'steady', 'Full-pedal boost');
      key(keys2, 'i4-ring', 'Boost asked for now');
      this.emTip = new Tip(box, 'i4-tip', [{ name: 'Spark advance' }, { name: 'Camshaft advance' }, { name: 'Full-pedal boost' }]);
      probeOn(svg, EM.x0, EM.x1, () => this.sim.rpm / MAP_RPM_MAX, 0.02, (f) => {
        this.emProbe = f < 0 ? -1 : f * MAP_RPM_MAX;
        this.drawEmProbe();
      });
    }

    // exhaust pulses
    {
      const box = section('Exhaust pulses', 'Pressure in the exhaust manifold in front of the turbine through one cycle, against the pressure in the intake manifold. Four even pulses, one every half turn.');
      const svg = el('svg', { viewBox: `0 0 ${W} ${EP_H}`, width: W, height: EP_H, class: 'map-svg', tabindex: 0, role: 'img' });
      svg.setAttribute('aria-label', 'Pressure in the exhaust manifold against crank angle over one cycle of 720 degrees, with the cylinder numbers where each exhaust valve opens, and the pressure in the intake manifold');
      box.append(svg);
      el('text', { x: EP.x0, y: EP.title, class: 'map-label' }, svg).textContent = 'Exhaust manifold';
      el('line', { x1: EP.x0, x2: EP.x1, y1: EP.top, y2: EP.top, class: 'map-grid' }, svg);
      el('line', { x1: EP.x0, x2: EP.x1, y1: EP_AXIS, y2: EP_AXIS, class: 'map-axis' }, svg);
      this.epTop = el('text', { x: EP.x0 - 5, y: EP.top + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg);
      el('text', { x: EP.x0 - 5, y: EP_AXIS + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg).textContent = '0';
      for (let cyl = 0; cyl < N_CYL; cyl++) {
        const x = epx((FIRE_ANGLE[cyl] + EXHAUST.open) % 720);
        el('line', { x1: x, x2: x, y1: EP.top - 2, y2: EP.top + 3, class: 'pulse-mark' }, svg);
        el('text', { x, y: EP.labels, class: 'map-label', 'text-anchor': 'middle' }, svg).textContent = String(cyl + 1);
      }
      for (const deg of [0, 180, 360, 540, 720]) {
        el('line', { x1: epx(deg), x2: epx(deg), y1: EP_AXIS, y2: EP_AXIS + 3, class: 'map-axis' }, svg);
        el('text', { x: epx(deg), y: EP_AXIS + 14, class: 'map-tick', 'text-anchor': deg === 720 ? 'end' : 'middle' }, svg).textContent = `${deg}°`;
      }
      this.epTitle = el('text', { x: W - 8, y: EP.title, class: 'map-title', 'text-anchor': 'end' }, svg);
      this.epIntake = el('path', { class: 'i4-intake' }, svg);
      this.epLine = el('path', { class: 'pulse-line' }, svg);
      this.epCross = el('line', { class: 'map-cross', y1: EP.top, y2: EP_AXIS, visibility: 'hidden' }, svg);
      this.epCursor = el('line', { class: 'pulse-now', y1: EP.top - 2, y2: EP_AXIS }, svg);
      const keys = div('cycle-legend', undefined, box);
      key(keys, 'i4-exhaust', 'Exhaust manifold');
      key(keys, 'asked', 'Intake manifold');
      this.epTip = new Tip(box, 'pulse-tip', [{ name: 'Exhaust manifold' }, { name: 'Intake manifold' }]);
      probeOn(svg, EP.x0, EP.x1, () => this.shownAngle / 720, 10 / 720, (f) => {
        this.epProbe = f < 0 ? -1 : f * 720;
        this.drawEpProbe();
      });
    }

    // the compressor map opens from the start only where the window leaves room for it beside the engine
    this.open(window.innerWidth >= 1800 && window.innerHeight >= 900 ? 0 : -1);
  }

  /** Unfold one chart, folding the others; -1 folds them all. */
  private open(index: number): void {
    this.sections.forEach((s, i) => {
      s.box.hidden = i !== index;
      s.toggle.setAttribute('aria-expanded', String(i === index));
    });
    if (index === 0) this.cmHistory.length = 0;
  }

  private get anyOpen(): boolean {
    return this.sections.some((s) => !s.box.hidden);
  }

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
      setText(r.pressure, formatValue(p, 'pressure', units, 1));
    }

    // a reset puts the clock back: the trail starts afresh
    const dt = sim.time - this.lastTime;
    if (dt < 0) this.cmHistory.length = 0;
    this.lastTime = sim.time;
    this.units = units;

    let deg = ((viewTheta * 180) / Math.PI) % 720;
    if (deg < 0) deg += 720;
    this.shownAngle = deg;

    this.trackCompressor(dt);
    if (!this.sections[0].box.hidden) this.updateCompressor(units, dt);
    if (!this.sections[1].box.hidden) this.updateEcu(units);
    if (!this.sections[2].box.hidden) this.updatePulses(units, deg);
    this.fit.update(this.anyOpen);
  }

  // ───────────────────────────── compressor map ─────────────────────────────

  private flowText(kgs: number): string {
    return this.units === 'imperial' ? `${(kgs * KG_S_TO_LB_MIN).toFixed(1)} lb/min` : `${Math.round(kgs * 1000)} g/s`;
  }

  /**
   * Follow the working point as the compressor sees it, folded or not, so the map shows it
   * where it is as soon as it opens: the flow in sea-level air, and delivery over inlet pressure.
   */
  private trackCompressor(dt: number): void {
    const sim = this.sim;
    const p1 = Math.max(1, sim.amb.p - sim.filterDrop);
    const dens = Math.max(0.05, p1 / (R_AIR * sim.amb.T) / 1.225);
    const flow = Math.max(0, sim.turbo.flowC) / dens;
    const pr = (sim.pBoost + sim.coolerDrop) / p1;
    // steadied a little: the flow beats with every intake stroke
    const k = dt > 0 ? 1 - Math.exp(-dt / 0.08) : dt < 0 ? 1 : 0;
    this.cmFlow += (flow - this.cmFlow) * k;
    this.cmPr += (pr - this.cmPr) * k;
    if (!Number.isFinite(this.cmFlow)) this.cmFlow = 0;
    if (!Number.isFinite(this.cmPr)) this.cmPr = 1;
  }

  private updateCompressor(units: UnitSystem, dt: number): void {
    const sim = this.sim;
    const tb = sim.turbo;
    if (units !== this.cmAxisUnits) {
      this.cmAxisUnits = units;
      // the flow axis in the units of the day
      const ticks = units === 'imperial' ? [0, 5, 10, 15, 20, 25].map((v) => [v / KG_S_TO_LB_MIN, v]) : [0, 50, 100, 150, 200].map((v) => [v / 1000, v]);
      this.cmFlowTicks.forEach((t, i) => {
        const tick = ticks[i];
        t.setAttribute('visibility', tick ? 'visible' : 'hidden');
        this.cmFlowTickMarks[i].setAttribute('visibility', tick ? 'visible' : 'hidden');
        if (!tick) return;
        const x = cmx(tick[0]).toFixed(1);
        t.setAttribute('x', x);
        this.cmFlowTickMarks[i].setAttribute('x1', x);
        this.cmFlowTickMarks[i].setAttribute('x2', x);
        setText(t, String(tick[1]));
      });
      setText(this.cmFlowTitle, `Air flow, ${units === 'imperial' ? 'lb/min' : 'g/s'} (corrected to sea level)`);
    }

    const x = cmx(this.cmFlow);
    const y = cmy(this.cmPr);
    this.cmPoint.setAttribute('cx', x.toFixed(1));
    this.cmPoint.setAttribute('cy', y.toFixed(1));
    if (dt !== 0) {
      const h = this.cmHistory;
      h.push(x, y);
      if (h.length > TRAIL * 2) h.splice(0, h.length - TRAIL * 2);
      let pts = '';
      for (let i = 0; i < h.length; i += 2) pts += `${h[i].toFixed(1)},${h[i + 1].toFixed(1)} `;
      this.cmTrail.setAttribute('points', pts);
    }
    const margin = sim.outputs.surgeMargin;
    const state = sim.surgeLevel > 0.05 ? 'surging' : `surge margin ${Math.round(clamp(Number.isFinite(margin) ? margin : 1, 0, 1) * 100)} %`;
    setText(this.cmReadout, `Turbo ${formatValue(tb.rpm, 'rpm', units)} · ratio ${this.cmPr.toFixed(2)} · ${this.flowText(this.cmFlow)} · ${state}`);
    if (this.cmProbe >= 0) this.drawCmProbe();
  }

  private drawCmProbe(): void {
    const flow = this.cmProbe;
    const shown = flow >= 0;
    this.cmCross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.cmTip.element.hidden = !shown;
    if (!shown) return;
    const x = cmx(flow);
    this.cmCross.setAttribute('x1', x.toFixed(1));
    this.cmCross.setAttribute('x2', x.toFixed(1));
    const tb = this.sim.turbo;
    this.cmTip.head.textContent = `Air flow ${this.flowText(flow)}`;
    const surge = tb.surgeRatio(flow);
    this.cmTip.set(0, surge <= PR_MAX + 1 ? surge.toFixed(2) : '–');
    const here = tb.ratioAt(tb.omega / tb.spec.speedDesign, flow);
    this.cmTip.set(1, Number.isFinite(here) && here >= 1 ? here.toFixed(2) : '–');
    this.cmTip.place(x);
  }

  // ───────────────────────────── control unit maps ─────────────────────────────

  private boostY(p: number): number {
    const bottom = 2 * EM_PANEL.pitch + EM_PANEL.top + EM_PANEL.height;
    return bottom - ((clamp(p, BOOST_LO, BOOST_HI) - BOOST_LO) / (BOOST_HI - BOOST_LO)) * EM_PANEL.height;
  }

  /** Full-pedal boost the control unit asks for at a speed, today: the map, held back in thin air, plus the trim. */
  private fullPedalBoost(rpm: number): number {
    const sim = this.sim;
    const p1 = sim.amb.p - sim.filterDrop;
    const trim = clamp(sim.inputs.boostTrim ?? 0, -0.6, 0.4) * 1e5;
    return Math.max(sim.amb.p, Math.min(boostMap(rpm), PR_LIMIT * p1) + trim);
  }

  private updateEcu(units: UnitSystem): void {
    const sim = this.sim;
    const rpm = Math.max(0, sim.rpm);
    const load = clamp(sim.mapF / ATM, 0, LOAD_MAX);
    const running = sim.running || sim.starterOn;

    // the reference pressures, named in the units of the day
    const refText = REF_KPA.map((kpa) => (units === 'imperial' ? ((kpa * 1000) / 3386.39).toFixed(0) : String(kpa)));
    for (const refs of this.emRef) refs.forEach((t, i) => setText(t, refText[i]));
    setText(this.emRefKey, `Map at ${refText.join(', ')} ${units === 'imperial' ? 'inHg' : 'kPa'}`);

    [SPARK, CAM].forEach((p, i) => {
      const bottom = i * EM_PANEL.pitch + EM_PANEL.top + EM_PANEL.height;
      const sy = (v: number) => bottom - ((clamp(v, p.lo, p.hi) - p.lo) / (p.hi - p.lo)) * EM_PANEL.height;
      const fn = i === 0 ? sparkMap : camMap;
      let d = '';
      for (let k = 0; k <= EM_POINTS; k++) {
        const r = (MAP_RPM_MAX * k) / EM_POINTS;
        d += `${k ? 'L' : 'M'}${emx(r).toFixed(1)} ${sy(fn(Math.max(r, 600), load)).toFixed(1)}`;
      }
      this.emNow[i].setAttribute('d', d);
      const value = i === 0 ? sim.outputs.spark : sim.camPhase;
      const pt = this.emPoint[i];
      pt.setAttribute('visibility', running && Number.isFinite(value) ? 'visible' : 'hidden');
      pt.setAttribute('cx', emx(rpm).toFixed(1));
      pt.setAttribute('cy', sy(Number.isFinite(value) ? value : 0).toFixed(1));
    });

    // boost: the full-pedal line, the pressure asked for now, and the pressure there is
    const imperial = units === 'imperial';
    setText(this.emBoostTitle, `Charge pressure, ${imperial ? 'psi' : 'kPa'} absolute`);
    const ticks = imperial ? [20, 30, 40].map((v) => v * PSI) : [100e3, 200e3, 300e3];
    ticks.forEach((p, i) => {
      const y = this.boostY(p).toFixed(1);
      this.emBoostGrid[i].setAttribute('y1', y);
      this.emBoostGrid[i].setAttribute('y2', y);
      this.emBoostTicks[i].setAttribute('y', (this.boostY(p) + 3.5).toFixed(1));
      setText(this.emBoostTicks[i], (p / (imperial ? PSI : 1000)).toFixed(0));
    });
    let d = '';
    for (let k = 0; k <= EM_POINTS; k++) {
      const r = (MAP_RPM_MAX * k) / EM_POINTS;
      d += `${k ? 'L' : 'M'}${emx(r).toFixed(1)} ${this.boostY(this.fullPedalBoost(r)).toFixed(1)}`;
    }
    this.emBoostLine.setAttribute('d', d);
    const x = emx(rpm).toFixed(1);
    const asked = sim.boostTarget > sim.amb.p + 2e3;
    this.emAsked.setAttribute('visibility', running && asked ? 'visible' : 'hidden');
    this.emAsked.setAttribute('cx', x);
    this.emAsked.setAttribute('cy', this.boostY(sim.boostTarget).toFixed(1));
    const now = this.emPoint[2];
    now.setAttribute('visibility', running ? 'visible' : 'hidden');
    now.setAttribute('cx', x);
    now.setAttribute('cy', this.boostY(sim.boostF).toFixed(1));
    if (this.emProbe >= 0) this.drawEmProbe();
  }

  private drawEmProbe(): void {
    const rpm = this.emProbe;
    const shown = rpm >= 0;
    this.emCross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.emTip.element.hidden = !shown;
    if (!shown) return;
    const sim = this.sim;
    const units = this.units ?? 'metric';
    const x = emx(rpm);
    this.emCross.setAttribute('x1', x.toFixed(1));
    this.emCross.setAttribute('x2', x.toFixed(1));
    const load = clamp(sim.mapF / ATM, 0, LOAD_MAX);
    const r = Math.max(rpm, 600);
    this.emTip.head.textContent = `${Math.round(rpm / 50) * 50} rpm, at ${formatValue(load * ATM, 'manifoldPressure', units, 0)}`;
    this.emTip.set(0, `${sparkMap(r, load).toFixed(1)}°`);
    this.emTip.set(1, `${camMap(r, load).toFixed(1)}°`);
    this.emTip.set(2, formatValue(this.fullPedalBoost(rpm), 'manifoldPressure', units, 0));
    this.emTip.place(x);
  }

  // ───────────────────────────── exhaust pulses ─────────────────────────────

  private get pUnit(): string {
    return this.units === 'imperial' ? 'psi' : 'kPa';
  }

  /** A pressure in the chart's unit, without the unit's name. */
  private figure(pa: number): string {
    const v = pa / (this.units === 'imperial' ? PSI : 1000);
    return Math.abs(v) < 10 ? v.toFixed(1).replace(/\.0$/, '') : v.toFixed(0);
  }

  /**
   * Manifold pressure at a trace bin, averaged with its neighbours. At speed the simulation
   * steps past some bins, which then keep the figure of an earlier cycle; this takes the teeth out.
   */
  private smoothed(bin: number): number {
    const tr = this.sim.trPex;
    const at = (k: number) => {
      const v = tr[(((bin + k) % BINS) + BINS) % BINS];
      return v > 0 ? v : this.sim.amb.p;
    };
    return (at(-2) + 2 * at(-1) + 3 * at(0) + 2 * at(1) + at(2)) / 9;
  }

  private epY(p: number): number {
    return EP_AXIS - (clamp(p, 0, this.epScale) / this.epScale) * EP.height;
  }

  private updatePulses(units: UnitSystem, deg: number): void {
    const sim = this.sim;
    const cx = epx(deg).toFixed(1);
    this.epCursor.setAttribute('x1', cx);
    this.epCursor.setAttribute('x2', cx);

    // the scale steps between round figures, so it does not breathe with every pulse
    let peak = sim.pMan;
    for (let i = 0; i < BINS; i++) if (sim.trPex[i] > peak) peak = sim.trPex[i];
    const steps = units === 'imperial' ? SCALE_IMPERIAL : SCALE_METRIC;
    let wanted = steps[steps.length - 1];
    for (const s of steps) {
      if (peak <= s) {
        wanted = s;
        break;
      }
    }
    // step up at once, but down only when the peaks have fallen well below the next figure
    const known = this.epScaleUnits === units && steps.includes(this.epScale);
    if (!known || wanted > this.epScale || peak < 0.8 * wanted) this.epScale = wanted;
    this.epScaleUnits = units;
    setText(this.epTitle, `${this.pUnit} absolute, by crank angle`);
    setText(this.epTop, this.figure(this.epScale));

    let d = '';
    for (let i = 0; i <= POINTS; i++) {
      const y = this.epY(this.smoothed(Math.min(BINS - 1, i * 2)));
      d += `${i ? 'L' : 'M'}${(EP.x0 + (i / POINTS) * (EP.x1 - EP.x0)).toFixed(1)} ${y.toFixed(1)}`;
    }
    this.epLine.setAttribute('d', d);
    const yi = this.epY(sim.pMan).toFixed(1);
    this.epIntake.setAttribute('d', `M${EP.x0} ${yi}L${EP.x1} ${yi}`);
    if (this.epProbe >= 0) this.drawEpProbe();
  }

  private drawEpProbe(): void {
    const deg = this.epProbe;
    const shown = deg >= 0;
    this.epCross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.epTip.element.hidden = !shown;
    if (!shown) return;
    const x = epx(deg);
    this.epCross.setAttribute('x1', x.toFixed(1));
    this.epCross.setAttribute('x2', x.toFixed(1));
    this.epTip.head.textContent = `Crank angle ${Math.round(deg)}°`;
    const bin = Math.min(BINS - 1, Math.floor(deg / 2));
    this.epTip.set(0, `${this.figure(this.smoothed(bin))} ${this.pUnit}`);
    this.epTip.set(1, `${this.figure(this.sim.pMan)} ${this.pUnit}`);
    this.epTip.place(x);
  }
}
