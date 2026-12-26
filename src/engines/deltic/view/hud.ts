import { DEG, clamp, clamp01 } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { setText, toggleClass } from '../../../ui/dom';
import { div, el, span } from '../../shared/hudDom';
import { HudFit } from '../../shared/hudFit';
import { RecordChart } from '../../shared/recordChart';
import {
  BANK_AXIS,
  CRANK_POS,
  CRANK_R,
  CROWN_IDC,
  COMPRESSION_HEIGHT,
  EXHAUST,
  EXHAUST_CRANK,
  FIRE_ANGLE,
  FIRING_SEQUENCE,
  INLET,
  INLET_CRANK,
  LEAD,
  LINE_SPEED,
  N_CYL,
  OVERSPEED_RPM,
  RATED_POWER,
  STROKE,
  TRIANGLE,
  cylName,
  cycleAngleDeg,
  exhaustTravel,
  inletTravel,
  phaseOf,
  pistonTravel,
} from '../params';
import { BINS, type DelticSim, FIRE_OIL } from '../sim';

/**
 * The Deltic's overlay.
 *
 * At the top, the pressure in all eighteen cylinders in the order they fire:
 * a row of bars through which one wave runs, evenly, because the cylinders
 * are 20 degrees apart. A cylinder that has stopped firing is a dent in the
 * wave, and grey. Below it, what the driver and the fitter watch.
 *
 * Three displays fold away, one open at a time: why the lowest crankshaft
 * turns back, drawn as the triangle itself with a switch to try it the other
 * way; the ports of one cylinder through the part of the turn in which they
 * are open, with the pressure; and the last forty seconds.
 */

const K = 273.15;
const BAR = 1e5;
const PSI = 6894.76;
const HP = 745.7;
const W = 288;

const PHASES: Record<ReturnType<typeof phaseOf>, { css: string; name: string }> = {
  power: { css: 'power', name: 'burning, pushing the pistons apart' },
  blowdown: { css: 'open', name: 'exhaust ports open' },
  scavenge: { css: 'open', name: 'ports open at both ends' },
  fill: { css: 'open', name: 'only the inlet ports open' },
  compression: { css: 'compression', name: 'compression' },
};

/** in the place of `power` in a cylinder that does not fire */
const NO_FIRE = { css: 'compression', name: 'expanding again, nothing burned' };

// ───────────────────────────── the strip of cylinders ─────────────────────────────

const STRIP = { h: 66, base: 50, top: 6, pitch: W / N_CYL, bar: 12 };
/** top of its scale, Pa */
const STRIP_MAX = 100 * BAR;

class Strip {
  private bars: SVGRectElement[] = [];
  private names: SVGTextElement[] = [];
  private tip: HTMLElement;
  private tipHead: HTMLElement;
  private tipRows: HTMLElement[] = [];
  /** the place in the row that the pointer is on, or -1 */
  private at = -1;

  constructor(
    root: HTMLElement,
    private sim: DelticSim,
  ) {
    div('cycle-title', 'Cylinder pressures, in firing order', root);
    const box = div('deltic-strip', undefined, root);
    const svg = el('svg', { viewBox: `0 0 ${W} ${STRIP.h}`, width: W, height: STRIP.h, class: 'map-svg', tabindex: 0, role: 'img' }, box);
    svg.setAttribute('aria-label', 'Pressure in each of the eighteen cylinders at this moment, in the order in which they fire, on a scale up to 100 bar');
    el('line', { x1: 0, x2: W, y1: STRIP.base + 0.5, y2: STRIP.base + 0.5, class: 'map-axis' }, svg);
    FIRING_SEQUENCE.forEach((cyl, k) => {
      const x = (k + 0.5) * STRIP.pitch;
      this.bars.push(el('rect', { x: x - STRIP.bar / 2, width: STRIP.bar, y: STRIP.base - 2, height: 2, rx: 2, class: 'deltic-bar' }, svg));
      const t = el('text', { x, y: STRIP.base + 12, class: 'map-tick', 'text-anchor': 'middle' }, svg);
      t.textContent = cylName(cyl);
      this.names.push(t);
    });
    const legend = div('cycle-legend', undefined, root);
    span('cycle-key deltic-power', 'Burning', legend);
    span('cycle-key deltic-open', 'Ports open', legend);
    span('cycle-key deltic-compression', 'Shut, not burning', legend);

    this.tip = div('map-tip loco-tip', undefined, box);
    this.tip.hidden = true;
    this.tipHead = div('map-tip-head', undefined, this.tip);
    for (const name of ['in the cylinder', 'exhaust']) {
      const row = div('map-tip-row', undefined, this.tip);
      const value = document.createElement('b');
      const label = document.createElement('span');
      label.textContent = name;
      row.append(value, label);
      this.tipRows.push(value);
    }
    svg.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      this.at = clamp(Math.floor(((e.clientX - r.left) / r.width) * N_CYL), 0, N_CYL - 1);
    });
    svg.addEventListener('pointerleave', () => (this.at = document.activeElement === svg ? this.at : -1));
    svg.addEventListener('focus', () => (this.at = Math.max(0, this.at)));
    svg.addEventListener('blur', () => (this.at = -1));
    svg.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      if (!step) return;
      e.preventDefault();
      this.at = clamp(this.at + step, 0, N_CYL - 1);
    });
  }

  update(units: UnitSystem, viewTheta: number, bins: number[]): void {
    const { sim } = this;
    const turning = Math.abs(sim.omega) > 1.5;
    FIRING_SEQUENCE.forEach((cyl, k) => {
      const c = sim.cyl[cyl];
      const recorded = c.trP[bins[cyl]];
      const p = turning && recorded > 0 ? recorded : c.p > 0 ? c.p : sim.amb.p;
      const h = Math.max(2, clamp01(p / STRIP_MAX) * (STRIP.base - STRIP.top));
      const bar = this.bars[k];
      bar.setAttribute('y', (STRIP.base - h).toFixed(1));
      bar.setAttribute('height', h.toFixed(1));
      const at = phaseOf(cycleAngleDeg(viewTheta, cyl));
      const phase = at === 'power' && !(sim.running && c.fireRate >= 0.3) ? NO_FIRE : PHASES[at];
      if (bar.dataset.phase !== phase.css) bar.dataset.phase = phase.css;
      toggleClass(this.names[k], 'dead', sim.running && c.fireRate < 0.3);
      if (k !== this.at) return;
      setText(this.tipHead, `${cylName(cyl)}, fires at ${FIRE_ANGLE[cyl]}°: ${phase.name}`);
      setText(this.tipRows[0], formatValue(p, 'pressure', units, p < 20 * BAR ? 1 : 0));
      setText(this.tipRows[1], formatValue(c.egt - K, 'temperature', units));
    });
    this.tip.hidden = this.at < 0;
    if (this.at >= 0) {
      const x = (this.at + 0.5) * STRIP.pitch;
      const left = x > W * 0.5;
      this.tip.style.left = left ? '' : `${Math.max(0, x - 20)}px`;
      this.tip.style.right = left ? `${Math.max(0, W - x - 20)}px` : '';
    }
  }
}

// ───────────────────────────── the triangle ─────────────────────────────

const TRI = { h: 218, scale: 152, cx: W / 2, cy: 85 };
/** How the engine would be phased with a given lead and with the lower crankshaft turning a given way: the angle at which each bank fires. */
interface Phasing {
  dir: [number, number, number];
  lead: number;
  fire: [number, number, number];
}
const AS_BUILT: Phasing = { dir: [1, 1, -1], lead: LEAD, fire: [FIRE_ANGLE[0], FIRE_ANGLE[6], FIRE_ANGLE[12]] };
/** With all three turning alike the corners add up only for a lead of 60 degrees, and then the three cylinders of a row fire together. */
const ALL_ALIKE: Phasing = { dir: [1, 1, 1], lead: 60, fire: [0, 0, 0] };

class Triangle {
  readonly box: HTMLElement;
  private phasing = AS_BUILT;
  private buttons: HTMLButtonElement[] = [];
  private pins: SVGCircleElement[] = [];
  private arms: SVGLineElement[] = [];
  private arrows: SVGPathElement[] = [];
  private rods: SVGLineElement[] = [];
  private pistons: SVGRectElement[] = [];
  private says: HTMLElement;
  private work: HTMLElement[] = [];
  private workBars: HTMLElement[] = [];

  constructor(
    box: HTMLElement,
    private sim: DelticSim,
  ) {
    this.box = box;
    const pick = div('unit-pick deltic-pick', undefined, box);
    pick.setAttribute('role', 'group');
    pick.setAttribute('aria-label', 'Which way the lower crankshaft turns');
    for (const [text, title, phasing] of [
      ['As built', 'The two upper crankshafts turn clockwise, the lower one the other way', AS_BUILT],
      ['If all turned alike', 'What the triangle would come to with all three turning clockwise', ALL_ALIKE],
    ] as [string, string, Phasing][]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'unit-btn';
      b.textContent = text;
      b.title = title;
      b.addEventListener('click', () => this.choose(phasing));
      pick.append(b);
      this.buttons.push(b);
    }

    const svg = el('svg', { viewBox: `0 0 ${W} ${TRI.h}`, width: W, height: TRI.h, class: 'map-svg tri-svg', role: 'img' }, box);
    svg.setAttribute('aria-label', 'Section through three cylinders: a triangle with a crankshaft at each corner, seen from the blower. The exhaust pistons and the inlet pistons are drawn in two colours.');
    const at = (x: number, y: number): [number, number] => [TRI.cx + x * TRI.scale, TRI.cy - y * TRI.scale];
    for (let bank = 0; bank < 3; bank++) {
      // the liner, with a gap in its wall where the ports are
      const g = el('g', { transform: this.frame(bank) }, svg);
      const r = 0.07 * TRI.scale;
      const half = 0.4 * TRI.scale;
      const port = (p: typeof EXHAUST) => [0.6 - CROWN_IDC + p.edge, 0.6 - CROWN_IDC + STROKE].map((x) => x * TRI.scale);
      const [e0, e1] = port(EXHAUST);
      const [i0, i1] = port(INLET);
      for (const y of [-r, r]) {
        for (const [a, b] of [
          [-half, -e1],
          [-e0, i0],
          [i1, half],
        ])
          el('line', { x1: a, x2: b, y1: y, y2: y, class: 'tri-liner' }, g);
      }
      for (const kind of ['exhaust', 'inlet']) {
        this.pistons.push(el('rect', { y: -r + 1.5, height: 2 * r - 3, width: 0.16 * TRI.scale, rx: 2, class: `tri-piston ${kind}` }, g));
      }
      const mid = at(...bankAt(bank, 0, bank === 1 ? 0.13 : 0.15));
      el('text', { x: mid[0], y: mid[1] + 4, class: 'map-label', 'text-anchor': 'middle' }, svg).textContent = `${'ABC'[bank]}`;
    }
    for (let bank = 0; bank < 3; bank++) for (const kind of ['exhaust', 'inlet']) this.rods.push(el('line', { class: `tri-rod ${kind}` }, svg));
    CRANK_POS.forEach(([x, y]) => {
      const [cx, cy] = at(x, y);
      el('circle', { cx, cy, r: CRANK_R * TRI.scale, class: 'tri-orbit' }, svg);
      this.arms.push(el('line', { x1: cx, y1: cy, class: 'tri-arm' }, svg));
      this.pins.push(el('circle', { r: 3.5, class: 'tri-pin' }, svg));
      this.arrows.push(el('path', { class: 'tri-arrow' }, svg));
    });

    this.says = div('deltic-says', undefined, box);

    // the key of the drawing, with what each kind of piston does
    const work = div('deltic-work');
    box.insertBefore(work, this.says);
    work.title = 'Power the gas gives to the eighteen pistons of each kind. Every crankshaft carries six of each, so the three do equal work.';
    for (const [text, css] of [
      ['Exhaust pistons', 'power'],
      ['Inlet pistons', 'open'],
    ]) {
      const row = div('loco-meter-row', undefined, work);
      span(`loco-meter-name cycle-key deltic-${css}`, text, row);
      const track = span('loco-meter', undefined, row);
      const fill = document.createElement('i');
      fill.className = `loco-meter-fill deltic-${css}`;
      track.append(fill);
      this.workBars.push(fill);
      this.work.push(span('loco-meter-value', undefined, row));
    }
    this.choose(AS_BUILT);
  }

  private frame(bank: number): string {
    const [x, y] = bankAt(bank, 0, 0);
    return `translate(${(TRI.cx + x * TRI.scale).toFixed(2)} ${(TRI.cy - y * TRI.scale).toFixed(2)}) rotate(${(-BANK_AXIS[bank] / DEG).toFixed(2)})`;
  }

  private choose(p: Phasing): void {
    this.phasing = p;
    this.buttons.forEach((b, k) => b.setAttribute('aria-pressed', String((k === 0) === (p === AS_BUILT))));
    this.says.textContent =
      p === AS_BUILT
        ? `Each crank pin works an exhaust piston and the inlet piston of the next bank. With the lower crankshaft turning back, every exhaust piston leads its inlet piston by ${LEAD}°.`
        : 'Turning alike, the pins fit all three banks only if the exhaust pistons lead by 60°: the exhaust would be shut long before the inlet, and the three cylinders of a row would fire at once.';
    // a curved arrow round each crankshaft
    CRANK_POS.forEach(([x, y], k) => {
      const cx = TRI.cx + x * TRI.scale;
      const cy = TRI.cy - y * TRI.scale;
      const r = CRANK_R * TRI.scale + 6;
      const out = Math.atan2(y, x);
      const d = p.dir[k];
      // clockwise is a falling angle, seen with y up
      const a0 = out + d * 0.75;
      const a1 = out - d * 0.75;
      const pt = (a: number, rr = r) => `${(cx + rr * Math.cos(a)).toFixed(1)} ${(cy - rr * Math.sin(a)).toFixed(1)}`;
      const back = a1 + d * 0.36;
      this.arrows[k].setAttribute('d', `M${pt(a0)}A${r} ${r} 0 0 ${d > 0 ? 1 : 0} ${pt(a1)}M${pt(back, r - 4)}L${pt(a1)}L${pt(back, r + 4.5)}`);
      toggleClass(this.arrows[k], 'odd', d < 0);
    });
  }

  update(units: UnitSystem, viewTheta: number): void {
    const p = this.phasing;
    const deg = viewTheta / DEG;
    const at = (x: number, y: number): [string, string] => [(TRI.cx + x * TRI.scale).toFixed(1), (TRI.cy - y * TRI.scale).toFixed(1)];
    for (let bank = 0; bank < 3; bank++) {
      const since = (deg - p.fire[bank]) * DEG;
      const half = (p.lead / 2) * DEG;
      const crownX = [-0.6 + CROWN_IDC - pistonTravel(since + half), 0.6 - CROWN_IDC + pistonTravel(since - half)];
      this.pistons[2 * bank].setAttribute('x', ((crownX[0] - 0.16) * TRI.scale).toFixed(1));
      this.pistons[2 * bank + 1].setAttribute('x', (crownX[1] * TRI.scale).toFixed(1));
      [EXHAUST_CRANK[bank], INLET_CRANK[bank]].forEach((crank, k) => {
        const pin = pinOf(p, bank, k === 0, deg);
        const [px, py] = [CRANK_POS[crank][0] + CRANK_R * Math.cos(pin), CRANK_POS[crank][1] + CRANK_R * Math.sin(pin)];
        const [wx, wy] = bankAt(bank, k === 0 ? crownX[0] - COMPRESSION_HEIGHT : crownX[1] + COMPRESSION_HEIGHT, 0);
        const rod = this.rods[2 * bank + k];
        const [x1, y1] = at(px, py);
        const [x2, y2] = at(wx, wy);
        rod.setAttribute('x1', x1);
        rod.setAttribute('y1', y1);
        rod.setAttribute('x2', x2);
        rod.setAttribute('y2', y2);
        if (k === 0) {
          this.pins[crank].setAttribute('cx', x1);
          this.pins[crank].setAttribute('cy', y1);
          this.arms[crank].setAttribute('x2', x1);
          this.arms[crank].setAttribute('y2', y1);
        }
      });
    }
    const top = 1.25 * RATED_POWER;
    [this.sim.exhaustPower, this.sim.inletPower].forEach((w, k) => {
      const shown = this.sim.running ? Math.max(0, w) : 0;
      this.workBars[k].style.width = `${(clamp01(shown / top) * 100).toFixed(1)}%`;
      setText(this.work[k], formatValue(shown, 'power', units, 0));
    });
  }
}

/** A point of a bank's frame, in the engine's. */
function bankAt(bank: number, x: number, y: number): [number, number] {
  const out = TRIANGLE / (2 * Math.sqrt(3)) + y;
  const a = BANK_AXIS[bank];
  return [x * Math.cos(a) - out * Math.sin(a), x * Math.sin(a) + out * Math.cos(a)];
}

/** Direction of the crank pin that works a piston, rad, for any phasing. */
function pinOf(p: Phasing, bank: number, exhaust: boolean, deg: number): number {
  const crank = (exhaust ? EXHAUST_CRANK : INLET_CRANK)[bank];
  const past = (deg - p.fire[bank] + (exhaust ? 1 : -1) * (p.lead / 2)) * DEG;
  return BANK_AXIS[bank] + (exhaust ? 0 : Math.PI) - p.dir[crank] * past;
}

/** For the tests: how far the two pistons on each crank pin disagree about where it stands, rad. */
export function pinMismatch(alike: boolean, deg: number): number {
  const p = alike ? ALL_ALIKE : AS_BUILT;
  let worst = 0;
  for (let crank = 0; crank < 3; crank++) {
    const a = pinOf(p, EXHAUST_CRANK.indexOf(crank), true, deg);
    const b = pinOf(p, INLET_CRANK.indexOf(crank), false, deg);
    worst = Math.max(worst, Math.hypot(Math.cos(a) - Math.cos(b), Math.sin(a) - Math.sin(b)));
  }
  return worst;
}

// ───────────────────────────── port timing ─────────────────────────────

const PORT = { from: 96, to: 264, x0: 34, x1: W - 8, a0: 20, a1: 78, p0: 104, p1: 172, h: 190 };
const px = (deg: number) => PORT.x0 + ((deg - PORT.from) / (PORT.to - PORT.from)) * (PORT.x1 - PORT.x0);
/** cylinder shown: C1, which fires at crank angle zero */
const SHOWN = 12;
const FIRST_BIN = Math.ceil((PORT.from * BINS) / 360);
const LAST_BIN = Math.floor((PORT.to * BINS) / 360) - 1;
const binDeg = (b: number) => ((b + 0.5) * 360) / BINS;
/** share of its ports that a piston has uncovered */
const uncovered = (kind: 'exhaust' | 'inlet', deg: number): number => {
  const p = kind === 'exhaust' ? EXHAUST : INLET;
  const travel = (kind === 'exhaust' ? exhaustTravel : inletTravel)(deg * DEG);
  return clamp01((travel - p.edge) / (STROKE - p.edge));
};

class PortChart {
  private pressure: SVGPathElement;
  private trunk: SVGPathElement;
  private topTick: SVGTextElement;
  private label: SVGTextElement;
  private now: SVGLineElement;
  private cross: SVGLineElement;
  private tip: HTMLElement;
  private tipHead: HTMLElement;
  private tipRows: HTMLElement[] = [];
  private probe = -1;
  private units: UnitSystem = 'metric';

  constructor(
    private box: HTMLElement,
    private sim: DelticSim,
  ) {
    const svg = el('svg', { viewBox: `0 0 ${W} ${PORT.h}`, width: W, height: PORT.h, class: 'map-svg', tabindex: 0, role: 'img' }, box);
    svg.setAttribute(
      'aria-label',
      `Cylinder C1 through the part of the turn in which its ports are open. The exhaust opens at ${EXHAUST.open} degrees and shuts at ${EXHAUST.close}, the inlet opens at ${INLET.open} and shuts at ${INLET.close}. Below, the pressure in the cylinder and in the air trunk.`,
    );
    el('text', { x: PORT.x0, y: 11, class: 'map-label' }, svg).textContent = 'Ports uncovered, %';
    const grid = (y: number, text: string, css: string) => {
      el('line', { x1: PORT.x0, x2: PORT.x1, y1: y, y2: y, class: css }, svg);
      return Object.assign(el('text', { x: PORT.x0 - 5, y: y + 3.5, class: 'map-tick', 'text-anchor': 'end' }, svg), { textContent: text });
    };
    grid(PORT.a0, '100', 'map-grid');
    const y = (v: number) => PORT.a1 - v * (PORT.a1 - PORT.a0);
    for (const kind of ['exhaust', 'inlet'] as const) {
      const p = kind === 'exhaust' ? EXHAUST : INLET;
      let d = `M${px(p.open).toFixed(1)} ${PORT.a1}`;
      for (let a = Math.ceil(p.open); a <= p.close; a += 2) d += `L${px(a).toFixed(1)} ${y(uncovered(kind, a)).toFixed(1)}`;
      el('path', { d: `${d}L${px(p.close).toFixed(1)} ${PORT.a1}`, class: `port-area ${kind}` }, svg);
    }
    grid(PORT.a1, '0', 'map-axis');
    el('text', { x: px(EXHAUST.open) + 2, y: y(0.62), class: 'map-tick', 'text-anchor': 'middle' }, svg).textContent = 'Exhaust';
    el('text', { x: px(INLET.close) + 4, y: y(0.62), class: 'map-tick', 'text-anchor': 'middle' }, svg).textContent = 'Inlet';

    this.label = el('text', { x: PORT.x0, y: PORT.p0 - 9, class: 'map-label' }, svg);
    this.topTick = grid(PORT.p0, '', 'map-grid');
    grid(PORT.p1, '0', 'map-axis');
    // the two moments that matter: the exhaust alone at first, the inlet alone at the end
    for (const [a, b] of [
      [EXHAUST.open, INLET.open],
      [EXHAUST.close, INLET.close],
    ])
      el('rect', { x: px(a), width: px(b) - px(a), y: PORT.a0, height: PORT.p1 - PORT.a0, class: 'port-band' }, svg);
    this.trunk = el('path', { class: 'loco-ref' }, svg);
    this.pressure = el('path', { class: 'port-pressure' }, svg);
    for (const a of [120, 150, 180, 210, 240]) {
      el('line', { x1: px(a), x2: px(a), y1: PORT.p1, y2: PORT.p1 + 3, class: 'map-axis' }, svg);
      el('text', { x: px(a), y: PORT.p1 + 14, class: 'map-tick', 'text-anchor': 'middle' }, svg).textContent = `${a}°`;
    }
    this.now = el('line', { class: 'port-now', y1: PORT.a0 - 4, y2: PORT.p1, visibility: 'hidden' }, svg);
    this.cross = el('line', { class: 'map-cross', y1: PORT.a0, y2: PORT.p1, visibility: 'hidden' }, svg);
    const key = div('cycle-legend loco-key', undefined, box);
    span('map-key port-cyl', 'cylinder C1', key);
    span('map-key limit', 'air trunk', key);
    span('map-key port-marker', 'now', key);
    div('deltic-says', `For the first ${(INLET.open - EXHAUST.open).toFixed(1)}° only the exhaust is open, and the pressure falls. For the last ${(INLET.close - EXHAUST.close).toFixed(1)}° only the inlet is, and the blower fills the cylinder.`, box);

    this.tip = div('map-tip loco-tip', undefined, box);
    this.tip.hidden = true;
    this.tipHead = div('map-tip-head', undefined, this.tip);
    for (const name of ['of the exhaust ports', 'of the inlet ports', 'in the cylinder', 'in the air trunk']) {
      const row = div('map-tip-row', undefined, this.tip);
      const value = document.createElement('b');
      const text = document.createElement('span');
      text.textContent = name;
      row.append(value, text);
      this.tipRows.push(value);
    }
    svg.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      const x = clamp(((e.clientX - r.left) / r.width) * W, PORT.x0, PORT.x1);
      this.probe = PORT.from + ((x - PORT.x0) / (PORT.x1 - PORT.x0)) * (PORT.to - PORT.from);
      this.drawProbe();
    });
    const leave = (force: boolean) => {
      if (!force && document.activeElement === svg) return;
      this.probe = -1;
      this.drawProbe();
    };
    svg.addEventListener('pointerleave', () => leave(false));
    svg.addEventListener('blur', () => leave(true));
    svg.addEventListener('focus', () => {
      if (this.probe < 0) this.probe = 180;
      this.drawProbe();
    });
    svg.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? -2 : e.key === 'ArrowRight' ? 2 : 0;
      if (!step) return;
      e.preventDefault();
      this.probe = clamp((this.probe < 0 ? 180 : this.probe) + step, PORT.from, PORT.to);
      this.drawProbe();
    });
  }

  /** Above the air outside, Pa, as recorded over the last turn. */
  private over(bin: number): number {
    const p = this.sim.cyl[SHOWN].trP[clamp(bin, 0, BINS - 1)];
    return p > 0 ? p - this.sim.amb.p : 0;
  }

  private drawProbe(): void {
    const a = this.probe;
    const shown = a >= 0;
    this.cross.setAttribute('visibility', shown ? 'visible' : 'hidden');
    this.tip.hidden = !shown;
    if (!shown) return;
    const x = px(a);
    this.cross.setAttribute('x1', x.toFixed(1));
    this.cross.setAttribute('x2', x.toFixed(1));
    setText(this.tipHead, `${a.toFixed(0)}° after the smallest volume`);
    setText(this.tipRows[0], `${(uncovered('exhaust', a) * 100).toFixed(0)} %`);
    setText(this.tipRows[1], `${(uncovered('inlet', a) * 100).toFixed(0)} %`);
    setText(this.tipRows[2], formatValue(this.over(Math.floor((a / 360) * BINS)), 'pressure', this.units, 2));
    setText(this.tipRows[3], formatValue(this.sim.pChest - this.sim.amb.p, 'pressure', this.units, 2));
    const left = x > W * 0.5;
    this.tip.style.left = left ? '' : `${x + 10}px`;
    this.tip.style.right = left ? `${W - x + 10}px` : '';
  }

  update(units: UnitSystem, viewTheta: number): void {
    if (this.box.hidden) return;
    const imperial = units === 'imperial';
    const top = imperial ? 10 * PSI : 0.6 * BAR;
    if (this.units !== units || !this.label.textContent) {
      this.units = units;
      this.label.textContent = `Pressure above the air outside, ${imperial ? 'psi' : 'bar'}`;
      this.topTick.textContent = imperial ? '10' : '0.6';
    }
    const y = (p: number) => (PORT.p1 - clamp(p / top, -0.06, 1) * (PORT.p1 - PORT.p0)).toFixed(1);
    const turning = Math.abs(this.sim.omega) > 1.5;
    let d = '';
    for (let b = FIRST_BIN; b <= LAST_BIN; b++) d += `${d ? 'L' : 'M'}${px(binDeg(b)).toFixed(1)} ${y(turning ? this.over(b) : 0)}`;
    this.pressure.setAttribute('d', d);
    const trunk = y(this.sim.pChest - this.sim.amb.p);
    this.trunk.setAttribute('d', `M${PORT.x0} ${trunk}L${PORT.x1} ${trunk}`);
    const a = cycleAngleDeg(viewTheta, SHOWN);
    const seen = a >= PORT.from && a <= PORT.to;
    this.now.setAttribute('visibility', seen ? 'visible' : 'hidden');
    if (seen) {
      this.now.setAttribute('x1', px(a).toFixed(1));
      this.now.setAttribute('x2', px(a).toFixed(1));
    }
    if (this.probe >= 0) this.drawProbe();
  }
}

// ───────────────────────────── all of it ─────────────────────────────

interface Meter {
  row: HTMLElement;
  fill: HTMLElement;
  tick: HTMLElement | null;
  value: HTMLElement;
}

const rpmOf = (s: DelticSim) => Math.abs(s.omega) * 9.5493;
const boostOf = (s: DelticSim) => Math.max(0, s.pChest - s.amb.p);

export class DelticHud {
  readonly element: HTMLElement;
  private strip: Strip;
  private meters: Record<string, Meter> = {};
  private folds: { button: HTMLButtonElement; box: HTMLElement }[] = [];
  private triangle: Triangle;
  private ports: PortChart;
  private record: RecordChart<DelticSim>;
  private fit: HudFit;

  constructor(private sim: DelticSim) {
    const root = (this.element = div('cycle-hud loco-hud deltic-hud'));
    this.fit = new HudFit(root, ['hud-tight', 'deltic-only'], 40);
    this.strip = new Strip(root, sim);

    const meters = div('loco-meters', undefined, root);
    const meter = (id: string, label: string, hint: string, mark: boolean) => {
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
      this.meters[id] = { row, fill, tick, value: span('loco-meter-value', undefined, row) };
    };
    meter('speed', 'Speed', 'Engine speed. The mark is the speed the handle asks for: the governor moves the fuel racks until the two agree.', true);
    meter('rack', 'Fuel racks', 'How much fuel each injection gets. It is the only thing the governor can change.', false);
    meter('boost', 'Scavenge', 'Pressure of the air behind the blower, above the air outside. The blower is geared to the crankshafts, so this follows the speed at once.', false);
    meter('oil', 'Drum oil', `Lubricating oil lying in the exhaust collector drum. It gathers at idle and leaves as smoke. The mark is at ${FIRE_OIL} litres: from there on it can catch fire.`, true);
    meter('train', 'Train', 'Speed of the train. The mark is at a hundred miles an hour.', true);

    const fold = (text: string, title: string): HTMLElement => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'gas-toggle';
      button.textContent = text;
      button.title = title;
      root.append(button);
      const box = div('gas-map', undefined, root);
      const entry = { button, box };
      button.addEventListener('click', () => this.open(box.hidden ? entry : null));
      this.folds.push(entry);
      return box;
    };
    this.triangle = new Triangle(fold('Why one crank turns back', 'The triangle with its three crankshafts, moving with the engine, and what would come of turning them all the same way.'), sim);
    this.ports = new PortChart(fold('Port timing', 'When the exhaust and the inlet ports of a cylinder are open, and what the pressure in it does meanwhile.'), sim);
    this.record = new RecordChart(
      fold('The last 40 seconds', 'Speed, fuel racks, scavenge pressure and generator output over the last forty seconds. Move the handle and watch the order in which they answer.'),
      sim,
      [
        { label: () => 'Engine speed, rpm', top: () => 1800, topText: () => '1800', value: rpmOf, ref: (s) => (s.speedRef > 0 ? s.speedRef : NaN), refName: 'asked for', format: (v) => `${Math.round(v)} rpm` },
        { label: () => 'Fuel racks, %', top: () => 1, topText: () => '100', value: (s) => s.rack, format: (v) => `${(v * 100).toFixed(0)} %` },
        {
          label: (u) => `Scavenge pressure, ${u === 'imperial' ? 'psi' : 'bar'}`,
          top: (u) => (u === 'imperial' ? 5 * PSI : 0.4 * BAR),
          topText: (u) => (u === 'imperial' ? '5' : '0.4'),
          value: boostOf,
          format: (v, u) => formatValue(v, 'pressure', u, 2),
        },
        {
          label: (u) => `Generator output, ${u === 'imperial' ? 'hp' : 'kW'}`,
          top: (u) => (u === 'imperial' ? 1700 * HP : 1.25e6),
          topText: (u) => (u === 'imperial' ? '1700' : '1250'),
          value: (s) => s.loadPower,
          format: (v, u) => formatValue(v, 'power', u),
        },
      ],
      'Engine speed, fuel racks, scavenge pressure and generator output over the last forty seconds, each on its own scale, with the speed asked for as a dashed line',
    );
    // one is open from the start only where the window leaves room for it beside the engine
    this.open(window.innerWidth >= 1800 && window.innerHeight >= 1000 ? this.folds[0] : null);
  }

  /** Unfold one of the displays and fold the others. */
  private open(entry: { box: HTMLElement } | null): void {
    for (const f of this.folds) {
      f.box.hidden = f !== entry;
      f.button.setAttribute('aria-expanded', String(f === entry));
    }
  }

  /**
   * @param viewTheta the crank angle being shown, rad
   * @param bins the trace bin of each cylinder at that angle
   */
  update(units: UnitSystem, viewTheta: number, bins: number[]): void {
    const { sim } = this;
    const unfolded = this.folds.findIndex((f) => !f.box.hidden);
    this.fit.update(unfolded >= 0, unfolded);
    this.strip.update(units, viewTheta, bins);

    const set = (id: string, fill: number, tick: number, text: string) => {
      const m = this.meters[id];
      m.fill.style.width = `${(clamp01(fill) * 100).toFixed(1)}%`;
      if (m.tick) {
        m.tick.hidden = !(tick >= 0);
        if (tick >= 0) m.tick.style.left = `${(clamp01(tick) * 100).toFixed(1)}%`;
      }
      setText(m.value, text);
    };
    const top = OVERSPEED_RPM + 75;
    set('speed', rpmOf(sim) / top, sim.speedRef > 0 ? sim.speedRef / top : -1, `${Math.round(rpmOf(sim))} rpm`);
    set('rack', sim.rack, -1, `${(sim.rack * 100).toFixed(0)} %`);
    set('boost', boostOf(sim) / (0.35 * BAR), -1, formatValue(boostOf(sim), 'pressure', units, 2));
    set('oil', sim.drumOil / 8, FIRE_OIL / 8, formatValue(sim.drumOil, 'volume', units, 1));
    const onTrain = (sim.outputs.onTrain ?? 0) > 0.5;
    this.meters.train.row.hidden = !onTrain;
    if (onTrain) set('train', sim.v / (1.12 * LINE_SPEED), 1 / 1.12, formatValue(sim.v, 'landSpeed', units, 0));

    this.record.record();
    if (unfolded === 0) this.triangle.update(units, viewTheta);
    else if (unfolded === 1) this.ports.update(units, viewTheta);
    else if (unfolded === 2) this.record.draw(units);
  }
}
