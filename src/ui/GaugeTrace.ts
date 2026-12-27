import type { GaugeRecord } from '../core/GaugeRecord';
import { clamp } from '../core/mathx';
import type { GaugeSpec, UnitSystem } from '../core/types';
import { convert, formatNumber, formatValue } from '../core/units';
import { h, icon, ICONS, setText, toggleClass } from './dom';
import { niceStep } from './scale';

/**
 * How a gauge has moved: a line over the last minutes, opened under the gauge
 * when that is clicked. All the traces that are open share one stretch of time
 * and one crosshair, so that what happened at the same moment lines up.
 */

const SVG = 'http://www.w3.org/2000/svg';
const HEIGHT = 96;
const TOP = 7;
const BOTTOM = 76;
const LEFT = 42;
const RIGHT = 8;
/** the least the scale of a trace covers, as a share of the gauge's own: a needle that hardly moves is drawn as one */
const LEAST = 0.2;
/** up to this many needles have a colour each; more are drawn in grey, with the one that stands apart picked out */
const COLOURS = 3;
/** how far a needle has to stand from the middle of the others to be picked out, as a share of the gauge's scale */
const APART = 0.06;
/** the shortest stretch of time shown, s: a record younger than the stretch asked for fills the plot as it is */
const YOUNGEST = 30;
/** steps of the time axis, s */
const TIME_STEPS = [5, 10, 20, 30, 60, 120, 300, 600];

/** What the traces have in common. */
export interface TraceView {
  record: GaugeRecord;
  units: UnitSystem;
  /** the stretch of time shown, s */
  span: number;
  /** where the crosshair stands, seconds ago, or -1 */
  probe: number;
  /** a moment to mark, in simulated time, and its name */
  mark: { time: number; label: string } | null;
}

/** The stretch of time shown: what was asked for, or the whole record while that is shorter. */
export function stretch(view: TraceView): number {
  return Math.min(view.span, Math.max(YOUNGEST, view.record.age));
}

/** "45 s", "2 min", "1 min 20 s". */
export function duration(seconds: number): string {
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  if (!m) return `${s} s`;
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}

export class GaugeTrace {
  readonly el: HTMLElement;
  private readonly keys: string[];
  private readonly svg = document.createElementNS(SVG, 'svg');
  private readonly frame = document.createElementNS(SVG, 'g');
  private readonly lines: SVGPathElement[];
  private readonly dots: SVGCircleElement[];
  private readonly cross: SVGLineElement;
  private readonly when = h('span', { class: 'trace-when' });
  private readonly figures = h('div', { class: 'trace-figures' });
  private readonly rows: { el: HTMLElement; key: HTMLElement; value: HTMLElement; name: HTMLElement }[];
  /** the needle picked out of many, or -1 */
  private odd = -1;
  private width = 300;

  /**
   * @param onProbe told where the crosshair is moved to, in seconds ago, or -1
   * @param span tells the stretch of time shown at the moment
   */
  constructor(
    readonly spec: GaugeSpec,
    onProbe: (ago: number) => void,
    onClose: () => void,
    private span: () => number,
  ) {
    this.keys = typeof spec.source === 'string' ? [spec.source] : spec.source;
    const many = this.keys.length > COLOURS;
    this.svg.classList.add('trace-svg');
    this.svg.setAttribute('role', 'img');
    this.svg.setAttribute('tabindex', '0');
    this.svg.setAttribute('height', String(HEIGHT));
    this.svg.append(this.frame);
    this.cross = this.shape('line', { class: 'map-cross', y1: TOP, y2: BOTTOM, visibility: 'hidden' });
    this.lines = this.keys.map((_, k) => this.shape('path', { class: `trace-line ${many ? 'many' : `s${k + 1}`}` }));
    this.dots = this.keys.map((_, k) => this.shape('circle', { class: `trace-dot ${many ? 'many' : `s${k + 1}`}`, r: 4 }));

    // of many needles only the odd one and the range of the others are written out
    this.rows = Array.from({ length: many ? 2 : this.keys.length }, (_, k) => {
      const key = h('i', { class: many ? (k ? 'many' : 's1') : `s${k + 1}` });
      const value = h('b');
      const name = h('span');
      const el = h('div', { class: 'trace-figure' }, this.keys.length > 1 ? key : null, value, name);
      this.figures.append(el);
      return { el, key, value, name };
    });

    const close = h('button', { class: 'trace-close', title: 'Close', attrs: { type: 'button', 'aria-label': `Close the record of ${spec.label}` }, on: { click: onClose } }, icon(ICONS.close, 12));
    this.el = h(
      'div',
      { class: 'trace' },
      h('div', { class: 'trace-head' }, h('span', { class: 'trace-name', text: spec.label }), this.when, close),
      this.figures,
      this.svg,
      spec.note ? h('p', { class: 'trace-note', text: spec.note }) : null,
    );

    this.svg.addEventListener('pointermove', (e) => {
      const r = this.svg.getBoundingClientRect();
      const x = clamp(e.clientX - r.left, LEFT, this.width - RIGHT);
      onProbe(((this.width - RIGHT - x) / (this.width - RIGHT - LEFT)) * this.span());
    });
    this.svg.addEventListener('pointerleave', () => onProbe(-1));
    this.svg.addEventListener('blur', () => onProbe(-1));
    this.svg.addEventListener('keydown', (e) => {
      const by = e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowRight' ? -1 : 0;
      if (!by) return;
      e.preventDefault();
      onProbe(clamp((this.probe < 0 ? 0 : this.probe) + (by * this.span()) / 60, 0, this.span()));
    });
  }

  private probe = -1;

  private shape<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent: SVGElement = this.svg): SVGElementTagNameMap[K] {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    parent.append(el);
    return el;
  }

  draw(view: TraceView): void {
    const { record, units } = view;
    const span = stretch(view);
    this.probe = view.probe;
    this.width = this.svg.clientWidth || this.width;
    const { spec } = this;
    const x1 = this.width - RIGHT;
    const now = record.now;
    const from = now - span;
    const x = (t: number) => LEFT + clamp((t - from) / span, 0, 1) * (x1 - LEFT);

    // the scale: what the line needs, on round numbers in the units shown
    let lo = Infinity;
    let hi = -Infinity;
    for (const key of this.keys) {
      record.each(key, from, (_, v) => {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      });
    }
    if (!(hi >= lo)) lo = hi = spec.min;
    const full = spec.max - spec.min;
    const short = full * LEAST - (hi - lo);
    if (short > 0) {
      // room on both sides, but not below the foot of the gauge
      const base = lo >= spec.min ? Math.max(spec.min, lo - short / 2) : lo - short / 2;
      hi = Math.max(hi, base + full * LEAST);
      lo = base;
    }
    const shown = (v: number) => convert(v, spec.quantity, units);
    const step = niceStep((shown(hi) - shown(lo)) / 2.5);
    // a line that passes a round number by a hair does not need another step for it
    const first = Math.floor(shown(lo) / step + 0.06);
    const last = Math.max(first + 1, Math.ceil(shown(hi) / step - 0.06));
    const y = (u: number) => BOTTOM - ((u - first * step) / ((last - first) * step)) * (BOTTOM - TOP);
    const yOf = (v: number) => y(shown(v));

    this.frame.replaceChildren();
    const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
    for (let k = first; k <= last; k++) {
      const at = y(k * step);
      this.shape('line', { x1: LEFT, x2: x1, y1: at, y2: at, class: k === first ? 'map-axis' : 'map-grid' }, this.frame);
      // with more than four steps, every other one is written
      if (last - first > 4 && k % 2) continue;
      this.shape('text', { x: LEFT - 9, y: at + 3.5, class: 'map-tick', 'text-anchor': 'end' }, this.frame).textContent = (k * step).toLocaleString('en', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
    }
    // where it is well and where it is not, as beside the bars
    for (const r of spec.ranges ?? []) {
      const top = clamp(yOf(r.to), TOP, BOTTOM);
      const bottom = clamp(yOf(r.from), TOP, BOTTOM);
      if (bottom - top > 1) this.shape('rect', { x: LEFT - 5, y: top, width: 3, height: bottom - top - 0.5, rx: 1, class: `trace-band ${r.status}` }, this.frame);
    }
    if (spec.redline !== undefined && yOf(spec.redline) > TOP && yOf(spec.redline) < BOTTOM) {
      const at = yOf(spec.redline);
      this.shape('line', { x1: LEFT, x2: x1, y1: at, y2: at, class: 'trace-limit' }, this.frame);
      this.shape('text', { x: LEFT + 4, y: at - 3, class: 'map-tick' }, this.frame).textContent = `limit ${formatNumber(spec.redline, spec.quantity, units, spec.decimals)}`;
    }
    // as many times as there is room to write, and the last of them "now"
    const pitch = TIME_STEPS.find((t) => (t / span) * (x1 - LEFT) >= (t % 60 && span > 60 ? 68 : 46)) ?? span;
    for (let ago = 0; ago <= span + 0.01; ago += pitch) {
      const at = x(now - ago);
      this.shape('line', { x1: at, x2: at, y1: BOTTOM, y2: BOTTOM + 3, class: 'map-axis' }, this.frame);
      this.shape('text', { x: at, y: BOTTOM + 14, class: 'map-tick', 'text-anchor': ago ? 'middle' : 'end' }, this.frame).textContent = ago ? duration(ago) : 'now';
    }
    const { mark } = view;
    if (mark && mark.time > from && mark.time <= now) {
      const at = x(mark.time);
      const right = at > this.width / 2;
      this.shape('line', { x1: at, x2: at, y1: TOP, y2: BOTTOM, class: 'trace-mark' }, this.frame);
      this.shape('text', { x: at + (right ? -4 : 4), y: TOP + 9, class: 'map-label', 'text-anchor': right ? 'end' : 'start' }, this.frame).textContent = mark.label;
    }

    this.keys.forEach((key, j) => {
      this.lines[j].setAttribute('d', this.path(record, key, from, x, yOf));
      const v = record.valueAt(key, now);
      const dot = this.dots[j];
      dot.setAttribute('visibility', Number.isFinite(v) ? 'visible' : 'hidden');
      if (Number.isFinite(v)) {
        dot.setAttribute('cx', x1.toFixed(1));
        dot.setAttribute('cy', yOf(v).toFixed(1));
      }
    });

    const ago = view.probe >= 0 ? Math.min(view.probe, span) : -1;
    this.cross.setAttribute('visibility', ago >= 0 ? 'visible' : 'hidden');
    if (ago >= 0) {
      this.cross.setAttribute('x1', x(now - ago).toFixed(1));
      this.cross.setAttribute('x2', x(now - ago).toFixed(1));
    }
    this.write(view, ago);
    this.svg.setAttribute('aria-label', `${spec.label} over the last ${duration(Math.round(span / 10) * 10)}. The arrow keys move the crosshair.`);
  }

  /** The line of one needle: for every pixel across, the least and the most it showed there, so that no peak is lost. */
  private path(record: GaugeRecord, key: string, from: number, x: (t: number) => number, y: (v: number) => number): string {
    let d = '';
    let column = -1;
    let lo = 0;
    let hi = 0;
    let end = 0;
    const flush = () => {
      if (column < 0) return;
      // up or down first, whichever leaves the pen where the next column starts from
      const pair = end === lo ? [hi, lo] : [lo, hi];
      for (const v of lo === hi ? [lo] : pair) d += `${d ? 'L' : 'M'}${column} ${y(v).toFixed(1)}`;
    };
    record.each(key, from, (t, v) => {
      const at = Math.round(x(t));
      if (at !== column) {
        flush();
        column = at;
        lo = hi = v;
      } else {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      end = v;
    });
    flush();
    return d;
  }

  /** The figures over the plot: at the crosshair, or now. */
  private write(view: TraceView, ago: number): void {
    const { spec, keys } = this;
    const { record, units } = view;
    const at = record.now - Math.max(0, ago);
    setText(this.when, ago < 1 ? 'now' : `${duration(ago)} ago`);
    const values = keys.map((key) => record.valueAt(key, at));
    const text = (v: number) => (Number.isFinite(v) ? formatValue(v, spec.quantity, units, spec.decimals) : 'no record');
    const names = spec.barLabels ?? keys.map((_, k) => String(k + 1));
    if (keys.length <= COLOURS) {
      this.rows.forEach((r, k) => {
        setText(r.value, text(values[k]));
        setText(r.name, keys.length > 1 ? names[k] : '');
      });
      return;
    }
    this.pick(values);
    this.lines.forEach((line, k) => {
      toggleClass(line, 'odd', k === this.odd);
      toggleClass(this.dots[k], 'odd', k === this.odd);
      if (k === this.odd && line.nextSibling !== this.dots[0]) this.svg.insertBefore(line, this.dots[0]);
    });
    const others = values.filter((v, k) => k !== this.odd && Number.isFinite(v));
    const [odd, rest] = this.rows;
    odd.el.hidden = this.odd < 0;
    if (this.odd >= 0) {
      setText(odd.value, text(values[this.odd]));
      setText(odd.name, names[this.odd]);
    }
    const lo = formatNumber(Math.min(...others), spec.quantity, units, spec.decimals);
    const hi = text(Math.max(...others));
    setText(rest.value, others.length ? `${lo} to ${hi}` : 'no record');
    setText(rest.name, this.odd < 0 ? `all ${keys.length}` : 'the others');
  }

  /** Which of many needles stands apart from the rest. The one picked keeps its place until another is clearly further out. */
  private pick(values: number[]): void {
    const known = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!known.length) {
      this.odd = -1;
      return;
    }
    const middle = known[known.length >> 1];
    const off = values.map((v) => (Number.isFinite(v) ? Math.abs(v - middle) / (this.spec.max - this.spec.min) : 0));
    const most = off.indexOf(Math.max(...off));
    if (this.odd < 0 ? off[most] > APART : off[most] > 1.25 * off[this.odd]) this.odd = most;
    if (this.odd >= 0 && off[this.odd] < APART / 2) this.odd = -1;
  }
}
