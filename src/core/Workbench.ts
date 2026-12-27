import * as THREE from 'three';
import { AudioBus } from './AudioBus';
import { Cutaway } from './Cutaway';
import { FlowSystem } from './FlowSystem';
import { forget } from './memory';
import { Mystery } from './Mystery';
import { type PartInfo, PartRegistry } from './Parts';
import { Stage } from './Stage';
import { Cancelled, runSteps, ScriptRunner } from './script';
import type { BenchContext, Checklist, CutPreset, EngineDefinition, EngineInstance, FrameInfo, SimEvent, SimMessage, UnitSystem } from './types';

/** State of an automatic checklist run. */
export interface ScriptState {
  checklist: Checklist | null;
  step: number;
}

export interface WorkbenchEvents {
  loading: EngineDefinition;
  progress: string;
  loaded: EngineInstance;
  /** an engine could not be put together; the bench is empty */
  failed: EngineDefinition;
  unloaded: null;
  message: SimMessage;
  frame: FrameInfo;
  /** an input was changed by a script or a reset: controls should re-read the simulation */
  inputs: null;
  hover: { info: PartInfo | null; x: number; y: number };
  select: PartInfo | null;
  script: ScriptState;
  /** a fault was hidden, came, was named or guessed wrongly; or the search for it is over */
  mystery: Mystery | null;
  /** a display or time setting changed */
  settings: null;
}

/** How the engine is looked at: what a link to it has to carry. */
export interface Look {
  /** id of the cutaway, null for the whole engine; left out where it is the one the engine comes with */
  cut?: string | null;
  /** how far the cut has been moved from its own place, m */
  moved?: number;
  /** left out where the camera stands as the cutaway puts it */
  camera?: { position: [number, number, number]; target: [number, number, number] };
}

type Handler<K extends keyof WorkbenchEvents> = (payload: WorkbenchEvents[K]) => void;

/** How far the first plane of a cut can be moved. */
export function cutRange(preset: CutPreset): [number, number] {
  const base = preset.planes[0].offset;
  return preset.range ?? [base - 0.2, base + 0.2];
}

/** Thrown inside an engine being put together when another one has been asked for instead. */
class Superseded extends Error {}

/**
 * The bench itself: owns the 3D stage and the services engines use, loads an
 * engine, and runs the loop that advances its simulation and redraws it.
 * It knows nothing about any particular kind of engine.
 */
export class Workbench {
  readonly stage: Stage;
  readonly cutaway = new Cutaway();
  readonly flows = new FlowSystem();
  readonly parts: PartRegistry;
  readonly audio = new AudioBus();

  definition: EngineDefinition | null = null;
  instance: EngineInstance | null = null;

  /** simulated seconds per real second */
  timeScale = 1;
  paused = false;
  units: UnitSystem = 'metric';
  thermal = false;
  labels = false;
  cut: CutPreset | null = null;
  private cutPoint = new THREE.Vector3();
  readonly flowOn = new Map<string, boolean>();
  script: ScriptState = { checklist: null, step: 0 };
  /** the fault the bench hides, or has hidden and told */
  mystery: Mystery | null = null;
  /** the one hidden last, by engine */
  private lastHidden = new Map<string, string>();

  private runner: ScriptRunner | null = null;
  private handlers = new Map<string, Set<(payload: never) => void>>();
  private last = performance.now();
  private raf = 0;
  private pointer = { x: 0, y: 0, inside: false, moved: false, down: false, downX: 0, downY: 0 };
  private hovered: PartInfo | null = null;
  private selected: PartInfo | null = null;
  private loadToken = 0;
  /** settles when the last load asked for has finished with the bench, one way or another */
  private loading: Promise<void> = Promise.resolve();
  private labelTick = 0;

  constructor(container: HTMLElement) {
    this.stage = new Stage(container);
    this.stage.onResolution = (share) => this.cutaway.setResolution(share);
    this.parts = new PartRegistry(this.cutaway);
    this.stage.scene.add(this.flows.object);
    this.bindPointer(this.stage.renderer.domElement);
    this.raf = requestAnimationFrame(this.frame);
  }

  on<K extends keyof WorkbenchEvents>(event: K, handler: Handler<K>): () => void {
    let set = this.handlers.get(event);
    if (!set) this.handlers.set(event, (set = new Set()));
    set.add(handler as (payload: never) => void);
    return () => set!.delete(handler as (payload: never) => void);
  }

  private emit<K extends keyof WorkbenchEvents>(event: K, payload: WorkbenchEvents[K]): void {
    const set = this.handlers.get(event);
    if (set) for (const h of set) (h as Handler<K>)(payload);
  }

  // ───────────────────────────── engines ─────────────────────────────

  /**
   * Put an engine on the bench in place of the one there. While one is being
   * put together it registers its parts, flows and materials with the bench, so
   * two are never put together at once: a second load waits for the first to stop.
   */
  load(def: EngineDefinition): Promise<void> {
    if (!def.create) return Promise.resolve();
    const token = ++this.loadToken;
    this.unload();
    this.emit('loading', def);
    const build = def.create;
    const turn = this.loading.then(() => this.assemble(def, build, token));
    this.loading = turn.catch(() => {});
    return turn;
  }

  private async assemble(def: EngineDefinition, build: NonNullable<EngineDefinition['create']>, token: number): Promise<void> {
    if (token !== this.loadToken) return;
    const ctx: BenchContext = {
      stage: this.stage,
      cutaway: this.cutaway,
      flows: this.flows,
      parts: this.parts,
      audio: this.audio,
      progress: (label) =>
        new Promise<void>((resolve, reject) => {
          const go = (): void => (token === this.loadToken ? resolve() : reject(new Superseded()));
          if (token === this.loadToken) this.emit('progress', label);
          setTimeout(go, 20);
        }),
    };
    let instance: EngineInstance;
    try {
      instance = await build(ctx);
    } catch (err) {
      this.clearServices();
      if (token !== this.loadToken) return;
      console.error(`${def.name} could not be put on the bench:`, err);
      this.emit('failed', def);
      return;
    }
    if (token !== this.loadToken) {
      instance.view.dispose();
      instance.audio?.dispose();
      this.clearServices();
      return;
    }
    this.definition = def;
    this.instance = instance;
    this.stage.settle();
    this.stage.scene.add(instance.view.root);
    this.parts.setPickRoots([instance.view.root]);
    this.parts.setLabelsVisible(this.labels);
    this.flowOn.clear();
    for (const g of instance.view.flowGroups) {
      this.flowOn.set(g.id, g.defaultOn);
      this.flows.setGroupVisible(g.id, g.defaultOn);
    }
    const first = instance.view.cutPresets[0] ?? null;
    this.applyCut(first);
    const cam = first?.camera ?? instance.view.cameraHome;
    this.stage.jumpTo(cam.position, cam.target);
    instance.view.setThermalView(this.thermal);
    this.last = performance.now();
    this.emit('loaded', instance);
  }

  unload(): void {
    this.stopScript();
    this.endMystery();
    const inst = this.instance;
    if (!inst) return;
    this.stage.scene.remove(inst.view.root);
    inst.view.dispose();
    inst.audio?.dispose();
    this.clearServices();
    this.instance = null;
    this.definition = null;
    this.hovered = this.selected = null;
    this.emit('unloaded', null);
  }

  /** Take back everything an engine has registered with the bench. */
  private clearServices(): void {
    this.flows.clear();
    this.flows.removed = null;
    this.parts.clear();
    this.cutaway.apply(null);
    this.cutaway.unregisterAll();
    this.cut = null;
  }

  // ───────────────────────────── operating ─────────────────────────────

  setInput(id: string, value: number): void {
    this.instance?.sim.setInput(id, value);
  }

  trigger(id: string): void {
    this.instance?.sim.trigger(id);
  }

  setFault(id: string, active: boolean): void {
    this.instance?.sim.setFault(id, active);
  }

  /** Hide a fault: one that shows on the gauges, put in some time after the engine has started to run. */
  startMystery(): void {
    const def = this.definition;
    const sim = this.instance?.sim;
    if (!def?.quick || !sim) return;
    if (this.script.checklist?.setsFault) this.stopScript();
    for (const f of def.faults ?? []) if (sim.faults[f.id]) sim.setFault(f.id, false);
    this.mystery = new Mystery(sim, def.faults ?? [], def.quick.running, this.lastHidden.get(def.id));
    this.emit('mystery', this.mystery);
    this.emit('settings', null);
  }

  /** Name the hidden fault. */
  guess(id: string): ReturnType<Mystery['guess']> | null {
    const m = this.mystery;
    if (!m || m.state === 'over') return null;
    const verdict = m.guess(id);
    this.mysteryMoved(m);
    return verdict;
  }

  /** Have the bench say which fault it has hidden. */
  giveUp(): void {
    if (!this.mystery) return;
    this.mystery.giveUp();
    this.mysteryMoved(this.mystery);
  }

  private mysteryMoved(m: Mystery): void {
    if (m.answer && this.definition) this.lastHidden.set(this.definition.id, m.answer.id);
    this.emit('mystery', m);
    this.emit('settings', null);
  }

  /**
   * No more hidden fault.
   * @param mend take it out of the engine too; otherwise it stays in, like any other
   */
  endMystery(mend = false): void {
    const m = this.mystery;
    if (!m) return;
    m.giveUp();
    if (mend && m.answer) this.setFault(m.answer.id, false);
    this.mysteryMoved(m);
    this.mystery = null;
    this.emit('mystery', null);
    this.emit('settings', null);
  }

  /** A fault is hidden, or about to be: the bench keeps to itself what would give it away. */
  get secretive(): boolean {
    return !!this.mystery && this.mystery.state !== 'over';
  }

  /** Back to a cold, stopped, healthy engine. */
  reset(): void {
    if (!this.instance) return;
    this.stopScript();
    // a search that is over ends with it; one that goes on starts anew (see `Mystery.tick`)
    if (this.mystery?.state === 'over') this.endMystery();
    this.instance.sim.reset();
    forget(this.instance.sim);
    this.emit('inputs', null);
    this.emit('settings', null);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.emit('settings', null);
  }

  setTimeScale(scale: number): void {
    this.timeScale = scale;
    this.emit('settings', null);
  }

  /** Advance a few degrees of crank while paused. */
  stepFine(): void {
    const sim = this.instance?.sim;
    if (!sim) return;
    if (!this.paused) this.setPaused(true);
    if (sim.advanceFine) sim.advanceFine();
    else sim.step(0.002);
    this.tickMystery();
    this.runner?.tick();
  }

  setUnits(units: UnitSystem): void {
    this.units = units;
    this.emit('settings', null);
  }

  private tickMystery(): void {
    const m = this.mystery;
    if (!m) return;
    const was = m.state;
    m.tick();
    if (m.state !== was) this.emit('mystery', m);
  }

  // ───────────────────────────── checklists ─────────────────────────────

  async runChecklist(list: Checklist): Promise<void> {
    const sim = this.instance?.sim;
    if (!sim || (list.setsFault && this.secretive)) return;
    this.stopScript();
    const runner = new ScriptRunner(sim, () => this.emit('inputs', null));
    this.runner = runner;
    this.script = { checklist: list, step: 0 };
    this.emit('script', this.script);
    if (this.paused) this.setPaused(false);
    try {
      const failed = await runSteps(runner, list, (k) => {
        this.script = { checklist: list, step: k };
        this.emit('script', this.script);
      });
      if (failed >= 0) {
        this.emit('message', { kind: 'message', level: 'warn', text: `Automatic run stopped at "${list.steps[failed].text}": the step did not complete. Carry on by hand.` });
      }
    } catch (err) {
      if (!(err instanceof Cancelled)) throw err;
    } finally {
      if (this.runner === runner) {
        this.runner = null;
        this.script = { checklist: null, step: 0 };
        this.emit('script', this.script);
      }
    }
  }

  stopScript(): void {
    if (!this.runner) return;
    const r = this.runner;
    this.runner = null;
    r.cancel();
    this.script = { checklist: null, step: 0 };
    this.emit('script', this.script);
  }

  // ───────────────────────────── display ─────────────────────────────

  setCut(id: string | null, moveCamera = true): void {
    const view = this.instance?.view;
    if (!view) return;
    const preset = id ? (view.cutPresets.find((p) => p.id === id) ?? null) : null;
    this.applyCut(preset);
    if (moveCamera) {
      const cam = preset?.camera ?? view.cameraHome;
      this.stage.flyTo(cam.position, cam.target);
    }
    this.emit('settings', null);
  }

  private applyCut(preset: CutPreset | null): void {
    this.cut = preset;
    this.cutaway.apply(preset);
    this.cutaway.setCutInternals(!!preset?.cutInternals);
    // a cut that clears the fixtures away clears the flows on that side with them
    const point = this.cutPoint;
    this.flows.removed = preset?.cutFixtures ? (x, y, z) => this.cutaway.isRemoved(point.set(x, y, z)) : null;
  }

  setCutOffset(offset: number): void {
    this.cutaway.setOffset(offset);
  }

  /** How the engine is looked at now, as far as it is not the way it came. */
  look(): Look {
    const presets = this.instance?.view.cutPresets ?? [];
    const look: Look = {};
    if (this.cut !== (presets[0] ?? null)) look.cut = this.cut?.id ?? null;
    if (this.cut) {
      const moved = this.cutaway.offset - this.cut.planes[0].offset;
      if (Math.abs(moved) >= 0.001) look.moved = moved;
    }
    if (!this.stage.asPlaced) look.camera = this.stage.viewpoint();
    return look;
  }

  /** Look at the engine that way. What the engine does not have is passed over. */
  lookAs(look: Look): void {
    const view = this.instance?.view;
    if (!view) return;
    if (look.cut !== undefined && (look.cut === null || view.cutPresets.some((p) => p.id === look.cut))) this.setCut(look.cut, false);
    const preset = this.cut;
    if (preset && look.moved) {
      const base = preset.planes[0].offset;
      const [lo, hi] = cutRange(preset);
      this.setCutOffset(Math.min(hi, Math.max(lo, base + look.moved)));
    }
    const cam = look.camera ?? preset?.camera ?? view.cameraHome;
    // the gauges of an engine that has just come in have taken some of the room, and how far
    // off the camera stands goes by its shape
    if (look.camera) this.stage.resize();
    this.stage.jumpTo(cam.position, cam.target);
    if (look.camera) this.stage.asPlaced = false;
    this.emit('settings', null);
  }

  setCutInternals(on: boolean): void {
    this.cutaway.setCutInternals(on);
    this.emit('settings', null);
  }

  setGhost(opacity: number): void {
    this.cutaway.setGhost(opacity);
  }

  setThermal(on: boolean): void {
    this.thermal = on;
    // take the highlight off first, or the selected part would be given back the colours it had before
    this.parts.beginFrame();
    this.instance?.view.setThermalView(on);
    this.emit('settings', null);
  }

  setLabels(on: boolean): void {
    this.labels = on;
    this.parts.setLabelsVisible(on);
    this.emit('settings', null);
  }

  setFlowGroup(id: string, on: boolean): void {
    this.flowOn.set(id, on);
    this.flows.setGroupVisible(id, on);
  }

  setXray(on: boolean): void {
    this.flows.xray = on;
  }

  /** The colour of the test cell behind the engine, as '#rrggbb'. */
  get backdrop(): string {
    return this.stage.backdrop;
  }

  setBackdrop(color: string): void {
    this.stage.setBackdrop(color);
    // light-coloured particles need a firmer outline against a pale backdrop
    this.flows.contrast = (this.stage.lightness - 0.3) / 0.35;
    this.emit('settings', null);
  }

  resetCamera(): void {
    const view = this.instance?.view;
    if (!view) return;
    const cam = this.cut?.camera ?? view.cameraHome;
    this.stage.flyTo(cam.position, cam.target);
  }

  select(info: PartInfo | null): void {
    this.selected = info;
    this.parts.highlight(info?.id ?? this.hovered?.id ?? null);
    this.emit('select', info);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.unload();
    this.stage.dispose();
  }

  // ───────────────────────────── loop ─────────────────────────────

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const dtReal = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const info: FrameInfo = { dtReal, timeScale: this.timeScale, paused: this.paused, units: this.units };
    const inst = this.instance;
    if (inst) {
      if (!this.paused) inst.sim.step(dtReal * this.timeScale);
      this.tickMystery();
      this.runner?.tick();
      const events: SimEvent[] = inst.sim.drainEvents();
      // the messages of the simulation name what is wrong: with a fault hidden, the gauges have to do
      const quiet = this.mystery?.state === 'hidden';
      for (const e of events) if ('text' in e && !quiet) this.emit('message', e as SimMessage);
      inst.audio?.update(info, events);
      this.parts.beginFrame();
      inst.view.update(info);
      this.parts.endFrame();
      this.flows.update(this.paused ? 0 : dtReal, this.stage.camera, this.stage.renderer.domElement.height);
      this.pick();
    }
    this.stage.render(dtReal);
    if (this.labels && ++this.labelTick % 5 === 0) this.parts.declutter((p) => this.cutaway.isRemoved(p));
    this.emit('frame', info);
  };

  // ───────────────────────────── pointing at parts ─────────────────────────────

  private bindPointer(el: HTMLElement): void {
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      this.pointer.x = e.clientX - r.left;
      this.pointer.y = e.clientY - r.top;
      this.pointer.inside = true;
      this.pointer.moved = true;
    });
    el.addEventListener('pointerleave', () => {
      this.pointer.inside = false;
      this.pointer.moved = true;
    });
    el.addEventListener('pointerdown', (e) => {
      this.pointer.down = true;
      this.pointer.downX = e.clientX;
      this.pointer.downY = e.clientY;
      void this.audio.start();
    });
    el.addEventListener('pointerup', (e) => {
      const wasClick = this.pointer.down && Math.hypot(e.clientX - this.pointer.downX, e.clientY - this.pointer.downY) < (e.pointerType === 'mouse' ? 5 : 10);
      this.pointer.down = false;
      if (!wasClick || e.button !== 0) return;
      // a mouse was over the part before it clicked; a finger was not, and what it tapped is found now
      const r = el.getBoundingClientRect();
      const hit = e.pointerType === 'mouse' ? this.hovered : this.partAt(e.clientX - r.left, e.clientY - r.top);
      this.select(hit && hit.id !== this.selected?.id ? hit : null);
    });
    el.addEventListener('pointercancel', () => (this.pointer.down = false));
  }

  /** The part drawn at a point of the view, in CSS pixels from its top left. */
  private partAt(x: number, y: number): PartInfo | null {
    const el = this.stage.renderer.domElement;
    const ndc = new THREE.Vector2((x / el.clientWidth) * 2 - 1, -(y / el.clientHeight) * 2 + 1);
    return this.parts.pick(ndc, this.stage.camera)?.info ?? null;
  }

  private pick(): void {
    const p = this.pointer;
    if (!p.moved || p.down) return;
    p.moved = false;
    const info = p.inside ? this.partAt(p.x, p.y) : null;
    if (info?.id !== this.hovered?.id) {
      this.hovered = info;
      this.parts.highlight(info?.id ?? this.selected?.id ?? null);
    }
    this.emit('hover', { info, x: p.x, y: p.y });
  }
}
