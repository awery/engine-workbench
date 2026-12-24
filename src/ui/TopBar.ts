import type { Workbench } from '../core/Workbench';
import type { Checklist, EngineSim } from '../core/types';
import { h, icon, ICONS, setText, toggleClass } from './dom';

const SPEEDS: { scale: number; label: string; title: string }[] = [
  { scale: 0.01, label: '1/100', title: 'One hundredth speed: follow a single combustion' },
  { scale: 0.05, label: '1/20', title: 'One twentieth speed' },
  { scale: 0.2, label: '1/5', title: 'One fifth speed' },
  { scale: 1, label: '1×', title: 'Real time' },
  { scale: 4, label: '4×', title: 'Four times faster: for warming up and cooling down' },
];

/** The panels round the view: settings at the left, instruments at the right, the controls along the bottom. */
export type PanelId = 'side' | 'inst' | 'dock';

export interface TopBarActions {
  openEngines(): void;
  togglePanel(id: PanelId): void;
  toggleSound(): void;
  toggleUnits(): void;
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** The bar across the top: which engine, time controls, one-click start, units and sound. */
export class TopBar {
  readonly el: HTMLElement;
  private engineName = h('span', { class: 'engine-button-name', text: 'No engine' });
  private pause = h('button', { class: 'icon-button', attrs: { type: 'button' } });
  private step = h('button', { class: 'icon-button', title: 'Advance a few degrees of crank (.)', attrs: { type: 'button', 'aria-label': 'Step' } }, icon(ICONS.step));
  private speedButtons = new Map<number, HTMLButtonElement>();
  private time = h('span', { class: 'sim-clock', title: 'Simulated time since the bench was reset' });
  private quick = h('button', { class: 'button primary quick', attrs: { type: 'button' } });
  private quickLabel = '';
  private panelButtons: Record<PanelId, HTMLButtonElement>;
  private units = h('button', { class: 'button units-button', title: 'Switch between metric and imperial units', attrs: { type: 'button' } });
  private sound = h('button', { class: 'icon-button sound-toggle', attrs: { type: 'button' } });
  private soundState = '';

  constructor(
    private bench: Workbench,
    private actions: TopBarActions,
  ) {
    this.pause.addEventListener('click', () => bench.setPaused(!bench.paused));
    this.step.addEventListener('click', () => bench.stepFine());
    const speeds = h('div', { class: 'segmented', attrs: { role: 'radiogroup', 'aria-label': 'Speed of time' } });
    for (const s of SPEEDS) {
      const b = h('button', { class: 'segment', text: s.label, title: s.title, attrs: { type: 'button', role: 'radio' }, on: { click: () => bench.setTimeScale(s.scale) } });
      this.speedButtons.set(s.scale, b);
      speeds.append(b);
    }
    this.quick.addEventListener('click', () => this.runQuick());
    this.units.addEventListener('click', () => actions.toggleUnits());
    this.sound.addEventListener('click', () => actions.toggleSound());
    const reset = h('button', { class: 'button', title: 'Back to a cold, stopped, healthy engine', attrs: { type: 'button', 'aria-label': 'Reset' }, on: { click: () => bench.reset() } }, icon(ICONS.reset, 14), h('span', { class: 'label', text: 'Reset' }));
    const toggle = (id: PanelId, cls: string, path: string, title: string, label: string) =>
      h('button', { class: `icon-button panel-toggle ${cls}`, title, attrs: { type: 'button', 'aria-label': label, 'aria-pressed': 'true' }, on: { click: () => actions.togglePanel(id) } }, icon(path));
    this.panelButtons = {
      side: toggle('side', 'toggle-side', ICONS.panel, 'Show or hide the settings panel', 'Settings panel'),
      dock: toggle('dock', 'toggle-dock', ICONS.panelBottom, 'Show or hide the controls', 'Engine controls'),
      inst: toggle('inst', 'toggle-inst flip', ICONS.panel, 'Show or hide the instruments', 'Instrument panel'),
    };

    this.el = h(
      'header',
      { class: 'topbar' },
      this.panelButtons.side,
      h('div', { class: 'brand' }, h('span', { class: 'brand-mark', attrs: { 'aria-hidden': 'true' } }), h('span', { class: 'brand-name', text: 'Engine Workbench' })),
      h('button', { class: 'engine-button', title: 'About this engine, and the other engines', attrs: { type: 'button' }, on: { click: () => actions.openEngines() } }, this.engineName, icon(ICONS.chevron, 14)),
      h('div', { class: 'topbar-group time' }, this.pause, this.step, speeds, this.time),
      h('div', { class: 'topbar-spacer' }),
      h('div', { class: 'topbar-group actions' }, this.quick, reset, this.units, this.sound),
      this.panelButtons.dock,
      this.panelButtons.inst,
    );
    this.refresh();
  }

  /** Settings, the engine or the script changed. */
  refresh(): void {
    const bench = this.bench;
    setText(this.engineName, bench.definition?.name ?? 'No engine');
    this.pause.replaceChildren(icon(bench.paused ? ICONS.play : ICONS.pause));
    this.pause.title = bench.paused ? 'Run (space)' : 'Pause (space)';
    this.pause.setAttribute('aria-label', bench.paused ? 'Run' : 'Pause');
    toggleClass(this.pause, 'on', bench.paused);
    for (const [scale, b] of this.speedButtons) {
      const on = Math.abs(scale - bench.timeScale) < 1e-6;
      toggleClass(b, 'on', on);
      b.setAttribute('aria-checked', String(on));
    }
    setText(this.units, bench.units === 'metric' ? 'Metric units' : 'Imperial units');
    this.quick.hidden = !bench.definition?.quick;
    this.quickLabel = '';
    this.refreshSound();
  }

  /** Which of the panels round the view are showing. */
  setPanels(open: Record<PanelId, boolean>): void {
    for (const id of Object.keys(open) as PanelId[]) this.panelButtons[id].setAttribute('aria-pressed', String(open[id]));
  }

  refreshSound(): void {
    const bus = this.bench.audio;
    const state = !bus.wanted ? 'off' : bus.audible ? 'on' : 'waiting';
    if (state === this.soundState) return;
    this.soundState = state;
    this.sound.replaceChildren(icon(bus.wanted ? ICONS.sound : ICONS.mute));
    this.sound.title = state === 'off' ? 'Sound is off. Click to turn it on.' : state === 'on' ? 'Sound is on. Click to mute.' : 'Sound starts with your first click on the page.';
    this.sound.setAttribute('aria-label', bus.wanted ? 'Mute' : 'Unmute');
    this.sound.setAttribute('aria-pressed', String(bus.wanted));
  }

  /** Called a few times a second. */
  tick(sim: EngineSim): void {
    setText(this.time, clock(sim.time));
    const quick = this.bench.definition?.quick;
    if (!quick) return;
    const label = this.bench.script.checklist ? 'Stop procedure' : quick.stop && quick.running(sim) ? 'Shut down' : 'Auto-start';
    if (label !== this.quickLabel) {
      this.quickLabel = label;
      this.quick.replaceChildren(icon(label === 'Auto-start' ? ICONS.play : ICONS.stop, 14), h('span', { class: 'label', text: label }));
      this.quick.setAttribute('aria-label', label);
      this.quick.title = label === 'Auto-start' ? 'Run the whole start procedure automatically' : label === 'Shut down' ? 'Run the shutdown procedure automatically' : 'Stop the automatic procedure and take over';
      toggleClass(this.quick, 'primary', label === 'Auto-start');
    }
  }

  private runQuick(): void {
    const bench = this.bench;
    const def = bench.definition;
    const sim = bench.instance?.sim;
    if (!def?.quick || !sim) return;
    if (bench.script.checklist) {
      bench.stopScript();
      return;
    }
    const id = def.quick.stop && def.quick.running(sim) ? def.quick.stop : def.quick.start;
    const list: Checklist | undefined = def.checklists?.find((c) => c.id === id);
    if (list) void bench.runChecklist(list);
  }
}
