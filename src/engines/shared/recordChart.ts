import { clamp } from '../../core/mathx';
import type { UnitSystem } from '../../core/types';
import { div, el, span } from './hudDom';

/**
 * What has happened over the last forty seconds: a few quantities, each in a
 * panel of its own, one above the other on one scale of time. It is where the
 * order of events after a change can be read. A crosshair, moved with the
 * pointer or the arrow keys, reads all of them off at one moment.
 */

export interface RecordTrace<S> {
  label: (u: UnitSystem) => string;
  /** top of the scale, in the simulation's unit */
  top: (u: UnitSystem) => number;
  /** the figure at the top of the scale */
  topText: (u: UnitSystem) => string;
  value: (s: S) => number;
  /** what the value is held to or asked to reach, drawn dashed */
  ref?: (s: S) => number;
  refName?: string;
  format: (v: number, u: UnitSystem) => string;
}

const W = 288;
const PANEL = { label: 10, top: 16, height: 30, pitch: 54 };
const PLOT = { x0: 34, x1: W - 8 };
const SPAN = 40;
const N = 200;
const STEP = SPAN / N;
const sx = (ago: number) => PLOT.x1 - (clamp(ago, 0, SPAN) / SPAN) * (PLOT.x1 - PLOT.x0);

export class RecordChart<S extends { time: number }> {
  private lines: SVGPathElement[] = [];
  private refs: (SVGPathElement | null)[] = [];
  private labels: SVGTextElement[] = [];
  private topTicks: SVGTextElement[] = [];
  private cross: SVGLineElement;
  private tip: HTMLElement;
  private tipHead: HTMLElement;
  private tipValue: HTMLElement[] = [];
  private tipName: HTMLElement[] = [];
  private units: UnitSystem | null = null;
  /** how long ago the crosshair stands, s, or -1 when it is not shown */
  private probe = -1;

  // the record, oldest first from `head`
  private values: Float32Array[];
  private refValues: Float32Array[];
  private head = 0;
  private filled = 0;
  private last = -1;

  /**
   * @param box the element to put the chart in
   * @param about what it shows, for those who cannot see it
   * @param held what the dashed lines stand for, in the key
   */
  constructor(
    private box: HTMLElement,
    private sim: S,
    private traces: RecordTrace<S>[],
    about: string,
    held = 'asked for',
  ) {
    this.values = traces.map(() => new Float32Array(N));
    this.refValues = traces.map(() => new Float32Array(N));
    const axisY = PANEL.pitch * (traces.length - 1) + PANEL.top + PANEL.height;
    const height = axisY + 18;
    const svg = el('svg', { viewBox: `0 0 ${W} ${height}`, width: W, height, class: 'map-svg', tabindex: 0, role: 'img' });
    svg.setAttribute('aria-label', about);
    box.append(svg);

    traces.forEach((t, k) => {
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
      el('line', { x1: sx(ago), x2: sx(ago), y1: axisY, y2: axisY + 3, class: 'map-axis' }, svg);
      el('text', { x: sx(ago), y: axisY + 14, class: 'map-tick', 'text-anchor': ago === 0 ? 'end' : ago === 40 ? 'start' : 'middle' }, svg).textContent = ago === 0 ? 'now' : ago === SPAN ? `${ago} s ago` : `${ago} s`;
    }
    this.cross = el('line', { class: 'map-cross', y1: PANEL.top, y2: axisY, visibility: 'hidden' }, svg);
    if (traces.some((t) => t.ref)) {
      const key = div('cycle-legend loco-key', undefined, box);
      span('map-key steady', 'as measured', key);
      span('map-key limit', held, key);
    }

    // read-out under the pointer: all of them at that moment
    this.tip = div('map-tip loco-tip', undefined, box);
    this.tip.hidden = true;
    this.tipHead = div('map-tip-head', undefined, this.tip);
    for (let k = 0; k < traces.length; k++) {
      const row = div('map-tip-row', undefined, this.tip);
      const value = document.createElement('b');
      const label = document.createElement('span');
      row.append(value, label);
      this.tipValue.push(value);
      this.tipName.push(label);
    }

    svg.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * W;
      this.setProbe(((PLOT.x1 - clamp(x, PLOT.x0, PLOT.x1)) / (PLOT.x1 - PLOT.x0)) * SPAN);
    });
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
    this.traces.forEach((t, k) => {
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

  /** Take down the present values. Call often, whether or not the chart is unfolded. */
  record(): void {
    const { sim } = this;
    // a reset puts the clock back: start the record afresh
    if (sim.time < this.last) {
      this.filled = 0;
      this.head = 0;
      this.last = -1;
    }
    if (this.last >= 0 && sim.time - this.last < STEP) return;
    // after a long jump (fast forward) one sample stands for the gap
    this.last = this.last < 0 || sim.time - this.last > 4 * STEP ? sim.time : this.last + STEP;
    this.traces.forEach((t, k) => {
      this.values[k][this.head] = t.value(sim);
      this.refValues[k][this.head] = t.ref ? t.ref(sim) : NaN;
    });
    this.head = (this.head + 1) % N;
    if (this.filled < N) this.filled++;
  }

  draw(units: UnitSystem): void {
    if (this.box.hidden) return;
    if (this.units !== units) {
      this.units = units;
      this.traces.forEach((t, k) => {
        this.labels[k].textContent = t.label(units);
        this.topTicks[k].textContent = t.topText(units);
      });
    }
    const dx = (PLOT.x1 - PLOT.x0) / (N - 1);
    this.traces.forEach((t, k) => {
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
