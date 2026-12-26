import { clamp } from '../../core/mathx';
import { setText } from '../../ui/dom';
import { div, span } from './hudDom';

/** The pieces the charts in an engine's display are put together with. */

/** Width of a chart, px. */
export const CHART_W = 298;

/** An SVG path through points, breaking wherever a point is missing. */
export function pathOf(pts: ([number, number] | null)[]): string {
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
export function key(parent: Element, cls: string, text: string): HTMLSpanElement {
  return span(`map-key ${cls}`, text, parent);
}

/** A read-out under the pointer: a heading, then a row for each line at that place. */
export class Tip {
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
    const left = x > CHART_W * 0.56;
    this.element.style.left = left ? '' : `${x + 10}px`;
    this.element.style.right = left ? `${CHART_W - x + 10}px` : '';
  }
}

/**
 * Pointer and keyboard handling shared by the charts: reports where along the
 * horizontal axis the crosshair should stand, as a fraction of the plot, or -1.
 */
export function probeOn(svg: SVGSVGElement, x0: number, x1: number, current: () => number, step: number, set: (f: number) => void): void {
  let shown = -1;
  const to = (f: number) => {
    shown = f;
    set(f);
  };
  svg.addEventListener('pointermove', (e) => {
    const box = svg.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * CHART_W;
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

/** The charts of a display, one under the other. Each folds away behind its name, and opening one closes the others. */
export class Folding {
  private sections: { toggle: HTMLButtonElement; box: HTMLElement }[] = [];

  /** @param opened is told which chart has been opened, or -1 */
  constructor(
    private root: HTMLElement,
    private opened?: (index: number) => void,
  ) {}

  /** Add a chart, and get the box to draw it in. */
  add(label: string, hint: string): HTMLElement {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'gas-toggle';
    toggle.textContent = label;
    toggle.title = hint;
    const index = this.sections.length;
    toggle.addEventListener('click', () => this.open(this.isOpen(index) ? -1 : index));
    this.root.append(toggle);
    const box = div('gas-map', undefined, this.root);
    this.sections.push({ toggle, box });
    return box;
  }

  /** Unfold one chart, folding the others; -1 folds them all. */
  open(index: number): void {
    this.sections.forEach((s, i) => {
      s.box.hidden = i !== index;
      s.toggle.setAttribute('aria-expanded', String(i === index));
    });
    this.opened?.(index);
  }

  isOpen(index: number): boolean {
    return !this.sections[index].box.hidden;
  }

  get anyOpen(): boolean {
    return this.sections.some((s) => !s.box.hidden);
  }
}
