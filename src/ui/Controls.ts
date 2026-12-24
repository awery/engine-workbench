import type { Workbench } from '../core/Workbench';
import type { ControlGroupSpec, ControlSpec, EngineDefinition, EngineSim, UnitSystem } from '../core/types';
import { formatValue } from '../core/units';
import { h, setText, toggleClass } from './dom';

/** One operator control on screen. */
interface Widget {
  spec: ControlSpec;
  el: HTMLElement;
  /** re-read the simulation and redraw */
  sync(sim: EngineSim, units: UnitSystem): void;
}

function valueText(spec: ControlSpec, value: number, sim: EngineSim, units: UnitSystem): string {
  if (spec.format) return spec.format(value, sim, units);
  if (spec.quantity) return formatValue(value, spec.quantity, units, spec.decimals);
  return value.toFixed(spec.decimals ?? 2);
}

/** A lever that slides in a vertical slot, like the push-pull controls of an aircraft. */
function lever(spec: ControlSpec, bench: Workbench): Widget {
  const min = spec.min ?? 0;
  const max = spec.max ?? 1;
  const knob = h('div', { class: 'lever-knob', style: { background: spec.color ?? '#444' } });
  const fill = h('div', { class: 'lever-fill' });
  const track = h('div', { class: 'lever-track', attrs: { role: 'slider', tabindex: '0', 'aria-label': spec.label, 'aria-orientation': 'vertical', 'aria-valuemin': String(min), 'aria-valuemax': String(max) } }, fill, knob);
  const value = h('div', { class: 'control-value' });
  const el = h(
    'div',
    { class: 'control lever', title: spec.hint ?? '', attrs: { 'data-control': spec.id } },
    h('div', { class: 'lever-end', text: spec.ends?.[0] ?? '' }),
    track,
    h('div', { class: 'lever-end', text: spec.ends?.[1] ?? '' }),
    h('div', { class: 'control-label', text: spec.label }),
    value,
  );
  let current = spec.default;
  const step = spec.step ?? 0.01;
  // a lever with a few detents moves one detent at a time
  const nudge = Math.max(step, (max - min) / 50);
  const set = (v: number) => {
    v = Math.min(max, Math.max(min, Math.round(v / step) * step));
    current = v;
    bench.setInput(spec.id, v);
  };
  const fromPointer = (e: PointerEvent) => {
    const r = track.getBoundingClientRect();
    const pad = 9;
    const f = 1 - (e.clientY - r.top - pad) / (r.height - 2 * pad);
    set(min + (max - min) * Math.min(1, Math.max(0, f)));
  };
  track.addEventListener('pointerdown', (e) => {
    track.setPointerCapture(e.pointerId);
    fromPointer(e);
    e.preventDefault();
    track.focus();
  });
  track.addEventListener('pointermove', (e) => {
    if (track.hasPointerCapture(e.pointerId)) fromPointer(e);
  });
  track.addEventListener('keydown', (e) => {
    const big = Math.max(step, (max - min) / 10);
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') set(current + nudge);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') set(current - nudge);
    else if (e.key === 'PageUp') set(current + big);
    else if (e.key === 'PageDown') set(current - big);
    else if (e.key === 'Home') set(min);
    else if (e.key === 'End') set(max);
    else return;
    e.preventDefault();
  });
  track.addEventListener(
    'wheel',
    (e) => {
      set(current - Math.sign(e.deltaY) * nudge);
      e.preventDefault();
    },
    { passive: false },
  );
  return {
    spec,
    el,
    sync(sim, units) {
      current = sim.inputs[spec.id] ?? spec.default;
      const f = (current - min) / (max - min);
      knob.style.bottom = `calc(${(f * 100).toFixed(1)}% - ${(f * 18).toFixed(1)}px)`;
      fill.style.height = `${(f * 100).toFixed(1)}%`;
      track.setAttribute('aria-valuenow', current.toFixed(3));
      setText(value, valueText(spec, current, sim, units));
    },
  };
}

function toggle(spec: ControlSpec, bench: Workbench): Widget {
  const state = h('span', { class: 'switch-state' });
  const button = h(
    'button',
    {
      class: 'switch',
      attrs: { type: 'button', role: 'switch', 'aria-label': spec.label },
      on: {
        click: () => {
          const sim = bench.instance?.sim;
          if (sim) bench.setInput(spec.id, (sim.inputs[spec.id] ?? 0) > 0.5 ? 0 : 1);
        },
      },
    },
    h('span', { class: 'switch-track' }, h('span', { class: 'switch-thumb' })),
    state,
  );
  const el = h('div', { class: 'control toggle', title: spec.hint ?? '', attrs: { 'data-control': spec.id } }, h('div', { class: 'control-label', text: spec.label }), button);
  return {
    spec,
    el,
    sync(sim) {
      const on = (sim.inputs[spec.id] ?? 0) > 0.5;
      button.setAttribute('aria-checked', String(on));
      toggleClass(button, 'on', on);
      setText(state, spec.states ? spec.states[on ? 1 : 0] : on ? 'ON' : 'OFF');
    },
  };
}

/** A rotary-style selector drawn as a row of positions; spring-loaded ones act while held. */
function selector(spec: ControlSpec, bench: Workbench): Widget {
  const buttons = new Map<number, HTMLButtonElement>();
  const row = h('div', { class: 'selector-row', attrs: { role: 'radiogroup', 'aria-label': spec.label } });
  for (const opt of spec.options ?? []) {
    const b = h('button', { class: 'selector-option' + (opt.momentary ? ' momentary' : ''), text: opt.label, attrs: { type: 'button', role: 'radio' } });
    if (opt.momentary) {
      const release = () => {
        const sim = bench.instance?.sim;
        if (sim && sim.inputs[spec.id] === opt.value) bench.setInput(spec.id, opt.returnsTo ?? spec.default);
      };
      b.addEventListener('pointerdown', (e) => {
        b.setPointerCapture(e.pointerId);
        bench.setInput(spec.id, opt.value);
      });
      b.addEventListener('pointerup', release);
      b.addEventListener('pointercancel', release);
      b.addEventListener('keydown', (e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) bench.setInput(spec.id, opt.value);
      });
      b.addEventListener('keyup', (e) => {
        if (e.key === ' ' || e.key === 'Enter') release();
      });
      b.title = 'Hold to operate';
    } else {
      b.addEventListener('click', () => bench.setInput(spec.id, opt.value));
    }
    buttons.set(opt.value, b);
    row.append(b);
  }
  const el = h('div', { class: 'control selector', title: spec.hint ?? '', attrs: { 'data-control': spec.id } }, h('div', { class: 'control-label', text: spec.label }), row);
  return {
    spec,
    el,
    sync(sim) {
      const v = sim.inputs[spec.id];
      for (const [value, b] of buttons) {
        const on = value === v;
        toggleClass(b, 'on', on);
        b.setAttribute('aria-checked', String(on));
      }
    },
  };
}

function slider(spec: ControlSpec, bench: Workbench): Widget {
  const min = spec.min ?? 0;
  const max = spec.max ?? 1;
  const input = h('input', { class: 'slider', attrs: { type: 'range', min: String(min), max: String(max), step: String(spec.step ?? 0.01), 'aria-label': spec.label } });
  input.addEventListener('input', () => bench.setInput(spec.id, Number(input.value)));
  const value = h('span', { class: 'control-value' });
  const el = h('div', { class: 'control slider-control', title: spec.hint ?? '', attrs: { 'data-control': spec.id } }, h('div', { class: 'slider-head' }, h('span', { class: 'control-label', text: spec.label }), value), input);
  return {
    spec,
    el,
    sync(sim, units) {
      const v = sim.inputs[spec.id] ?? spec.default;
      if (document.activeElement !== input || Math.abs(Number(input.value) - v) > (spec.step ?? 0.01) * 0.6) input.value = String(v);
      input.style.setProperty('--fill', `${(((v - min) / (max - min)) * 100).toFixed(1)}%`);
      setText(value, valueText(spec, v, sim, units));
    },
  };
}

function action(spec: ControlSpec, bench: Workbench): Widget {
  const value = h('div', { class: 'control-value' });
  const button = h('button', { class: 'action-button', text: spec.label, attrs: { type: 'button' }, on: { click: () => bench.trigger(spec.id) } });
  const el = h('div', { class: 'control action', title: spec.hint ?? '', attrs: { 'data-control': spec.id } }, h('div', { class: 'control-label', text: spec.label }), button, value);
  return {
    spec,
    el,
    sync(sim, units) {
      setText(value, spec.format ? spec.format(0, sim, units) : '');
    },
  };
}

function makeWidget(spec: ControlSpec, bench: Workbench): Widget {
  switch (spec.kind) {
    case 'lever':
      return lever(spec, bench);
    case 'toggle':
      return toggle(spec, bench);
    case 'selector':
      return selector(spec, bench);
    case 'slider':
      return slider(spec, bench);
    case 'action':
      return action(spec, bench);
  }
}

/**
 * Builds the operator's controls of an engine from its specs. One instance per
 * dock: the main panel under the viewport, or the conditions list in the side panel.
 */
export class ControlsPanel {
  readonly el: HTMLElement;
  private widgets: Widget[] = [];

  constructor(
    private bench: Workbench,
    private dock: ControlGroupSpec['dock'],
    className: string,
  ) {
    this.el = h('div', { class: className });
  }

  build(def: EngineDefinition): void {
    this.el.replaceChildren();
    this.widgets = [];
    for (const group of def.controlGroups ?? []) {
      if (group.dock !== this.dock) continue;
      const specs = (def.controls ?? []).filter((c) => c.group === group.id);
      if (!specs.length) continue;
      // Levers stand side by side; the smaller controls between them are piled
      // into stacks. (Explicit stacks, because browsers disagree on how wide a
      // wrapping flex column is.)
      const body = h('div', { class: 'control-group-body' });
      let stack: HTMLElement | null = null;
      for (const spec of specs) {
        const w = makeWidget(spec, this.bench);
        this.widgets.push(w);
        if (spec.kind === 'lever') {
          stack = null;
          body.append(w.el);
        } else {
          if (!stack) {
            stack = h('div', { class: 'control-stack' });
            body.append(stack);
          }
          stack.append(w.el);
        }
      }
      this.el.append(h('section', { class: `control-group group-${group.id}` }, h('h3', { class: 'group-title', text: group.label }), body));
    }
  }

  sync(sim: EngineSim, units: UnitSystem): void {
    for (const w of this.widgets) w.sync(sim, units);
  }

  /** Mark the controls a checklist step is about. True if any of them is here. */
  highlight(ids: string[]): boolean {
    let any = false;
    for (const w of this.widgets) {
      const on = ids.includes(w.spec.id);
      toggleClass(w.el, 'hinted', on);
      any ||= on;
    }
    return any;
  }
}
