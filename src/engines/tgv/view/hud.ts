import { DEG, clamp, clamp01 } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { css } from '../../shared/rigkit';
import { HudFit } from '../../shared/hudFit';
import { POINTS, newRecord, recordBridge, recordChopper, windingAmps } from '../circuit';
import { BRAKE, G, LINE_MAX_DC, brakeEffort, resistance, trainEffort } from '../params';
import type { TgvSim } from '../sim';
import { COLOR } from './flows';
import { amps, force, heat, power, speed, volts } from './format';

/**
 * The TGV's overlay.
 *
 * At the top, voltage and current on their way from the wire to the motors:
 * a high voltage and a small current become a low voltage and a large one.
 * Below, where the power goes; when the train brakes, what takes it.
 *
 * Two charts fold away beneath. The waveforms show one wave of the supply, 20
 * thousandths of a second: the voltage of the winding, the pieces of it that
 * the thyristors let through to the motors, and how nearly steady the coil
 * keeps the current. The other chart sets the pull that the motors can give
 * at each speed against what the train needs: where the two lines cross is
 * the fastest it can go.
 */

const SVG = 'http://www.w3.org/2000/svg';
const W = 288;
const H = 176;
const X0 = 36;
const X1 = W - 10;
/** the two panels of the waveforms: volts above, amperes below */
const VOLT = { y0: 14, y1: 88, top: 2400 };
const AMP = { y0: 104, y1: 146, top: 2100 };
const PULL = { y0: 14, y1: 142, top: 220e3, right: 320 };
const tx = (t: number) => X0 + t * (X1 - X0);
const vy = (v: number) => VOLT.y0 + (1 - (clamp(v, -VOLT.top, VOLT.top) + VOLT.top) / (2 * VOLT.top)) * (VOLT.y1 - VOLT.y0);
const ay = (a: number) => AMP.y1 - clamp01(a / AMP.top) * (AMP.y1 - AMP.y0);
const kx = (kmh: number) => X0 + clamp01(kmh / PULL.right) * (X1 - X0);
const fy = (f: number) => PULL.y1 - clamp01(f / PULL.top) * (PULL.y1 - PULL.y0);

function el<T extends keyof SVGElementTagNameMap>(tag: T, attrs: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[T] {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.append(e);
  return e;
}
function make<T extends keyof HTMLElementTagNameMap>(tag: T, className: string, text?: string, parent?: Element): HTMLElementTagNameMap[T] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  parent?.append(e);
  return e;
}
const say = (e: Element, text: string) => {
  if (e.textContent !== text) e.textContent = text;
};

interface Tip {
  box: HTMLElement;
  head: HTMLElement;
  rows: { line: HTMLElement; value: HTMLElement; label: HTMLElement }[];
}
type Chart = 'waves' | 'pull';

export class TgvHud {
  readonly element: HTMLElement;
  private rows: { swatch: HTMLElement; name: HTMLElement; a: HTMLElement; b: HTMLElement }[] = [];
  private meterTitle: HTMLElement;
  private meters: { row: HTMLElement; name: HTMLElement; fill: HTMLElement; value: HTMLElement }[] = [];
  private toggle: HTMLButtonElement;
  private box: HTMLElement;
  private picks = new Map<Chart, HTMLButtonElement>();
  private sheets = new Map<Chart, HTMLElement>();
  private chart: Chart = 'waves';
  private fit: HudFit;
  private units: UnitSystem = 'metric';

  // waveforms
  private record = newRecord();
  private supplyLine: SVGPathElement;
  private voltLine: SVGPathElement;
  private ampLine: SVGPathElement;
  private cursor: SVGLineElement;
  private waveCross: SVGLineElement;
  private waveNote: HTMLElement;
  private waveTip: Tip;
  private waveProbe = -1;

  // pull and speed
  private pullLine: SVGPathElement;
  private plainLine: SVGPathElement;
  private needLine: SVGPathElement;
  private point: SVGCircleElement;
  private pullCross: SVGLineElement;
  private pullNote: HTMLElement;
  private pullTip: Tip;
  private pullProbe = -1;
  private pullTicks: SVGTextElement[] = [];
  private speedTicks: SVGTextElement[] = [];
  private pullLabel: SVGTextElement;
  private speedLabel: SVGTextElement;
  private curves: { key: string; pull: number[]; plain: number[]; need: number[] } = { key: '', pull: [], plain: [], need: [] };

  constructor(private sim: TgvSim) {
    const root = (this.element = make('div', 'cycle-hud gas-hud loco-hud tgv-hud'));
    this.fit = new HudFit(root);
    make('div', 'cycle-title', 'Current on its way', root);
    const table = make('div', 'gas-table', undefined, root);
    for (let k = 0; k < 6; k++) {
      const row = make('div', 'gas-row', undefined, table);
      this.rows.push({ swatch: make('div', 'gas-swatch', undefined, row), name: make('div', 'gas-name', '', row), a: make('div', 'gas-num', '', row), b: make('div', 'gas-num', '', row) });
    }
    const meters = make('div', 'loco-meters', undefined, root);
    this.meterTitle = make('div', 'steam-heat-title', '', meters);
    for (let k = 0; k < 4; k++) {
      const row = make('div', 'loco-meter-row', undefined, meters);
      const name = make('span', 'loco-meter-name', '', row);
      const track = make('span', 'loco-meter', undefined, row);
      this.meters.push({ row, name, fill: make('i', 'loco-meter-fill', undefined, track), value: make('span', 'loco-meter-value', '', row) });
    }

    this.toggle = make('button', 'gas-toggle', 'Waveforms and pull', root);
    this.toggle.type = 'button';
    this.toggle.title = 'One wave of the supply and what the thyristors make of it; and the pull of the train against its speed.';
    this.toggle.addEventListener('click', () => (this.chartVisible = !this.chartVisible));
    this.box = make('div', 'gas-map', undefined, root);
    const pick = make('div', 'unit-pick', undefined, this.box);
    pick.setAttribute('role', 'group');
    pick.setAttribute('aria-label', 'Chart that is shown');
    for (const [id, name, hint] of [
      ['waves', 'Waveforms', 'One wave of the supply: 20 thousandths of a second'],
      ['pull', 'Pull and speed', 'What the motors can give at each speed, and what the train needs'],
    ] as [Chart, string, string][]) {
      const b = make('button', 'unit-btn', name, pick);
      b.type = 'button';
      b.title = hint;
      b.addEventListener('click', () => this.setChart(id));
      this.picks.set(id, b);
      this.sheets.set(id, make('div', 'tgv-sheet', undefined, this.box));
    }

    // ───────────────────────────── waveforms ─────────────────────────────
    const waves = this.sheets.get('waves')!;
    const ws = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'map-svg', tabindex: 0, role: 'img' }, waves);
    ws.setAttribute('aria-label', 'Voltage of the supply, voltage at the motors, and current of one bogie over one wave of 20 milliseconds');
    for (const v of [-2000, 0, 2000]) {
      el('line', { x1: X0, x2: X1, y1: vy(v), y2: vy(v), class: v ? 'map-grid' : 'map-axis' }, ws);
      el('text', { x: X0 - 5, y: vy(v) + 3.5, class: 'map-tick', 'text-anchor': 'end' }, ws).textContent = `${v < 0 ? '−' : ''}${Math.abs(v)}`;
    }
    for (const a of [0, 1000, 2000]) {
      el('line', { x1: X0, x2: X1, y1: ay(a), y2: ay(a), class: a ? 'map-grid' : 'map-axis' }, ws);
      el('text', { x: X0 - 5, y: ay(a) + 3.5, class: 'map-tick', 'text-anchor': 'end' }, ws).textContent = `${a}`;
    }
    el('text', { x: X0 + 2, y: VOLT.y0 - 5, class: 'map-label' }, ws).textContent = 'Volts';
    el('text', { x: X0 + 2, y: AMP.y0 - 5, class: 'map-label' }, ws).textContent = 'Amperes, one bogie';
    for (const t of [0, 5, 10, 15, 20]) {
      el('line', { x1: tx(t / 20), x2: tx(t / 20), y1: AMP.y1, y2: AMP.y1 + 3, class: 'map-axis' }, ws);
      el('text', { x: tx(t / 20), y: AMP.y1 + 14, class: 'map-tick', 'text-anchor': t === 0 ? 'start' : t === 20 ? 'end' : 'middle' }, ws).textContent = `${t}`;
    }
    el('text', { x: (X0 + X1) / 2, y: H - 3, class: 'map-tick', 'text-anchor': 'middle' }, ws).textContent = 'Milliseconds';
    this.supplyLine = el('path', { class: 'loco-ref' }, ws);
    this.voltLine = el('path', { class: 'tgv-volts' }, ws);
    this.ampLine = el('path', { class: 'tgv-amps' }, ws);
    this.cursor = el('line', { class: 'tgv-now', y1: VOLT.y0, y2: AMP.y1 }, ws);
    this.waveCross = el('line', { class: 'map-cross', y1: VOLT.y0, y2: AMP.y1, visibility: 'hidden' }, ws);
    const wk = make('div', 'cycle-legend loco-key steam-key', undefined, waves);
    make('span', 'map-key limit', 'winding', wk);
    make('span', 'map-key steady', 'at the motors', wk);
    make('span', 'map-key tgv-current', 'current', wk);
    this.waveNote = make('div', 'card-figures', '', waves);
    this.waveTip = this.makeTip(waves, ['surge', '', 'tgv-current']);
    this.listen(
      ws,
      (x) => this.setWaveProbe(x < 0 ? -1 : clamp01((x - X0) / (X1 - X0))),
      () => this.waveProbe,
      0.02,
    );

    // ───────────────────────────── pull and speed ─────────────────────────────
    const pull = this.sheets.get('pull')!;
    const ps = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'map-svg', tabindex: 0, role: 'img' }, pull);
    ps.setAttribute('aria-label', 'Pull of the motors and resistance of the train against speed');
    for (let k = 0; k <= 4; k++) {
      el('line', { x1: X0, x2: X1, y1: fy(k * 50e3), y2: fy(k * 50e3), class: k ? 'map-grid' : 'map-axis' }, ps);
      this.pullTicks.push(el('text', { x: X0 - 5, y: fy(k * 50e3) + 3.5, class: 'map-tick', 'text-anchor': 'end' }, ps));
    }
    for (let k = 0; k <= 3; k++) {
      el('line', { x1: kx(k * 100), x2: kx(k * 100), y1: PULL.y1, y2: PULL.y1 + 3, class: 'map-axis' }, ps);
      this.speedTicks.push(el('text', { x: kx(k * 100), y: PULL.y1 + 14, class: 'map-tick', 'text-anchor': 'middle' }, ps));
    }
    this.pullLabel = el('text', { x: X0 + 2, y: PULL.y0 - 5, class: 'map-label' }, ps);
    this.speedLabel = el('text', { x: (X0 + X1) / 2, y: H - 6, class: 'map-tick', 'text-anchor': 'middle' }, ps);
    this.plainLine = el('path', { class: 'loco-ref' }, ps);
    this.needLine = el('path', { class: 'tgv-need' }, ps);
    this.pullLine = el('path', { class: 'loco-line' }, ps);
    this.pullCross = el('line', { class: 'map-cross', y1: PULL.y0, y2: PULL.y1, visibility: 'hidden' }, ps);
    this.point = el('circle', { r: 4.5, class: 'tgv-point' }, ps);
    const pk = make('div', 'cycle-legend loco-key steam-key', undefined, pull);
    make('span', 'map-key steady', 'motors at most', pk);
    make('span', 'map-key limit', 'full field', pk);
    make('span', 'map-key tgv-need', 'needed', pk);
    this.pullNote = make('div', 'card-figures', '', pull);
    this.pullTip = this.makeTip(pull, ['', 'surge', 'tgv-need']);
    this.listen(
      ps,
      (x) => this.setPullProbe(x < 0 ? -1 : clamp01((x - X0) / (X1 - X0))),
      () => this.pullProbe,
      0.02,
    );

    this.setChart('waves');
    // open from the start only where the window leaves room for it beside the train
    this.chartVisible = window.innerWidth >= 1800 && window.innerHeight >= 1000;
  }

  private makeTip(parent: HTMLElement, lines: string[]): Tip {
    const box = make('div', 'map-tip loco-tip', undefined, parent);
    box.hidden = true;
    const head = make('div', 'map-tip-head', '', box);
    const rows = lines.map((c) => {
      const row = make('div', 'map-tip-row', undefined, box);
      return { line: make('i', c, undefined, row), value: make('b', '', '', row), label: make('span', '', '', row) };
    });
    return { box, head, rows };
  }
  /** Pointer and arrow keys move a line over a chart; `set` gets a place in the drawing, or -1 for none. */
  private listen(svg: SVGSVGElement, set: (x: number) => void, get: () => number, step: number): void {
    svg.addEventListener('pointermove', (e) => {
      const b = svg.getBoundingClientRect();
      set(clamp(((e.clientX - b.left) / b.width) * W, X0, X1));
    });
    svg.addEventListener('pointerleave', () => {
      if (document.activeElement !== svg) set(-1);
    });
    svg.addEventListener('focus', () => {
      if (get() < 0) set((X0 + X1) / 2);
    });
    svg.addEventListener('blur', () => set(-1));
    svg.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      if (!d) return;
      e.preventDefault();
      set(X0 + clamp01((get() < 0 ? 0.5 : get()) + d) * (X1 - X0));
    });
  }

  set chartVisible(on: boolean) {
    this.box.hidden = !on;
    this.toggle.setAttribute('aria-expanded', String(on));
  }
  get chartVisible(): boolean {
    return !this.box.hidden;
  }
  setChart(c: Chart): void {
    this.chart = c;
    for (const [id, b] of this.picks) b.setAttribute('aria-pressed', String(id === c));
    for (const [id, s] of this.sheets) s.hidden = id !== c;
  }

  /** @param phase place in the wave of the supply as it is shown, 0..1 */
  update(units: UnitSystem, phase: number): void {
    this.units = units;
    this.fit.update(this.chartVisible);
    this.table();
    this.shares();
    if (this.box.hidden) return;
    if (this.chart === 'waves') this.waves(phase);
    else this.pulls();
  }

  // ───────────────────────────── table and meters ─────────────────────────────

  private table(): void {
    const s = this.sim;
    const o = s.outputs;
    const u = this.units;
    // the bogie that no fault touches, unless it is the one cut out
    const b = s.faults.cutout ? s.blocks[0] : s.blocks[1];
    const dc = s.supply === 'dc';
    const on = o.breaker > 0.5 && s.contact;
    const brake = s.mode === 'brake';
    const flows = b.amps > 1 && !brake;
    const set = (k: number, color: number | null, name: string, a: string, c: string) => {
      const r = this.rows[k];
      r.swatch.style.background = color === null ? 'var(--grid)' : css(color);
      say(r.name, name);
      say(r.a, a);
      say(r.b, c);
    };
    const live = o.lineV > 100;
    set(0, live ? (dc ? COLOR.motor : COLOR.wire) : null, dc ? 'Wire, direct' : 'Wire, 50 Hz', live ? volts(o.lineV) : 'dead', on ? amps(o.lineI) : '–');
    if (dc) set(1, on ? COLOR.motor : null, 'Line filter', on ? volts(o.lineV) : '–', on ? amps(o.lineI / 2) : '–');
    else set(1, on ? COLOR.wire : null, 'Winding, one bogie', on ? volts(s.secondary) : '–', flows ? amps(windingAmps(b.angle, 2 * b.amps)) : '–');
    set(2, flows ? COLOR.motor : null, !flows ? (dc ? 'Chopper' : 'Thyristors') : dc ? `Chopper, on ${(b.duty * 100).toFixed(0)} %` : `Thyristors at ${(b.angle / DEG).toFixed(0)}°`, flows ? volts(b.volts) : '–', flows ? amps(2 * b.amps) : '–');
    set(3, b.amps > 1 ? (brake ? COLOR.brake : COLOR.motor) : null, brake ? 'Motor, as generator' : 'Motor', b.amps > 1 ? volts(b.volts) : '–', b.amps > 1 ? amps(b.amps) : '–');
    set(4, b.fieldAmps > 1 ? (brake ? COLOR.battery : COLOR.motor) : null, brake ? 'Field, from battery' : 'Field coils', b.fieldAmps > 1 ? (brake ? volts(o.battery) : `${(b.field * 100).toFixed(0)} %`) : '–', b.fieldAmps > 1 ? amps(b.fieldAmps) : '–');
    set(5, brake && b.amps > 1 ? COLOR.brake : null, 'Brake resistors', heat(o.gridT, u), brake && b.amps > 1 ? amps(2 * b.amps) : '–');
  }

  private shares(): void {
    const o = this.sim.outputs;
    const u = this.units;
    const braking = this.sim.brakeAsk > 0.02 && o.speed > 0.5;
    say(this.meterTitle, braking ? 'What takes the speed away' : 'Where the power goes');
    const list: [string, number, string][] = braking
      ? [
          ['Resistors', o.brakePower, 'The electric brake: the motors as generators, their current turned into heat on the roof.'],
          ['Brake discs', o.frictionPower, 'Discs under the coaches and blocks on the wheels of the power cars.'],
          ['Air and rolling', o.rollPower, 'The resistance of the train itself.'],
          ['Taken from wire', o.linePower, 'Fans, compressors and air conditioning go on. In 1981 nothing went back into the wire.'],
        ]
      : [
          ['Wheels', o.power, 'What moves the train.'],
          ['Motors', o.motorLoss, 'Heat in the windings and the iron of the motors, and in the gears.'],
          ['Bridges, transf.', o.convLoss, 'Heat in the thyristors and diodes, and in the windings and the iron of the transformer.'],
          ['Fans, coaches', o.aux, 'Blowers, compressors, battery charger, and the air conditioning of the coaches.'],
        ];
    const sum = braking ? list[0][1] + list[1][1] + list[2][1] : list.reduce((a, [, w]) => a + w, 0);
    list.forEach(([name, w, hint], k) => {
      const m = this.meters[k];
      say(m.name, name);
      m.row.title = hint;
      m.fill.style.width = `${(clamp01(sum > 1e4 ? w / sum : 0) * 100).toFixed(1)}%`;
      say(m.value, w > 500 ? power(w, u) : '–');
    });
  }

  // ───────────────────────────── waveforms ─────────────────────────────

  private waves(phase: number): void {
    const s = this.sim;
    const b = s.faults.thyristor ? s.blocks[0] : s.faults.cutout ? s.blocks[0] : s.blocks[1];
    const r = this.record;
    const brake = s.mode === 'brake';
    const dc = s.supply === 'dc';
    if (brake) {
      const rms = s.secondary;
      recordBridge(r, rms, Math.PI, 0);
      if (dc) r.supply.fill(s.contact ? s.lineV : 0);
      r.volts.fill(b.volts);
      r.amps.fill(2 * b.amps);
    } else if (dc) recordChopper(r, s.outputs.breaker > 0.5 ? s.lineV : 0, b.duty, 2 * b.amps);
    else recordBridge(r, s.secondary, b.angle, 2 * b.amps, s.faults.thyristor && b === s.blocks[0]);
    const line = (a: Float32Array, y: (v: number) => number, steps: boolean) => {
      let d = '';
      for (let i = 0; i < POINTS; i++) {
        const x = tx((i + 0.5) / POINTS).toFixed(1);
        // a thyristor switches at once: draw it as an upright line
        if (steps && i && Math.abs(a[i] - a[i - 1]) > 260) d += `L${tx(i / POINTS).toFixed(1)} ${y(a[i - 1]).toFixed(1)}L${tx(i / POINTS).toFixed(1)} ${y(a[i]).toFixed(1)}`;
        d += `${i ? 'L' : 'M'}${x} ${y(a[i]).toFixed(1)}`;
      }
      return d;
    };
    this.supplyLine.setAttribute('d', line(r.supply, vy, false));
    const top = line(r.volts, vy, true);
    this.voltLine.setAttribute('d', `${top}L${tx((POINTS - 0.5) / POINTS).toFixed(1)} ${vy(0)}L${tx(0.5 / POINTS).toFixed(1)} ${vy(0)}Z`);
    this.ampLine.setAttribute('d', line(r.amps, ay, false));
    const x = tx(phase).toFixed(1);
    this.cursor.setAttribute('x1', x);
    this.cursor.setAttribute('x2', x);
    this.cursor.setAttribute('visibility', b.amps > 1 && !brake ? 'inherit' : 'hidden');
    say(
      this.waveNote,
      brake
        ? `Braking: the motors make ${volts(b.volts)} themselves.`
        : b.amps < 1
          ? 'No current: the thyristors block.'
          : dc
            ? `On for ${(b.duty * 100).toFixed(0)} %, 300 times a second: ${volts(b.volts)}.`
            : `Fired ${((b.angle / DEG / 180) * 10).toFixed(1)} ms into each half wave: ${volts(b.volts)}.`,
    );
    if (this.waveProbe >= 0) this.setWaveProbe(this.waveProbe);
  }
  private setWaveProbe(t: number): void {
    this.waveProbe = t;
    const on = t >= 0;
    this.waveCross.setAttribute('visibility', on ? 'inherit' : 'hidden');
    this.waveTip.box.hidden = !on;
    if (!on) return;
    const i = Math.min(POINTS - 1, Math.floor(t * POINTS));
    this.place(this.waveTip, this.waveCross, tx(t));
    say(this.waveTip.head, `after ${(t * 20).toFixed(1)} ms`);
    const signed = (v: number) => (v < -0.5 ? '−' : '') + volts(Math.abs(v));
    [
      [signed(this.record.supply[i]), this.sim.supply === 'dc' ? 'wire' : 'winding'],
      [volts(this.record.volts[i]), 'at the motors'],
      [amps(this.record.amps[i]), 'current'],
    ].forEach(([v, l], k) => {
      say(this.waveTip.rows[k].value, v);
      say(this.waveTip.rows[k].label, l);
    });
  }
  private place(tip: Tip, cross: SVGLineElement, x: number): void {
    cross.setAttribute('x1', x.toFixed(1));
    cross.setAttribute('x2', x.toFixed(1));
    const left = x > W * 0.5;
    tip.box.style.left = left ? '' : `${x + 10}px`;
    tip.box.style.right = left ? `${W - x + 10}px` : '';
  }

  // ───────────────────────────── pull and speed ─────────────────────────────

  private pulls(): void {
    const s = this.sim;
    const inp = s.inputs;
    const u = this.units;
    const braking = s.brakeAsk > 0.02 || s.mode === 'brake';
    const dc = inp.wire > 1.5;
    // what the wire gives at full load
    const wire = dc ? 1500 * inp.wireLevel - 0.055 * LINE_MAX_DC : 25e3 * inp.wireLevel - 1700;
    const key = [dc, wire.toFixed(0), inp.grade, inp.mass, s.faults.cutout, braking].join();
    if (key !== this.curves.key) {
      const N = 80;
      const mass = inp.mass * 1000;
      const at = (k: number) => ((k / N) * PULL.right) / 3.6;
      const blocks = s.faults.cutout ? 5 : 6;
      const list = (f: (v: number) => number) => Array.from({ length: N + 1 }, (_, k) => f(Math.max(0.5, at(k))));
      this.curves = {
        key,
        pull: list(braking ? (v) => brakeEffort(v, blocks) : (v) => trainEffort(v, dc ? 'dc' : 'ac', wire, true, blocks)),
        plain: braking ? [] : list((v) => trainEffort(v, dc ? 'dc' : 'ac', wire, false, blocks)),
        need: list((v) => resistance(v, mass) + (mass * G * inp.grade) / 1000),
      };
      const d = (a: number[]) => a.map((f, k) => `${k ? 'L' : 'M'}${kx((k / (a.length - 1)) * PULL.right).toFixed(1)} ${fy(f).toFixed(1)}`).join('');
      this.pullLine.setAttribute('d', d(this.curves.pull));
      this.plainLine.setAttribute('d', d(this.curves.plain));
      this.needLine.setAttribute('d', d(this.curves.need));
    }
    const imperial = u === 'imperial';
    this.pullTicks.forEach((t, k) => say(t, imperial ? `${((k * 50e3) / 4448.22).toFixed(0)}` : `${k * 50}`));
    this.speedTicks.forEach((t, k) => say(t, imperial ? `${Math.round((k * 100) / 1.609)}` : `${k * 100}`));
    say(this.pullLabel, `${braking ? 'Electric brake' : 'Pull of the train'}, ${imperial ? 'klbf' : 'kN'}`);
    say(this.speedLabel, imperial ? 'mph' : 'km/h');
    const o = s.outputs;
    const now = braking ? o.electricBrake : o.effort;
    this.point.setAttribute('cx', kx(o.speed * 3.6).toFixed(1));
    this.point.setAttribute('cy', fy(now).toFixed(1));
    const need = resistance(o.speed, inp.mass * 1000) + (inp.mass * 1000 * G * inp.grade) / 1000;
    const spare = o.effort - need;
    say(
      this.pullNote,
      braking
        ? `Motors ${force(now, u)}, discs and blocks ${force(o.friction, u)}.`
        : o.speed < 0.3 && now < 500
          ? 'Standing.'
          : Math.abs(spare) < 3000
            ? `${force(now, u)}: just what it needs at ${speed(o.speed, u)}.`
            : `${force(now, u)}, ${force(Math.abs(spare), u)} ${spare > 0 ? 'to spare: it gains speed' : 'too little: it slows down'}.`,
    );
    if (this.pullProbe >= 0) this.setPullProbe(this.pullProbe);
  }
  private setPullProbe(t: number): void {
    this.pullProbe = t;
    const on = t >= 0;
    this.pullCross.setAttribute('visibility', on ? 'inherit' : 'hidden');
    this.pullTip.box.hidden = !on;
    if (!on) return;
    const c = this.curves;
    const k = Math.round(t * (c.pull.length - 1));
    this.place(this.pullTip, this.pullCross, X0 + t * (X1 - X0));
    say(this.pullTip.head, `at ${speed((t * PULL.right) / 3.6, this.units)}`);
    const braking = !c.plain.length;
    [
      [c.pull[k], braking ? 'electric brake at most' : 'most the motors give'],
      [c.plain[k], 'without field weakening'],
      [c.need[k], braking ? 'drag and gradient' : 'train needs'],
    ].forEach(([v, l], i) => {
      const r = this.pullTip.rows[i];
      const row = r.value.parentElement as HTMLElement;
      row.hidden = v === undefined;
      row.style.display = v === undefined ? 'none' : '';
      if (v === undefined) return;
      say(r.value, `${(v as number) < 0 ? '−' : ''}${force(Math.abs(v as number), this.units)}`);
      say(r.label, l as string);
    });
  }
}
