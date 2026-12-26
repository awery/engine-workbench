import { clamp01 } from '../../../core/mathx';
import type { UnitSystem } from '../../../core/types';
import { formatValue } from '../../../core/units';
import { HudFit } from '../../shared/hudFit';
import { div, span } from '../../shared/hudDom';
import { RecordChart, type RecordTrace } from '../../shared/recordChart';
import { StrokeTable, recordedPressure } from '../../shared/strokeTable';
import { FIRING_SEQUENCE, IDLE_RPM, cycleAngleDeg, cylName } from '../params';
import type { LocomotiveSim } from '../sim';

/**
 * The locomotive's overlay.
 *
 * At the top, the twelve cylinders in the order they fire, with the stroke
 * each is on, its pressure and the temperature of its exhaust: a cylinder that
 * has stopped firing shows at once. Below, the governor's business: the speed
 * against the speed asked for, the fuel rack against the limit the boost
 * allows, and the air there is for the fuel. A chart that folds away shows the
 * same quantities over the last forty seconds, which is where the order of
 * events on a throttle change can be read: rack first, then the turbocharger,
 * then the load.
 */

const K = 273.15;
const BAR = 1e5;
const PSI = 6894.76;
const HP = 745.7;

const rpmOf = (s: LocomotiveSim) => Math.abs(s.omega) * 9.5493;
const boostOf = (s: LocomotiveSim) => Math.max(0, s.pMan - s.amb.p);

const TRACES: RecordTrace<LocomotiveSim>[] = [
  {
    label: () => 'Engine speed, rpm',
    top: () => 1200,
    topText: () => '1200',
    value: rpmOf,
    ref: (s) => (s.speedRef > 0 ? s.speedRef : NaN),
    refName: 'asked for',
    format: (v) => `${Math.round(v)} rpm`,
  },
  {
    label: () => 'Fuel rack, %',
    top: () => 1,
    topText: () => '100',
    value: (s) => s.rack,
    ref: (s) => s.rackLimit,
    refName: 'limit',
    format: (v) => `${(v * 100).toFixed(0)} %`,
  },
  {
    label: (u) => `Boost, ${u === 'imperial' ? 'psi' : 'bar'}`,
    top: (u) => (u === 'imperial' ? 45 * PSI : 3 * BAR),
    topText: (u) => (u === 'imperial' ? '45' : '3'),
    value: boostOf,
    format: (v, u) => formatValue(v, 'pressure', u, 2),
  },
  {
    label: (u) => `Alternator output, ${u === 'imperial' ? 'hp' : 'kW'}`,
    top: (u) => (u === 'imperial' ? 3500 * HP : 2.5e6),
    topText: (u) => (u === 'imperial' ? '3500' : '2500'),
    value: (s) => s.loadPower,
    format: (v, u) => formatValue(v, 'power', u),
  },
];

interface Meter {
  fill: HTMLElement;
  tick: HTMLElement | null;
  value: HTMLElement;
}

export class LocomotiveHud {
  readonly element: HTMLElement;
  private strokes: StrokeTable;
  private meters: Meter[] = [];
  private toggle: HTMLButtonElement;
  private chartBox: HTMLElement;
  private record: RecordChart<LocomotiveSim>;
  private fit: HudFit;

  constructor(private sim: LocomotiveSim) {
    const root = (this.element = div('cycle-hud loco-hud'));
    this.fit = new HudFit(root);
    this.strokes = new StrokeTable(root, {
      title: 'Twelve cylinders, in firing order',
      order: FIRING_SEQUENCE,
      label: cylName,
      hint: (cyl) => `Cylinder ${cylName(cyl)}: ${cylName(cyl)[0]} bank, number ${cylName(cyl)[1]} from the free end`,
      exhaust: 'Temperature of the exhaust leaving this cylinder',
    });

    // the governor's business
    const meters = div('loco-meters', undefined, root);
    const meter = (label: string, hint: string, mark: boolean) => {
      const row = div('loco-meter-row', undefined, meters);
      row.title = hint;
      span('loco-meter-name', label, row);
      const track = span('loco-meter', undefined, row);
      const fill = document.createElement('i');
      fill.className = 'loco-meter-fill';
      track.append(fill);
      let tick: HTMLElement | null = null;
      if (mark) {
        tick = document.createElement('b');
        tick.className = 'loco-meter-tick';
        track.append(tick);
      }
      const value = span('loco-meter-value', undefined, row);
      this.meters.push({ fill, tick, value });
    };
    meter('Speed', 'Engine speed. The mark is the speed the throttle notch asks for: the governor moves the fuel rack until the two agree.', true);
    meter('Fuel rack', 'How much fuel each injection gets. The mark is as far as the fuel limiter lets the rack go at the present boost: no more fuel than there is air to burn it.', true);
    meter('Boost', 'Pressure of the charge air above ambient. It follows the turbocharger, which follows the exhaust, which follows the fuel: always a few seconds behind.', false);
    meter('Air excess', 'Air in the cylinders over the air the fuel needs (lambda). The mark is at 1.4: below that a diesel smokes.', true);

    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'gas-toggle';
    this.toggle.textContent = 'The last 40 seconds';
    this.toggle.title = 'Speed, fuel rack, boost and output over the last forty seconds. Move the throttle a few notches and watch the order in which they answer.';
    this.toggle.addEventListener('click', () => (this.chartVisible = !this.chartVisible));
    root.append(this.toggle);
    this.chartBox = div('gas-map', undefined, root);
    this.record = new RecordChart(
      this.chartBox,
      sim,
      TRACES,
      'Engine speed, fuel rack, boost pressure and alternator output over the last forty seconds, each on its own scale, with the speed asked for and the rack limit as dashed lines',
      'asked for, or allowed',
    );

    // open from the start only where the window leaves room for it beside the engine
    this.chartVisible = window.innerWidth >= 1800 && window.innerHeight >= 1000;
  }

  set chartVisible(on: boolean) {
    this.chartBox.hidden = !on;
    this.toggle.setAttribute('aria-expanded', String(on));
  }
  get chartVisible(): boolean {
    return !this.chartBox.hidden;
  }

  /**
   * @param viewTheta the crank angle being shown, rad
   * @param bins the trace bin of each cylinder at that angle
   */
  update(units: UnitSystem, viewTheta: number, bins: number[]): void {
    const sim = this.sim;
    this.fit.update(this.chartVisible);
    for (const r of this.strokes.rows) {
      this.strokes.placeAt(r, cycleAngleDeg(viewTheta, r.cyl));
      const c = sim.cyl[r.cyl];
      this.strokes.figures(r, units, recordedPressure(sim, r.cyl, bins), c.egt - K, sim.running && c.fireRate < 0.3);
    }

    const rpm = rpmOf(sim);
    const lambda = sim.outputs.lambda ?? 0;
    const set = (m: Meter, fill: number, tick: number, text: string) => {
      m.fill.style.width = `${(clamp01(fill) * 100).toFixed(1)}%`;
      if (m.tick) {
        m.tick.hidden = !(tick >= 0);
        if (tick >= 0) m.tick.style.left = `${(clamp01(tick) * 100).toFixed(1)}%`;
      }
      if (m.value.textContent !== text) m.value.textContent = text;
    };
    set(this.meters[0], rpm / 1200, sim.speedRef > 0 ? sim.speedRef / 1200 : -1, `${Math.round(rpm)} rpm`);
    set(this.meters[1], sim.rack, sim.rackLimit, `${(sim.rack * 100).toFixed(0)} %`);
    set(this.meters[2], boostOf(sim) / (3 * BAR), -1, formatValue(boostOf(sim), 'pressure', units, 2));
    // lambda from 1 to 5 across the bar; an idling diesel has far more air than that
    set(this.meters[3], lambda > 0 ? (lambda - 1) / 4 : 0, 0.1, lambda > 0 && rpm > IDLE_RPM * 0.5 ? (lambda >= 9.9 ? 'over 9' : lambda.toFixed(2)) : '–');

    this.record.record();
    this.record.draw(units);
  }
}
