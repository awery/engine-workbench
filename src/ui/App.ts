import type { PartInfo } from '../core/Parts';
import { DEFAULT_BACKDROP } from '../core/Stage';
import { thermalGradientCss, thermalPosition } from '../core/thermal';
import type { EngineDefinition, MessageLevel, SimMessage, UnitSystem } from '../core/types';
import { formatValue } from '../core/units';
import { Workbench } from '../core/Workbench';
import { readAddress, writeAddress } from './address';
import { ControlsPanel } from './Controls';
import { coarsePointer, h, icon, ICONS, setText, SMALL_SCREEN, toggleClass } from './dom';
import { GaugesPanel } from './Gauges';
import { SidePanel } from './SidePanel';
import { type PanelId, TopBar } from './TopBar';

const STORE_KEY = 'engine-workbench';

interface Saved {
  units?: UnitSystem;
  sound?: boolean;
  backdrop?: string;
  /** id of the engine that was on the bench last */
  engine?: string;
}

function loadSaved(): Saved {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Saved;
  } catch {
    return {};
  }
}

/** The class on the page that puts each panel away. */
const HIDDEN: Record<PanelId, string> = { side: 'side-hidden', inst: 'inst-hidden', dock: 'dock-hidden' };
const PANELS = Object.keys(HIDDEN) as PanelId[];

const TOAST_ICON: Record<MessageLevel, string> = { info: ICONS.info, good: ICONS.good, warn: ICONS.warn, alert: ICONS.alert };

/** Temperatures marked on the thermal legend, deg C. */
const LEGEND_MARKS = [0, 100, 250, 500, 800];

/**
 * The page: lays out the viewport, panels and overlays, and connects them to
 * the workbench. Everything engine-specific on screen is generated from the
 * engine's definition.
 */
export class App {
  readonly bench: Workbench;
  private root: HTMLElement;
  private saved = loadSaved();

  private topbar: TopBar;
  private side: SidePanel;
  private gauges = new GaugesPanel();
  private controls: ControlsPanel;

  private hudSlot = h('div', { class: 'hud-body' });
  private hudFold = h('button', { class: 'fold-button hud-fold', attrs: { type: 'button' }, on: { click: () => this.foldHud(!this.hudFolded) } }, h('span', { text: 'Engine display' }), icon(ICONS.chevron, 14));
  /** on a small screen the engine's own display waits folded until it is asked for; elsewhere it is always open */
  private hudFolded = true;
  private status = h('div', { class: 'status-text' });
  /** while a fault is hidden: back to the list of suspects from wherever one is looking */
  private suspects = h('button', { class: 'button mystery-button', attrs: { type: 'button' }, on: { click: () => this.showMystery() } }, h('span', { text: 'A fault is hidden: name it' }));
  private legend = h('div', { class: 'thermal-legend' });
  private toasts = h('div', { class: 'toasts', attrs: { role: 'log', 'aria-live': 'polite' } });
  private tooltip = h('div', { class: 'tooltip' });
  private card = h('div', { class: 'part-card' });
  private cardLive = h('div', { class: 'part-live' });
  private selected: PartInfo | null = null;
  private loading = h('div', { class: 'loading' });
  private loadingLabel = h('div', { class: 'loading-step' });
  private loadingName = h('div', { class: 'loading-name' });
  private reload = h('button', { class: 'button primary', text: 'Reload the page', attrs: { type: 'button' }, on: { click: () => this.reloadPage() } });
  /** the engine that could not be loaded, for the reload button */
  private failed: EngineDefinition | null = null;
  private hint = h('div', { class: 'hint', text: coarsePointer() ? 'Drag to turn  ·  pinch to zoom  ·  two fingers to move  ·  tap a part to learn about it' : 'Drag to turn  ·  scroll to zoom  ·  right-drag to move  ·  click a part to learn about it' });
  /** a phone: the panels open one at a time, and the view keeps the rest of the screen */
  private small = matchMedia(SMALL_SCREEN);
  /** the panel opened last, which is the one a screen turned small keeps */
  private lastPanel: PanelId | null = null;
  private legendUnits: UnitSystem | null = null;
  private frameCount = 0;
  /** when the address was last brought up to date, ms */
  private addressAt = 0;

  constructor(
    root: HTMLElement,
    private engines: EngineDefinition[],
  ) {
    this.root = root;
    root.classList.add('app');

    const stageEl = h('div', { class: 'stage' });
    this.bench = new Workbench(stageEl);
    const bench = this.bench;
    if (this.saved.units) bench.units = this.saved.units;
    if (this.saved.sound === false) bench.audio.wanted = false;
    if (this.saved.backdrop) bench.setBackdrop(this.saved.backdrop);

    this.controls = new ControlsPanel(bench, 'main', 'dock-controls');
    this.side = new SidePanel(bench, engines, (def) => void bench.load(def));
    this.side.onHighlight = (ids) => {
      // with the controls put away, their button says that the step in hand is about one of them
      toggleClass(root, 'controls-wanted', this.controls.highlight(ids));
      this.side.environment.highlight(ids);
    };
    this.gauges.onNote = (text) => this.toast({ kind: 'message', level: 'info', text });
    this.topbar = new TopBar(bench, {
      openEngines: () => {
        this.setPanel('side', true);
        this.side.showTab('engine');
      },
      togglePanel: (id) => this.setPanel(id, !this.panelOpen(id)),
      toggleSound: () => {
        const on = !bench.audio.wanted;
        bench.audio.setWanted(on);
        if (on) void bench.audio.start();
        this.save({ sound: on });
        this.topbar.refreshSound();
      },
      toggleUnits: () => {
        bench.setUnits(bench.units === 'metric' ? 'imperial' : 'metric');
      },
    });

    this.loading.append(h('div', { class: 'loading-box', attrs: { role: 'status' } }, this.loadingName, this.loadingLabel, h('div', { class: 'loading-bar' }, h('i')), this.reload));
    this.card.hidden = true;
    this.legend.hidden = true;
    this.suspects.hidden = true;

    const viewport = h(
      'main',
      { class: 'viewport' },
      stageEl,
      h('div', { class: 'overlay top-strip' }, h('div', { class: 'hud-slot' }, this.hudFold, this.hudSlot), h('div', { class: 'warnings-slot' }, this.gauges.warnings)),
      this.card,
      h('div', { class: 'overlay bottom-left' }, this.legend, this.suspects, this.status),
      this.hint,
      this.toasts,
      this.tooltip,
      this.loading,
    );
    const instruments = h('aside', { class: 'instruments', attrs: { 'aria-label': 'Instruments' } }, this.gauges.el);
    const dock = h('footer', { class: 'dock', attrs: { 'aria-label': 'Engine controls' } }, this.controls.el);
    root.append(this.topbar.el, this.side.el, viewport, instruments, dock);
    this.foldHud(true);
    this.arrangePanels();
    this.small.addEventListener('change', () => this.arrangePanels());

    stageEl.addEventListener('pointerdown', () => this.hint.classList.add('gone'), { once: true });
    setTimeout(() => this.hint.classList.add('gone'), 20000);
    // browsers only allow sound after a gesture: take the first one, wherever it lands
    const wake = () => void bench.audio.start();
    window.addEventListener('pointerdown', wake, { capture: true });
    window.addEventListener('keydown', wake, { capture: true });
    bench.audio.onChange(() => this.topbar.refreshSound());
    window.addEventListener('keydown', (e) => this.onKey(e));

    bench.on('loading', (def) => {
      setText(this.loadingName, def.name);
      setText(this.loadingLabel, 'Clearing the bench');
      this.loading.classList.remove('gone', 'failed');
    });
    bench.on('failed', (def) => {
      this.failed = def;
      setText(this.loadingName, `${def.name} could not be loaded`);
      setText(this.loadingLabel, 'The connection may be down, or the site has been updated since you opened it. Reload the page to try again, or pick another engine.');
      this.loading.classList.add('failed');
    });
    bench.on('progress', (label) => setText(this.loadingLabel, label));
    bench.on('loaded', (instance) => {
      const def = bench.definition!;
      this.controls.build(def);
      this.gauges.build(def);
      this.side.build(def, instance);
      this.hudSlot.replaceChildren();
      if (instance.view.hud) this.hudSlot.append(instance.view.hud);
      this.legendUnits = null;
      this.controls.sync(instance.sim, bench.units);
      this.topbar.refresh();
      this.refreshSettings();
      this.loading.classList.add('gone');
      document.title = `${def.name} · Engine Workbench`;
      if (this.saved.engine !== def.id) this.save({ engine: def.id });
    });
    bench.on('unloaded', () => {
      this.side.build(null, null);
      this.hudSlot.replaceChildren();
      this.showCard(null);
      this.toasts.replaceChildren();
    });
    bench.on('message', (m) => this.toast(m));
    bench.on('inputs', () => {
      const sim = bench.instance?.sim;
      if (sim) this.controls.sync(sim, bench.units);
    });
    bench.on('hover', ({ info, x, y }) => this.showTooltip(info, x, y));
    bench.on('select', (info) => this.showCard(info));
    bench.on('script', () => {
      this.side.scriptChanged();
      this.topbar.refresh();
    });
    bench.on('mystery', (m) => {
      this.side.mysteryChanged();
      // once it is out, the records show when it came
      this.gauges.mark(m?.state === 'over' && m.setInAt >= 0 ? { time: m.setInAt, label: 'the fault' } : null);
      this.showLive();
      this.refreshStatus();
    });
    bench.on('settings', () => {
      this.topbar.refresh();
      this.side.refresh();
      this.refreshSettings();
      if (bench.backdrop !== (this.saved.backdrop ?? DEFAULT_BACKDROP)) this.save({ backdrop: bench.backdrop });
      if (bench.units !== (this.saved.units ?? 'metric')) this.save({ units: bench.units });
    });
    bench.on('frame', () => this.onFrame());
  }

  /**
   * Put an engine on the bench: the one named in the address (`?engine=turbojet`),
   * looked at as the address says, else the one that was there last time, else the
   * first that can be loaded.
   */
  async start(): Promise<void> {
    const ready = this.engines.filter((e) => e.status === 'available' && e.create);
    const { engine, look } = readAddress(location.search);
    const asked = ready.find((e) => e.id === engine);
    const first = asked ?? ready.find((e) => e.id === this.saved.engine) ?? ready[0];
    if (!first) return;
    await this.bench.load(first);
    if (asked && this.bench.definition === asked) this.bench.lookAs(look);
  }

  /** Keep the address in step with what is on the screen: twice a second and no more, for browsers take it ill to have it changed all the time. */
  private followAddress(): void {
    const { bench } = this;
    const now = performance.now();
    if (!bench.definition || now - this.addressAt < 500) return;
    this.addressAt = now;
    const query = writeAddress(location.search, bench.definition.id, bench.look());
    if (query !== location.search) this.putAddress(query);
  }

  private putAddress(query: string): void {
    try {
      history.replaceState(history.state, '', `${location.pathname}${query}${location.hash}`);
    } catch {
      // a browser that finds it changes too often: it will do the next time
    }
  }

  /** Fetch the page anew, with the engine that would not load. */
  private reloadPage(): void {
    if (this.failed) {
      this.save({ engine: this.failed.id });
      // the address names an engine too, and it goes before the one remembered
      this.putAddress(writeAddress(location.search, this.failed.id, {}));
    }
    location.reload();
  }

  // ───────────────────────────── panels ─────────────────────────────

  private showMystery(): void {
    this.setPanel('side', true);
    this.side.showMystery();
  }

  private panelOpen(id: PanelId): boolean {
    return !this.root.classList.contains(HIDDEN[id]);
  }

  /** The top bar's buttons say which panels are showing. */
  private showPanels(): void {
    this.topbar.setPanels({ side: this.panelOpen('side'), inst: this.panelOpen('inst'), dock: this.panelOpen('dock') });
  }

  /** Show or put away one of the panels round the view. On a small screen opening one puts the others away. */
  private setPanel(id: PanelId, open: boolean): void {
    for (const p of PANELS) {
      if (p === id) this.root.classList.toggle(HIDDEN[p], !open);
      else if (open && this.small.matches) this.root.classList.add(HIDDEN[p]);
    }
    if (open) this.lastPanel = id;
    // the hint would stand over what was just opened
    if (open && this.small.matches) this.hint.classList.add('gone');
    this.showPanels();
  }

  /**
   * The panels a screen of this size starts with, at first and when it changes
   * kind (a phone turned round stays a phone). A large one has the controls and
   * the instruments, and the settings where there is the width; a small one has
   * the view to itself, or keeps the one panel that was opened last.
   */
  private arrangePanels(): void {
    const small = this.small.matches;
    const kept = small && this.lastPanel && this.panelOpen(this.lastPanel) ? this.lastPanel : null;
    for (const id of PANELS) this.root.classList.toggle(HIDDEN[id], small ? id !== kept : id === 'side' && window.innerWidth < 1180);
    this.showPanels();
  }

  /** Fold or unfold the engine's own display. It only shows on a small screen (see styles.css). */
  private foldHud(folded: boolean): void {
    this.hudFolded = folded;
    if (!folded) this.hint.classList.add('gone');
    toggleClass(this.root, 'hud-folded', folded);
    this.hudFold.setAttribute('aria-expanded', String(!folded));
    this.hudFold.title = folded ? "Show the engine's own display" : "Fold the engine's own display away";
  }

  // ───────────────────────────── per frame ─────────────────────────────

  private onFrame(): void {
    const bench = this.bench;
    const inst = bench.instance;
    if (!inst) return;
    const n = this.frameCount++;
    const sim = inst.sim;
    if (n % 2 === 0) this.gauges.update(sim, bench.units);
    if (n % 4 === 1) this.controls.sync(sim, bench.units);
    this.followAddress();
    if (n % 8 === 3) {
      this.side.sync(sim, bench.units);
      this.topbar.tick(sim);
      this.refreshStatus();
      this.showLive();
    }
  }

  /** What the part picked is doing. With a fault hidden, that would tell on it. */
  private showLive(): void {
    const live = this.selected?.live;
    if (live) setText(this.cardLive, this.bench.secretive ? 'The bench keeps to itself what this part is doing while it hides a fault.' : live(this.bench.units));
  }

  private refreshStatus(): void {
    const bench = this.bench;
    const parts: string[] = [];
    if (bench.paused) parts.push('Paused');
    else if (bench.timeScale < 1) parts.push(`Slow motion, 1/${Math.round(1 / bench.timeScale)} speed`);
    else if (bench.timeScale > 1) parts.push(`Time running ${bench.timeScale}× faster`);
    const s = bench.instance?.view.statusText?.() ?? '';
    if (s && !bench.paused) parts.push(s);
    setText(this.status, parts.join('  ·  '));
    toggleClass(this.status, 'empty', parts.length === 0);
    this.suspects.hidden = !bench.secretive;
  }

  private refreshSettings(): void {
    const bench = this.bench;
    const view = bench.instance?.view;
    this.legend.hidden = !bench.thermal || !view;
    if (view && bench.thermal && this.legendUnits !== bench.units) {
      this.legendUnits = bench.units;
      const [lo, hi] = view.thermalRange;
      const bar = h('div', { class: 'legend-bar', style: { background: thermalGradientCss() } });
      const marks = h('div', { class: 'legend-marks' });
      for (const t of LEGEND_MARKS) {
        if (t < lo || t > hi) continue;
        marks.append(h('span', { text: formatValue(t, 'temperature', bench.units, 0), style: { left: `${(thermalPosition(t, lo, hi) * 100).toFixed(1)}%` } }));
      }
      this.legend.replaceChildren(h('div', { class: 'legend-title', text: 'Temperature' }), bar, marks);
    }
    this.refreshStatus();
    this.showLive();
  }

  // ───────────────────────────── overlays ─────────────────────────────

  private showTooltip(info: PartInfo | null, x: number, y: number): void {
    const tip = this.tooltip;
    if (!info) {
      tip.classList.remove('on');
      return;
    }
    if (tip.dataset.part !== info.id) {
      tip.dataset.part = info.id;
      tip.replaceChildren(h('b', { text: info.name }), h('span', { text: info.system }));
    }
    const host = tip.parentElement!;
    const w = tip.offsetWidth || 160;
    const left = Math.min(host.clientWidth - w - 8, x + 16);
    const top = Math.min(host.clientHeight - 48, y + 18);
    tip.style.transform = `translate(${Math.max(8, left).toFixed(0)}px, ${Math.max(8, top).toFixed(0)}px)`;
    tip.classList.add('on');
  }

  private showCard(info: PartInfo | null): void {
    this.selected = info;
    const card = this.card;
    card.hidden = !info;
    if (!info) return;
    if (info.live) this.showLive();
    else setText(this.cardLive, '');
    this.cardLive.hidden = !info.live;
    card.replaceChildren(
      h('div', { class: 'part-head' }, h('div', {}, h('div', { class: 'part-system', text: info.system }), h('h2', { class: 'part-name', text: info.name })), h('button', { class: 'icon-button', title: 'Close', attrs: { type: 'button', 'aria-label': 'Close' }, on: { click: () => this.bench.select(null) } }, icon(ICONS.close, 14))),
      h('p', { class: 'part-text', text: info.description }),
      this.cardLive,
    );
  }

  private toast(m: SimMessage): void {
    for (const old of Array.from(this.toasts.children) as HTMLElement[]) {
      if (old.dataset.text === m.text) old.remove();
    }
    const el = h('div', { class: `toast ${m.level}`, attrs: { 'data-text': m.text }, title: 'Click to dismiss' }, icon(TOAST_ICON[m.level], 16), h('span', { text: m.text }));
    const remove = () => {
      el.classList.add('gone');
      setTimeout(() => el.remove(), 250);
    };
    el.addEventListener('click', remove);
    setTimeout(remove, m.level === 'alert' ? 12000 : m.level === 'warn' ? 9000 : 6500);
    this.toasts.append(el);
    while (this.toasts.children.length > 4) this.toasts.firstElementChild!.remove();
  }

  // ───────────────────────────── misc ─────────────────────────────

  private onKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    const tag = t?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || t?.getAttribute('role') === 'slider') return;
    if (e.key === ' ') {
      this.bench.setPaused(!this.bench.paused);
      e.preventDefault();
    } else if (e.key === '.') {
      this.bench.stepFine();
      e.preventDefault();
    }
  }

  private save(patch: Saved): void {
    this.saved = { ...this.saved, ...patch };
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.saved));
    } catch {
      // private browsing: settings just do not persist
    }
  }
}
