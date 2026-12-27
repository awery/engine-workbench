import { GaugeRecord } from '../core/GaugeRecord';
import type { AnnunciatorSpec, EngineDefinition, EngineSim, GaugeRange, GaugeSpec, RangeStatus, UnitSystem } from '../core/types';
import { convert, formatNumber, unitOf } from '../core/units';
import { coarsePointer, h, icon, ICONS, setText, toggleClass } from './dom';
import { GaugeTrace, stretch, type TraceView } from './GaugeTrace';
import { niceTicks, tickLabel } from './scale';

const SVG = 'http://www.w3.org/2000/svg';

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

interface GaugeWidget {
  el: HTMLElement;
  update(sim: EngineSim, units: UnitSystem): void;
  /** redraw whatever depends on the unit system */
  setUnits(units: UnitSystem): void;
}

function statusOf(value: number, ranges: GaugeRange[] | undefined): RangeStatus | null {
  if (!ranges) return null;
  for (const r of ranges) if (value >= r.from && value <= r.to) return r.status;
  return null;
}

// ───────────────────────────────── dial ─────────────────────────────────

const SWEEP_FROM = -120; // degrees from straight up, anticlockwise end
const SWEEP_TO = 120;

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)];
}

function arcPath(cx: number, cy: number, r: number, from: number, to: number): string {
  const [x0, y0] = polar(cx, cy, r, from);
  const [x1, y1] = polar(cx, cy, r, to);
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function dial(spec: GaugeSpec): GaugeWidget {
  const large = spec.size === 'large';
  const W = 120;
  const H = large ? 104 : 112;
  const cx = 60;
  const cy = 60;
  const R = 46;
  const key = spec.source as string;
  const frac = (v: number) => Math.min(1, Math.max(0, (v - spec.min) / (spec.max - spec.min)));
  const angle = (v: number) => SWEEP_FROM + (SWEEP_TO - SWEEP_FROM) * frac(v);

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'dial-svg', role: 'img' });
  root.append(svg('path', { d: arcPath(cx, cy, R, SWEEP_FROM, SWEEP_TO), class: 'dial-track' }));
  for (const r of spec.ranges ?? []) {
    // a small gap separates neighbouring bands
    const a0 = angle(r.from) + 0.8;
    const a1 = angle(r.to) - 0.8;
    if (a1 > a0) root.append(svg('path', { d: arcPath(cx, cy, R, a0, a1), class: `dial-range ${r.status}` }));
  }
  const ticks = svg('g', { class: 'dial-ticks' });
  root.append(ticks);
  if (spec.redline !== undefined) {
    const a = angle(spec.redline);
    const [x0, y0] = polar(cx, cy, R - 6, a);
    const [x1, y1] = polar(cx, cy, R + 5, a);
    root.append(svg('line', { x1: x0, y1: y0, x2: x1, y2: y1, class: 'dial-redline' }));
  }
  const needle = svg('g', { class: 'dial-needle' });
  needle.append(svg('line', { x1: cx, y1: cy + 7, x2: cx, y2: cy - R + 9 }), svg('circle', { cx, cy, r: 3.6 }));
  root.append(needle);
  const number = svg('text', { x: cx, y: cy + (large ? 29 : 33), class: 'dial-number' });
  const unit = svg('text', { x: cx, y: cy + (large ? 40 : 47), class: 'dial-unit' });
  root.append(number, unit);

  const el = h('div', { class: `gauge dial ${large ? 'large' : 'small'}`, title: spec.note ?? '' }, h('div', { class: 'gauge-label', text: spec.label }));
  el.append(root);

  let lastText = '';
  let lastAngle = NaN;
  return {
    el,
    setUnits(units) {
      ticks.replaceChildren();
      const lo = convert(spec.min, spec.quantity, units);
      const hi = convert(spec.max, spec.quantity, units);
      for (const t of niceTicks(lo, hi, 4)) {
        const a = SWEEP_FROM + ((SWEEP_TO - SWEEP_FROM) * (t - lo)) / (hi - lo);
        const [x0, y0] = polar(cx, cy, R - 4.5, a);
        const [x1, y1] = polar(cx, cy, R - 9, a);
        ticks.append(svg('line', { x1: x0, y1: y0, x2: x1, y2: y1 }));
        const [tx, ty] = polar(cx, cy, R - 16, a);
        const label = svg('text', { x: tx, y: ty + 2.6 });
        label.textContent = tickLabel(t);
        ticks.append(label);
      }
      unit.textContent = unitOf(spec.quantity, units);
      root.setAttribute('aria-label', spec.label);
      lastText = '';
    },
    update(sim, units) {
      const v = sim.outputs[key] ?? 0;
      const a = angle(v);
      if (!(Math.abs(a - lastAngle) < 0.05)) {
        lastAngle = a;
        needle.setAttribute('transform', `rotate(${a.toFixed(2)} ${cx} ${cy})`);
      }
      const text = formatNumber(v, spec.quantity, units, spec.decimals);
      if (text !== lastText) {
        lastText = text;
        number.textContent = text;
      }
    },
  };
}

// ───────────────────────────────── bars ─────────────────────────────────

function bars(spec: GaugeSpec): GaugeWidget {
  const keys = spec.source as string[];
  const frac = (v: number) => Math.min(1, Math.max(0, (v - spec.min) / (spec.max - spec.min)));
  const unit = h('span', { class: 'gauge-unit' });
  const plot = h('div', { class: 'bars-plot' });
  // the allowed ranges as a strip beside the bars
  if (spec.ranges?.length) {
    const scale = h('div', { class: 'bars-scale' });
    for (const r of spec.ranges) {
      scale.append(h('i', { class: `bars-band ${r.status}`, style: { bottom: `${(frac(r.from) * 100).toFixed(1)}%`, height: `calc(${((frac(r.to) - frac(r.from)) * 100).toFixed(1)}% - 1px)` } }));
    }
    plot.append(scale);
  }
  const cols: { fill: HTMLElement; value: HTMLElement; col: HTMLElement }[] = [];
  keys.forEach((_, k) => {
    const fill = h('i', { class: 'bar-fill' });
    const value = h('span', { class: 'bar-value' });
    const track = h('div', { class: 'bar-track' }, fill);
    if (spec.redline !== undefined) track.append(h('i', { class: 'bar-redline', style: { bottom: `${(frac(spec.redline) * 100).toFixed(1)}%` } }));
    const col = h('div', { class: 'bar-col' }, track, value, h('span', { class: 'bar-name', text: spec.barLabels?.[k] ?? String(k + 1) }));
    cols.push({ fill, value, col });
    plot.append(col);
  });
  const el = h('div', { class: 'gauge bars', title: spec.note ?? '' }, h('div', { class: 'gauge-label' }, h('span', { text: spec.label }), unit), plot);
  return {
    el,
    setUnits(units) {
      setText(unit, unitOf(spec.quantity, units));
    },
    update(sim, units) {
      keys.forEach((key, k) => {
        const v = sim.outputs[key] ?? 0;
        const c = cols[k];
        c.fill.style.height = `${(frac(v) * 100).toFixed(1)}%`;
        setText(c.value, formatNumber(v, spec.quantity, units, spec.decimals));
        const status = statusOf(v, spec.ranges);
        toggleClass(c.col, 'is-warning', status === 'warning');
        toggleClass(c.col, 'is-critical', status === 'critical');
      });
    },
  };
}

// ──────────────────────────────── readout ───────────────────────────────

function readout(spec: GaugeSpec): GaugeWidget {
  const key = spec.source as string;
  const number = h('span', { class: 'readout-number' });
  const unit = h('span', { class: 'readout-unit' });
  const fill = h('i', { class: 'meter-fill' });
  // a meter only where the scale starts at zero, so its length means something
  const meter = spec.min === 0 ? h('div', { class: 'meter' }, fill) : null;
  const label = h('div', { class: 'gauge-label', text: spec.label });
  if (spec.note) label.append(h('span', { class: 'gauge-note', title: spec.note, text: 'i', attrs: { 'aria-hidden': 'true' } }));
  const el = h('div', { class: 'gauge readout', title: spec.note ?? '' }, label, h('div', { class: 'readout-value' }, number, unit), meter);
  return {
    el,
    setUnits(units) {
      setText(unit, unitOf(spec.quantity, units));
    },
    update(sim, units) {
      const v = sim.outputs[key] ?? 0;
      setText(number, formatNumber(v, spec.quantity, units, spec.decimals));
      if (meter) fill.style.width = `${(Math.min(1, Math.max(0, v / spec.max)) * 100).toFixed(1)}%`;
    },
  };
}

function makeGauge(spec: GaugeSpec): GaugeWidget {
  return spec.kind === 'dial' ? dial(spec) : spec.kind === 'bars' ? bars(spec) : readout(spec);
}

// ────────────────────────────── annunciators ────────────────────────────

const LEVEL_ICON: Record<AnnunciatorSpec['level'], string> = { alert: ICONS.alert, warn: ICONS.warn, good: ICONS.good, info: ICONS.info };

interface Lamp {
  spec: AnnunciatorSpec;
  el: HTMLElement;
  on: boolean;
}

/** The stretches of time a trace can show, s. */
const SPANS = [60, 300, 1200];

interface OpenTrace {
  trace: GaugeTrace;
  gauge: HTMLElement;
}

/**
 * The instrument panel of an engine, built from its gauge specs: the gauges
 * group by group, and a set of warning lights. A click on a gauge opens the
 * record of what it has shown.
 */
export class GaugesPanel {
  readonly el = h('div', { class: 'gauges' });
  /** the warning lights; only the lit ones show, so this can sit over the viewport */
  readonly warnings = h('div', { class: 'annunciators', attrs: { role: 'status', 'aria-label': 'Warnings' } });
  private widgets: GaugeWidget[] = [];
  private lamps: Lamp[] = [];
  private units: UnitSystem | null = null;
  private groups = h('div');
  private bar = h('div', { class: 'trace-bar' });
  private spanButtons = new Map<number, HTMLButtonElement>();
  private closeAll = h('button', { class: 'button', text: 'Close all', title: 'Close all the records', attrs: { type: 'button' }, on: { click: () => this.closeTraces() } });
  private traces = new Map<string, OpenTrace>();
  private view: TraceView = { record: new GaugeRecord([]), units: 'metric', span: SPANS[1], probe: -1, mark: null };
  private frames = 0;
  /**
   * Called with what a warning light is about when it is clicked: a mouse reads that by
   * hovering, a finger cannot.
   */
  onNote: (text: string) => void = () => {};

  constructor() {
    const spans = h('div', { class: 'segmented', attrs: { role: 'radiogroup', 'aria-label': 'How far back the records go' } });
    for (const s of SPANS) {
      const b = h('button', { class: 'segment', text: `${s / 60} min`, attrs: { type: 'button', role: 'radio' }, on: { click: () => this.setSpan(s) } });
      this.spanButtons.set(s, b);
      spans.append(b);
    }
    this.bar.append(h('span', { class: 'trace-hint', text: `${coarsePointer() ? 'Tap' : 'Click'} a gauge to see how it has moved.` }), spans, this.closeAll);
    this.el.append(this.bar, this.groups);
    this.setSpan(this.view.span);
    this.showBar();
  }

  build(def: EngineDefinition): void {
    this.closeTraces();
    this.groups.replaceChildren();
    this.view.record = new GaugeRecord((def.gauges ?? []).flatMap((g) => g.source));
    this.view.mark = null;
    this.widgets = [];
    this.lamps = [];
    this.units = null;

    this.warnings.replaceChildren();
    for (const spec of def.annunciators ?? []) {
      const el = h('div', { class: `lamp ${spec.level}`, title: spec.hint }, icon(LEVEL_ICON[spec.level], 13), h('span', { text: spec.label }));
      if (spec.hint) el.addEventListener('click', () => this.onNote(`${spec.label}: ${spec.hint}`));
      this.lamps.push({ spec, el, on: false });
      this.warnings.append(el);
    }

    for (const group of def.gaugeGroups ?? []) {
      const specs = (def.gauges ?? []).filter((g) => g.group === group.id);
      if (!specs.length) continue;
      const body = h('div', { class: 'gauge-group-body', style: { gridTemplateColumns: `repeat(${group.columns ?? 2}, minmax(0, 1fr))` } });
      for (const spec of specs) {
        const w = makeGauge(spec);
        this.openable(w.el, spec);
        this.widgets.push(w);
        body.append(w.el);
      }
      this.groups.append(h('section', { class: `gauge-group${group.label ? '' : ' continued'}` }, group.label ? h('h3', { class: 'group-title', text: group.label }) : null, body));
    }
  }

  /** Mark a moment in all the records, or nothing. */
  mark(mark: TraceView['mark']): void {
    this.view.mark = mark;
    this.drawTraces();
  }

  /** Let a click, or the enter key, open the record of a gauge and close it again. */
  private openable(gauge: HTMLElement, spec: GaugeSpec): void {
    gauge.title = `${spec.note ? `${spec.note}\n` : ''}Click to see how it has moved.`;
    for (const [k, v] of Object.entries({ role: 'button', tabindex: '0', 'aria-expanded': 'false' })) gauge.setAttribute(k, v);
    const toggle = () => (this.traces.has(spec.id) ? this.closeTrace(spec.id) : this.openTrace(gauge, spec));
    gauge.addEventListener('click', toggle);
    gauge.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      // the space bar would pause the bench as well
      e.stopPropagation();
      toggle();
    });
  }

  private openTrace(gauge: HTMLElement, spec: GaugeSpec): void {
    const probe = (ago: number) => {
      this.view.probe = ago;
      this.drawTraces();
    };
    const trace = new GaugeTrace(spec, probe, () => this.closeTrace(spec.id), () => stretch(this.view));
    gauge.after(trace.el);
    gauge.classList.add('open');
    gauge.setAttribute('aria-expanded', 'true');
    this.traces.set(spec.id, { trace, gauge });
    this.showBar();
    trace.draw(this.view);
    trace.el.scrollIntoView?.({ block: 'nearest' });
  }

  private closeTrace(id: string): void {
    const open = this.traces.get(id);
    if (!open) return;
    this.traces.delete(id);
    open.trace.el.remove();
    open.gauge.classList.remove('open');
    open.gauge.setAttribute('aria-expanded', 'false');
    this.view.probe = -1;
    this.showBar();
  }

  private closeTraces(): void {
    for (const id of [...this.traces.keys()]) this.closeTrace(id);
  }

  private setSpan(span: number): void {
    this.view.span = span;
    this.view.probe = -1;
    for (const [s, b] of this.spanButtons) {
      b.classList.toggle('on', s === span);
      b.setAttribute('aria-checked', String(s === span));
    }
    this.drawTraces();
  }

  /** The bar over the gauges says what a click does until something is open, and then how much of it to show. */
  private showBar(): void {
    toggleClass(this.bar, 'open', this.traces.size > 0);
  }

  private drawTraces(): void {
    for (const { trace } of this.traces.values()) trace.draw(this.view);
  }

  update(sim: EngineSim, units: UnitSystem): void {
    this.view.record.record(sim);
    if (units !== this.units) {
      this.units = this.view.units = units;
      for (const w of this.widgets) w.setUnits(units);
      this.drawTraces();
    }
    // a line that creeps along need not be drawn as often as a needle
    if (this.traces.size && ++this.frames % 4 === 0) this.drawTraces();
    for (const w of this.widgets) w.update(sim, units);
    for (const lamp of this.lamps) {
      const on = lamp.spec.active(sim.outputs, sim);
      if (on !== lamp.on) {
        lamp.on = on;
        lamp.el.classList.toggle('on', on);
      }
    }
  }
}
