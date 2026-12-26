import type { UnitSystem } from '../../core/types';
import { formatValue } from '../../core/units';
import { setText, toggleClass } from '../../ui/dom';
import { type Stroke, strokeOf } from './crank';
import { div, span } from './hudDom';

const BAR = 1e5;

/** What the bar of a cylinder is divided into, and what each colour is called. */
export interface Strokes {
  /** from left to right; the names are style classes too */
  bar: readonly string[];
  names: Readonly<Record<string, string>>;
  /** tooltip of the bar */
  hint?: string;
}

/** Two turns of the crankshaft, from the start of the intake stroke. */
const FOUR_STROKE = {
  bar: ['intake', 'compression', 'power', 'exhaust'],
  names: { intake: 'Intake', compression: 'Compression', power: 'Power', exhaust: 'Exhaust' } satisfies Record<Stroke, string>,
};

interface StrokeTableSpec {
  title: string;
  /** the cylinders, top row first */
  order: readonly number[];
  label: (cyl: number) => string;
  /** tooltip of the label */
  hint: (cyl: number) => string;
  /** left out: a four-stroke engine */
  strokes?: Strokes;
  /** tooltip of the pressure */
  pressure?: string;
  /** tooltip of a column with the temperature of the exhaust; it takes the place of the name of the stroke */
  exhaust?: string;
}

export interface CylinderRow {
  cyl: number;
  row: HTMLElement;
  num: HTMLElement;
  segments: HTMLElement[];
  cursor: HTMLElement;
  name: HTMLElement | null;
  pressure: HTMLElement;
  egt: HTMLElement | null;
}

/** As much of a simulation as it takes to look up the pressure recorded in a cylinder at the angle being shown. */
interface Recorded {
  cyl: { trP: ArrayLike<number> }[];
  amb: { p: number };
}

/** Pressure in a cylinder in trace bin `bins[cyl]`, or outside pressure where nothing has been recorded yet. */
export function recordedPressure(sim: Recorded, cyl: number, bins: number[]): number {
  const p = sim.cyl[cyl].trP[bins[cyl]];
  return p > 0 ? p : sim.amb.p;
}

/**
 * The table at the top of a piston engine's display: one row for each
 * cylinder, with a bar for its cycle, a cursor that travels along the bar, and
 * the pressure in the cylinder.
 */
export class StrokeTable {
  readonly rows: CylinderRow[];
  readonly legend: HTMLElement;
  private names: Readonly<Record<string, string>>;

  constructor(root: HTMLElement, spec: StrokeTableSpec) {
    const strokes: Strokes = spec.strokes ?? FOUR_STROKE;
    this.names = strokes.names;
    div('cycle-title', spec.title, root);
    this.rows = spec.order.map((cyl) => {
      const row = div('cycle-row', undefined, root);
      const num = span('cycle-num', spec.label(cyl), row);
      num.title = spec.hint(cyl);
      const bar = span('cycle-bar', undefined, row);
      if (strokes.hint) bar.title = strokes.hint;
      const piece = (tag: 'i' | 'b', className: string): HTMLElement => {
        const e = document.createElement(tag);
        e.className = className;
        bar.append(e);
        return e;
      };
      const segments = strokes.bar.map((s) => piece('i', `cycle-seg ${s}`));
      const cursor = piece('b', 'cycle-cursor');
      const name = spec.exhaust ? null : span('cycle-name', undefined, row);
      const pressure = span('cycle-p', undefined, row);
      pressure.title = spec.pressure ?? 'Pressure in the cylinder';
      const egt = spec.exhaust ? span('cycle-p', undefined, row) : null;
      if (egt) egt.title = spec.exhaust!;
      return { cyl, row, num, segments, cursor, name, pressure, egt };
    });
    this.legend = div('cycle-legend', undefined, root);
    for (const [s, name] of Object.entries(strokes.names)) span(`cycle-key ${s}`, name, this.legend);
  }

  /** Move the cursor of a row to `along` (0..1) and light the stroke the cylinder is on. */
  place(r: CylinderRow, stroke: string, along: number): void {
    r.cursor.style.left = `${(along * 100).toFixed(1)}%`;
    if (r.row.dataset.stroke === stroke) return;
    r.row.dataset.stroke = stroke;
    if (r.name) r.name.textContent = this.names[stroke];
  }

  /** The same for a cylinder of a four-stroke engine, from its cycle angle in degrees. */
  placeAt(r: CylinderRow, cycleDeg: number): void {
    // the angle counts from the start of the power stroke, the bar from the start of the intake stroke
    this.place(r, strokeOf(cycleDeg), ((cycleDeg + 360) % 720) / 720);
  }

  /** All rows of a petrol engine at once: where each cylinder is in its cycle, and the pressure recorded there. */
  update(units: UnitSystem, sim: Recorded, bins: number[], cycleDeg: (cyl: number) => number): void {
    for (const r of this.rows) {
      this.placeAt(r, cycleDeg(r.cyl));
      setText(r.pressure, formatValue(recordedPressure(sim, r.cyl, bins), 'pressure', units, 1));
    }
  }

  /** The figures of a diesel cylinder: its pressure (Pa), its exhaust (deg C), and whether it should be firing and is not. */
  figures(r: CylinderRow, units: UnitSystem, pressure: number, egt: number, dead: boolean): void {
    setText(r.pressure, formatValue(pressure, 'pressure', units, pressure < 20 * BAR ? 1 : 0));
    if (r.egt) setText(r.egt, formatValue(egt, 'temperature', units));
    toggleClass(r.row, 'dead', dead);
  }
}
