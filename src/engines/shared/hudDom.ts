/** The few helpers every engine's display is drawn with. */

export const SVG = 'http://www.w3.org/2000/svg';

export function el<T extends keyof SVGElementTagNameMap>(tag: T, attrs: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[T] {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.append(e);
  return e;
}

function html<T extends 'div' | 'span'>(tag: T, className: string, text?: string, parent?: Element): HTMLElementTagNameMap[T] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  parent?.append(e);
  return e;
}

export const div = (className: string, text?: string, parent?: Element): HTMLDivElement => html('div', className, text, parent);
export const span = (className: string, text?: string, parent?: Element): HTMLSpanElement => html('span', className, text, parent);
