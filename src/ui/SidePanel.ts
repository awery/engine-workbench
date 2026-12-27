import { forget } from '../core/memory';
import { Mystery } from '../core/Mystery';
import { cutRange, type Workbench } from '../core/Workbench';
import { CATEGORY_LABELS, FUEL_LABELS, type Checklist, type EngineCategory, type EngineDefinition, type EngineInstance, type EngineSim, type UnitSystem } from '../core/types';
import { ControlsPanel } from './Controls';
import { h, icon, ICONS, setText, toggleClass } from './dom';
import { CATEGORY_ICONS, ENGINE_PICTURES, FUEL_ICONS } from './engineIcons';
import { MysteryBox } from './MysteryBox';

export type TabId = 'view' | 'procedures' | 'conditions' | 'engine';

const TABS: { id: TabId; label: string }[] = [
  { id: 'view', label: 'View' },
  { id: 'procedures', label: 'Procedures' },
  { id: 'conditions', label: 'Conditions' },
  { id: 'engine', label: 'Engine' },
];

/** Backdrops for the test cell, from the dark studio the bench starts with to full daylight. */
const BACKDROPS: { name: string; color: string }[] = [
  { name: 'Night', color: '#12161b' },
  { name: 'Slate', color: '#2b333d' },
  { name: 'Steel', color: '#5b6672' },
  { name: 'Mist', color: '#aab4be' },
  { name: 'Daylight', color: '#dfe5ea' },
  { name: 'Paper', color: '#f1eee8' },
];

interface Check {
  el: HTMLElement;
  input: HTMLInputElement;
}

/** A labelled checkbox. `swatch` adds a colour chip, for legends. */
function check(label: string, hint: string | undefined, onChange: (on: boolean) => void, swatch?: string): Check {
  const input = h('input', { attrs: { type: 'checkbox' } });
  input.addEventListener('change', () => onChange(input.checked));
  const el = h('label', { class: 'check', title: hint ?? '' }, input, h('span', { class: 'check-box' }, icon(ICONS.check, 12)), swatch ? h('i', { class: 'swatch', style: { background: swatch } }) : null, h('span', { class: 'check-label', text: label }));
  return { el, input };
}

function section(title: string, ...children: (Node | null)[]): HTMLElement {
  return h('section', { class: 'panel-section' }, h('h3', { class: 'group-title', text: title }), ...children);
}

/**
 * The panel beside the viewport: how the engine is shown, the operating
 * procedures, the conditions and faults, and the engine itself.
 */
export class SidePanel {
  readonly el: HTMLElement;
  /** the environment sliders, built from the engine's control specs */
  readonly environment: ControlsPanel;
  /** called with the control ids the current procedure step is about */
  onHighlight: (ids: string[]) => void = () => {};

  private tab: TabId = 'view';
  private tabButtons = new Map<TabId, HTMLButtonElement>();
  private pages = new Map<TabId, HTMLElement>();

  // view page
  private cutButtons = new Map<string, HTMLButtonElement>();
  private cutDescription = h('p', { class: 'note' });
  private cutSlider = h('input', { class: 'slider', attrs: { type: 'range', 'aria-label': 'Position of the cut' } });
  private cutSliderRow = h('div', { class: 'slider-control' });
  private cutValue = h('span', { class: 'control-value' });
  private internals: Check;
  private ghost = h('input', { class: 'slider', attrs: { type: 'range', min: '0.06', max: '1', step: '0.01', 'aria-label': 'Opacity of the casings' } });
  private ghostValue = h('span', { class: 'control-value' });
  private thermal: Check;
  private labels: Check;
  private imperial: Check;
  private flowChecks = new Map<string, Check>();
  private optionChecks: { get: () => boolean; check: Check }[] = [];
  private flowList = h('div', { class: 'check-list' });
  private optionList = h('div', { class: 'check-list' });
  private cutList = h('div', { class: 'option-list', attrs: { role: 'radiogroup', 'aria-label': 'Cutaway' } });
  private backdropButtons = new Map<string, HTMLButtonElement>();
  private backdropName = h('span', { class: 'control-value' });
  private backdropCustom = h('input', { attrs: { type: 'color', 'aria-label': 'Custom backdrop colour' } });
  private backdropCustomWrap = h('label', { class: 'backdrop-swatch custom', title: 'Pick any colour' }, this.backdropCustom, icon(ICONS.plus, 12));

  // procedures page
  private checklist: Checklist | null = null;
  private listButtons = new Map<string, HTMLButtonElement>();
  private listPicker = h('div', { class: 'chips', attrs: { role: 'radiogroup', 'aria-label': 'Procedure' } });
  private listDescription = h('p', { class: 'note' });
  private stepsEl = h('ol', { class: 'steps' });
  private stepEls: HTMLElement[] = [];
  private runButton = h('button', { class: 'button primary', attrs: { type: 'button' } });
  private stepState = '';
  private opened = -1;
  /** steps of the chosen procedure completed so far, in order */
  private progress = 0;
  private autoRunning = false;
  private lastSimTime = 0;
  private complete = h('p', { class: 'note procedure-complete' }, icon(ICONS.good, 14), h('span', { text: 'Procedure complete.' }));

  // conditions page
  private faultRows = new Map<string, { row: HTMLElement; check: Check }>();
  private faultList = h('div', { class: 'faults' });
  private mystery: MysteryBox;
  /** the search for a hidden fault takes the place of these */
  private openFaults = h('div');
  private hide = h('button', { class: 'button primary', attrs: { type: 'button' }, on: { click: () => this.bench.startMystery() } }, h('span', { text: 'Hide a fault from me' }));
  /** whether the engine ran when the search was last written */
  private ranThen = false;

  // engine page
  private enginePage = h('div', { class: 'panel-page' });
  /** folds the description and figures of the engine on the bench, so that a small screen shows the list of engines under them */
  private detailsFold = h('button', { class: 'fold-button', attrs: { type: 'button', 'aria-controls': 'engine-details' }, on: { click: () => this.foldDetails(!this.detailsFolded) } }, h('span', { text: 'Details' }), icon(ICONS.chevron, 14));
  private detailsFolded = true;

  constructor(
    private bench: Workbench,
    private engines: EngineDefinition[],
    private onPickEngine: (def: EngineDefinition) => void,
  ) {
    this.environment = new ControlsPanel(bench, 'environment', 'environment-controls');
    this.mystery = new MysteryBox(bench);

    const tablist = h('div', { class: 'tabs', attrs: { role: 'tablist' } });
    for (const t of TABS) {
      const b = h('button', { class: 'tab', text: t.label, attrs: { type: 'button', role: 'tab', id: `tab-${t.id}`, 'aria-controls': `page-${t.id}` }, on: { click: () => this.showTab(t.id) } });
      this.tabButtons.set(t.id, b);
      tablist.append(b);
    }

    // ── view ──
    this.internals = check('Cut through the moving parts too', 'Section the pistons, crankshaft and valves along with the casings.', (on) => bench.setCutInternals(on));
    this.thermal = check('Temperature colours', 'Colour every part by its temperature instead of its material.', (on) => bench.setThermal(on));
    this.labels = check('Part names', 'Label the main parts in the view.', (on) => bench.setLabels(on));
    // the top bar's units button, for a bar too narrow to hold it (styles.css shows the one or the other)
    this.imperial = check('Imperial units', 'Show figures in imperial units instead of metric ones.', (on) => bench.setUnits(on ? 'imperial' : 'metric'));
    this.imperial.el.classList.add('narrow-only');
    this.cutSlider.addEventListener('input', () => {
      bench.setCutOffset(Number(this.cutSlider.value));
      this.syncCutSlider();
    });
    this.cutSliderRow.append(h('div', { class: 'slider-head' }, h('span', { class: 'control-label', text: 'Move the cut' }), this.cutValue), this.cutSlider);
    this.ghost.value = '1';
    this.ghost.addEventListener('input', () => {
      bench.setGhost(Number(this.ghost.value));
      this.syncGhost();
    });
    const xray = check('Show flows hidden behind metal', 'Draw the particles faintly where a part is in the way, so a flow can be followed through the engine.', (on) => bench.setXray(on));
    xray.input.checked = bench.flows.xray;
    const backdropRow = h('div', { class: 'backdrop-swatches', attrs: { role: 'radiogroup', 'aria-label': 'Backdrop' } });
    for (const b of BACKDROPS) {
      const button = h('button', {
        class: 'backdrop-swatch',
        title: b.name,
        style: { background: b.color },
        attrs: { type: 'button', role: 'radio', 'aria-label': b.name },
        on: { click: () => bench.setBackdrop(b.color) },
      });
      this.backdropButtons.set(b.color, button);
      backdropRow.append(button);
    }
    this.backdropCustom.addEventListener('input', () => bench.setBackdrop(this.backdropCustom.value));
    backdropRow.append(this.backdropCustomWrap);
    const backdrop = h(
      'div',
      { class: 'slider-control', title: 'The colour of the test cell behind the engine. A paler one also lights the engine more.' },
      h('div', { class: 'slider-head' }, h('span', { class: 'control-label', text: 'Backdrop' }), this.backdropName),
      backdropRow,
    );
    const viewPage = h(
      'div',
      { class: 'panel-page' },
      section(
        'Cutaway',
        this.cutList,
        this.cutDescription,
        this.cutSliderRow,
        this.internals.el,
        h('div', { class: 'slider-control', title: 'Turn the casings to glass to see the whole mechanism at once.' }, h('div', { class: 'slider-head' }, h('span', { class: 'control-label', text: 'Casing opacity' }), this.ghostValue), this.ghost),
        h('button', { class: 'button', attrs: { type: 'button' }, on: { click: () => bench.resetCamera() } }, icon(ICONS.camera, 14), h('span', { text: 'Reset the camera' })),
      ),
      section('Flows', this.flowList, xray.el),
      section('Display', backdrop, this.thermal.el, this.labels.el, this.optionList, this.imperial.el),
    );

    // ── procedures ──
    this.runButton.addEventListener('click', () => {
      if (this.bench.script.checklist) this.bench.stopScript();
      else if (this.checklist) void this.bench.runChecklist(this.checklist);
    });
    const procPage = h(
      'div',
      { class: 'panel-page' },
      section('Procedures', this.listPicker, this.listDescription, this.stepsEl, this.complete, h('div', { class: 'button-row' }, this.runButton), h('p', { class: 'note', text: 'Or work through the steps yourself: the control for the next step is outlined in the panel below.' })),
    );

    // ── conditions ──
    const clearFaults = h('button', {
      class: 'button',
      text: 'Clear all faults',
      attrs: { type: 'button' },
      on: {
        click: () => {
          for (const id of this.faultRows.keys()) this.bench.setFault(id, false);
          this.syncFaults();
        },
      },
    });
    this.openFaults.append(
      h('p', { class: 'note', text: 'Break something and see what it does to the gauges and to the way the engine runs. Or let the bench hide a fault, and find out which it is.' }),
      h('div', { class: 'button-row' }, this.hide),
      this.faultList,
      h('div', { class: 'button-row' }, clearFaults),
    );
    const condPage = h(
      'div',
      { class: 'panel-page' },
      section('Conditions', this.environment.el),
      section('Faults', this.openFaults, this.mystery.el),
    );

    const pages: [TabId, HTMLElement][] = [
      ['view', viewPage],
      ['procedures', procPage],
      ['conditions', condPage],
      ['engine', this.enginePage],
    ];
    const body = h('div', { class: 'side-body' });
    for (const [id, page] of pages) {
      page.id = `page-${id}`;
      page.setAttribute('role', 'tabpanel');
      page.setAttribute('aria-labelledby', `tab-${id}`);
      this.pages.set(id, page);
      body.append(page);
    }
    this.el = h('aside', { class: 'side', attrs: { 'aria-label': 'Workbench settings' } }, tablist, body);
    this.showTab('view');
    this.foldDetails(true);
    this.buildEnginePage(null);
  }

  showTab(id: TabId): void {
    this.tab = id;
    for (const [tid, b] of this.tabButtons) {
      const on = tid === id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
    for (const [tid, page] of this.pages) page.hidden = tid !== id;
    this.stepState = '';
  }

  /** Go to the search for the hidden fault. */
  showMystery(): void {
    this.showTab('conditions');
    this.mystery.show();
  }

  /** Rebuild everything that depends on the engine on the bench. */
  build(def: EngineDefinition | null, instance: EngineInstance | null): void {
    const bench = this.bench;
    this.buildEnginePage(def);
    this.cutButtons.clear();
    this.cutList.replaceChildren();
    this.flowChecks.clear();
    this.flowList.replaceChildren();
    this.optionChecks = [];
    this.optionList.replaceChildren();
    this.listButtons.clear();
    this.listPicker.replaceChildren();
    this.faultRows.clear();
    this.faultList.replaceChildren();
    this.checklist = null;
    this.stepsEl.replaceChildren();
    this.stepEls = [];
    if (!def || !instance) return;

    // cutaway presets
    const addCut = (id: string, label: string) => {
      const b = h('button', { class: 'option', text: label, attrs: { type: 'button', role: 'radio' }, on: { click: () => bench.setCut(id || null) } });
      this.cutButtons.set(id, b);
      this.cutList.append(b);
    };
    addCut('', 'Whole engine');
    for (const p of instance.view.cutPresets) addCut(p.id, p.label);

    // flows
    for (const g of instance.view.flowGroups) {
      const c = check(g.label, undefined, (on) => bench.setFlowGroup(g.id, on), g.color);
      c.input.checked = bench.flowOn.get(g.id) ?? g.defaultOn;
      this.flowChecks.set(g.id, c);
      this.flowList.append(c.el);
    }

    // engine-specific display options
    for (const o of instance.view.options ?? []) {
      const c = check(o.label, o.hint, (on) => o.set(on));
      this.optionChecks.push({ get: o.get, check: c });
      this.optionList.append(c.el);
    }

    // procedures
    for (const list of def.checklists ?? []) {
      const b = h('button', { class: 'chip', text: list.title, attrs: { type: 'button', role: 'radio' }, on: { click: () => this.pickChecklist(list) } });
      this.listButtons.set(list.id, b);
      this.listPicker.append(b);
    }
    if (def.checklists?.length) this.pickChecklist(def.checklists[0]);

    // conditions and faults
    this.environment.build(def);
    for (const f of def.faults ?? []) {
      const c = check(f.label, undefined, (on) => {
        bench.setFault(f.id, on);
        this.syncFaults();
      });
      const row = h('div', { class: 'fault' }, c.el, h('p', { class: 'fault-text', text: f.description }), h('p', { class: 'fault-symptoms' }, h('b', { text: 'What to look for: ' }), f.symptoms));
      this.faultRows.set(f.id, { row, check: c });
      this.faultList.append(row);
    }
    this.hide.hidden = !Mystery.candidates(def.faults).length;
    this.mysteryChanged();
    this.refresh();
  }

  /** A fault was hidden or named, or the search is over. */
  mysteryChanged(): void {
    this.ranThen = this.mystery.running;
    this.mystery.build();
    this.openFaults.hidden = !!this.bench.mystery;
    // a procedure that puts a fault in would spoil the search
    const secretive = this.bench.secretive;
    const lists = this.bench.definition?.checklists ?? [];
    for (const list of lists) this.listButtons.get(list.id)!.hidden = secretive && !!list.setsFault;
    if (secretive && this.checklist?.setsFault) this.pickChecklist(lists[0]);
  }

  /** Bring the switches in line with the bench (after a preset, a reset, ...). */
  refresh(): void {
    const bench = this.bench;
    const cutId = bench.cut?.id ?? '';
    for (const [id, b] of this.cutButtons) {
      const on = id === cutId;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    setText(this.cutDescription, bench.cut?.description ?? 'The engine as it stands on the test bench. Pick a cut to open it up.');
    const preset = bench.cut;
    this.cutSliderRow.hidden = !preset;
    this.internals.el.hidden = !preset;
    if (preset) {
      const [lo, hi] = cutRange(preset);
      this.cutSlider.min = String(lo);
      this.cutSlider.max = String(hi);
      this.cutSlider.step = '0.001';
      this.cutSlider.value = String(bench.cutaway.offset);
      this.syncCutSlider();
    }
    this.internals.input.checked = bench.cutaway.cutInternals;
    this.ghost.value = String(bench.cutaway.ghost);
    this.syncGhost();
    this.thermal.input.checked = bench.thermal;
    this.labels.input.checked = bench.labels;
    this.imperial.input.checked = bench.units === 'imperial';
    const named = BACKDROPS.find((b) => b.color === bench.backdrop);
    for (const [color, b] of this.backdropButtons) {
      const on = color === bench.backdrop;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    this.backdropCustomWrap.classList.toggle('on', !named);
    this.backdropCustomWrap.style.background = named ? '' : bench.backdrop;
    this.backdropCustomWrap.style.color = named ? '' : bench.stage.lightness > 0.5 ? '#20242a' : '#efefef';
    if (this.backdropCustom.value !== bench.backdrop) this.backdropCustom.value = bench.backdrop;
    setText(this.backdropName, named ? named.name : `Custom ${bench.backdrop}`);
    for (const [id, c] of this.flowChecks) c.input.checked = bench.flowOn.get(id) ?? false;
    for (const o of this.optionChecks) o.check.input.checked = o.get();
    this.syncFaults();
    this.syncRunButton();
  }

  /** Called a few times a second with the running simulation. */
  sync(sim: EngineSim, units: UnitSystem): void {
    if (this.tab === 'conditions') this.environment.sync(sim, units);
    if (this.bench.secretive && this.mystery.running !== this.ranThen) this.mysteryChanged();
    this.syncSteps(sim);
  }

  /** The automatic run started, moved on or ended. */
  scriptChanged(): void {
    if (this.bench.secretive) this.mysteryChanged();
    const running = this.bench.script.checklist;
    if (running && running !== this.checklist) this.pickChecklist(running);
    // an automatic run starts the list from the top
    if (running && !this.autoRunning) this.progress = 0;
    this.autoRunning = !!running;
    this.stepState = '';
    this.syncRunButton();
  }

  // ───────────────────────────── internals ─────────────────────────────

  private syncCutSlider(): void {
    const preset = this.bench.cut;
    if (!preset) return;
    const v = Number(this.cutSlider.value);
    const lo = Number(this.cutSlider.min);
    const hi = Number(this.cutSlider.max);
    this.cutSlider.style.setProperty('--fill', `${(((v - lo) / (hi - lo)) * 100).toFixed(1)}%`);
    // the slider moves in steps: where the preset's own place falls between two of them, the nearer one is that place
    const moved = v - preset.planes[0].offset;
    const mm = Math.abs(moved) > Number(this.cutSlider.step) * 0.51 ? Math.round(moved * 1000) : 0;
    setText(this.cutValue, `${mm > 0 ? '+' : mm < 0 ? '−' : ''}${Math.abs(mm)} mm`);
  }

  private syncGhost(): void {
    const v = Number(this.ghost.value);
    this.ghost.style.setProperty('--fill', `${(((v - 0.06) / 0.94) * 100).toFixed(1)}%`);
    setText(this.ghostValue, v >= 0.995 ? 'Solid' : `${Math.round(v * 100)}%`);
  }

  private syncFaults(): void {
    const sim = this.bench.instance?.sim;
    for (const [id, f] of this.faultRows) {
      const on = !!sim?.faults[id];
      f.check.input.checked = on;
      toggleClass(f.row, 'on', on);
    }
  }

  private syncRunButton(): void {
    const running = !!this.bench.script.checklist;
    this.runButton.replaceChildren(icon(running ? ICONS.stop : ICONS.play, 14), h('span', { text: running ? 'Stop the automatic run' : 'Do it for me' }));
    toggleClass(this.runButton, 'primary', !running);
  }

  private pickChecklist(list: Checklist): void {
    this.checklist = list;
    // a procedure picked starts from nothing seen; one that is running keeps what it has seen
    const sim = this.bench.instance?.sim;
    if (sim && !this.bench.script.checklist) forget(sim);
    for (const [id, b] of this.listButtons) {
      const on = id === list.id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    setText(this.listDescription, list.description);
    this.stepsEl.replaceChildren();
    this.stepEls = [];
    this.opened = -1;
    this.progress = 0;
    list.steps.forEach((step, k) => {
      const marker = h('span', { class: 'step-marker' }, h('span', { class: 'step-number', text: String(k + 1) }), icon(ICONS.check, 12));
      const text = h('div', { class: 'step-text' }, h('span', { text: step.text }), step.detail ? h('p', { class: 'step-detail', text: step.detail }) : null);
      const li = h('li', { class: 'step' }, marker, text);
      if (step.detail) {
        li.classList.add('has-detail');
        li.addEventListener('click', () => {
          this.opened = this.opened === k ? -1 : k;
          this.stepState = '';
        });
      }
      this.stepEls.push(li);
      this.stepsEl.append(li);
    });
    this.stepState = '';
  }

  /**
   * A procedure is worked through in order: a step is ticked once it and all
   * the steps before it have been satisfied, and it stays ticked afterwards
   * (the run-up ends at idle, which does not undo the 1800 rpm check).
   */
  private syncSteps(sim: EngineSim): void {
    const list = this.checklist;
    if (!list) return;
    const script = this.bench.script;
    const auto = script.checklist === list;
    // the bench was reset: start again
    if (sim.time < this.lastSimTime) this.progress = 0;
    this.lastSimTime = sim.time;
    if (auto) this.progress = Math.max(this.progress, script.step);
    const limit = auto ? script.step + 1 : list.steps.length;
    while (this.progress < Math.min(limit, list.steps.length) && list.steps[this.progress].done(sim)) this.progress++;
    const n = list.steps.length;
    const current = this.progress < n ? this.progress : -1;
    const visible = this.tab === 'procedures' || auto;
    const state = `${this.progress}|${this.opened}|${visible}|${auto}`;
    if (state === this.stepState) return;
    this.stepState = state;
    this.stepEls.forEach((li, k) => {
      toggleClass(li, 'done', k < this.progress);
      toggleClass(li, 'current', k === current);
      toggleClass(li, 'open', k === current || k === this.opened);
      if (k === current) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
    this.complete.hidden = current !== -1;
    this.onHighlight(visible && current >= 0 ? (list.steps[current].controls ?? []) : []);
  }

  /** Fold or unfold what is written about the engine on the bench. It only shows on a small screen (see styles.css). */
  private foldDetails(folded: boolean): void {
    this.detailsFolded = folded;
    toggleClass(this.enginePage, 'details-folded', folded);
    this.detailsFold.setAttribute('aria-expanded', String(!folded));
  }

  private buildEnginePage(current: EngineDefinition | null): void {
    const page = this.enginePage;
    page.replaceChildren();
    if (current) {
      const specs = h('dl', { class: 'specs' });
      for (const s of current.specs) specs.append(h('dt', { text: s.label }), h('dd', { text: s.value }));
      page.append(
        section(
          'On the bench',
          h('div', { class: 'engine-head' }, h('h2', { class: 'engine-name', text: current.name }), this.detailsFold),
          h('div', { class: 'engine-details', attrs: { id: 'engine-details' } }, h('p', { class: 'note', text: current.summary }), specs),
        ),
      );
    }
    const groups = new Map<EngineCategory, EngineDefinition[]>();
    for (const e of this.engines) {
      const g = groups.get(e.category) ?? [];
      g.push(e);
      groups.set(e.category, g);
    }
    const list = h('div', { class: 'engine-list' });
    for (const [category, defs] of groups) {
      list.append(h('h4', { class: 'engine-category' }, icon(CATEGORY_ICONS[category], 20), CATEGORY_LABELS[category]));
      // the ones that can be put on the bench first, each lot in the order of the registry
      const ordered = [...defs.filter((d) => d.status !== 'planned'), ...defs.filter((d) => d.status === 'planned')];
      for (const def of ordered) {
        const isCurrent = def.id === current?.id;
        const badge = isCurrent ? 'On the bench' : def.status === 'planned' ? 'Planned' : '';
        const fuel = FUEL_ICONS[def.fuel];
        const picture = ENGINE_PICTURES[def.id];
        const card = h(
          'div',
          { class: `engine-card ${def.status}${isCurrent ? ' current' : ''}` },
          h(
            'div',
            { class: 'engine-card-head' },
            // the name beside it says what it shows
            picture ? h('img', { class: 'engine-picture', attrs: { src: picture, alt: '', width: '360', height: '270', loading: 'lazy', decoding: 'async' } }) : null,
            h(
              'div',
              { class: 'engine-card-title' },
              h('span', { class: 'engine-card-name', text: def.name }),
              h('div', { class: 'engine-fuel', title: 'What it runs on' }, h('span', { class: 'engine-fuel-icon', style: { color: fuel.color } }, icon(fuel.path, 15)), FUEL_LABELS[def.fuel]),
              badge ? h('span', { class: 'badge', text: badge }) : null,
            ),
          ),
          h('p', { class: 'note', text: def.summary }),
        );
        if (def.status === 'planned') {
          const explore = def.specs.find((s) => s.label === 'To explore');
          if (explore) card.append(h('p', { class: 'note explore' }, h('b', { text: 'To explore: ' }), explore.value));
        } else if (!isCurrent) {
          card.append(h('button', { class: 'button', text: 'Put it on the bench', attrs: { type: 'button' }, on: { click: () => this.onPickEngine(def) } }));
        }
        list.append(card);
      }
    }
    page.append(section('Engines', list));
  }
}
