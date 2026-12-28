import { clamp } from '../../core/mathx';
import { setText } from '../../ui/dom';
import { div, span } from './hudDom';
import type { Foldable } from './hudFit';

/**
 * Where the heat of an engine's fuel goes: a row for each way out, with a bar
 * for its share.
 *
 * Every engine names its rows after its own parts: exhaust steam means
 * nothing on a jet engine. What the engines have in common is the kind of
 * each row. The kinds always stand in the same order and keep their colours,
 * so that two engines can be compared at a glance.
 *
 * The panel folds down to its title: by hand, or by itself where the view is
 * too low for all of the display (see hudFit.ts).
 */
const KINDS = {
  useful: 'Useful work',
  lost: 'Work lost on the way',
  cooling: 'Carried off by cooling',
  exhaust: 'Leaves with the exhaust',
  unburned: 'Not burned',
};
export type HeatKind = keyof typeof KINDS;

export interface HeatRow {
  kind: HeatKind;
  label: string;
  hint: string;
}

/** the shares are evened out over this time, s */
const LAG = 2.5;

export class HeatPanel implements Foldable {
  readonly element: HTMLElement;
  private toggle: HTMLButtonElement;
  private body: HTMLElement;
  private byHand = false;
  private bars: { fill: HTMLElement; value: HTMLElement }[];
  /** W, evened out: each row, and the heat in the fuel */
  private flows: number[];
  private fuel = 0;
  private last = -1;

  /**
   * @param fuel what the engine burns, as the title names it
   * @param rows in the order of the kinds, a useful one first
   * @param least W: with less heat than this the engine counts as out, and no shares are shown
   */
  constructor(
    parent: HTMLElement,
    fuel: string,
    private rows: readonly HeatRow[],
    private least: number,
  ) {
    this.element = div('heat-panel', undefined, parent);
    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'gas-toggle heat-toggle';
    this.toggle.textContent = `Where the heat of the ${fuel} goes`;
    this.toggle.addEventListener('click', () => {
      this.byHand = true;
      this.open = !this.open;
    });
    this.element.append(this.toggle);
    this.body = div('heat-rows', undefined, this.element);
    this.flows = rows.map(() => 0);
    this.bars = rows.map((r) => {
      const row = div('heat-row', undefined, this.body);
      row.dataset.kind = r.kind;
      row.title = r.label === KINDS[r.kind] ? r.hint : `${KINDS[r.kind]}\n${r.hint}`;
      span('heat-name', r.label, row);
      const track = span('heat-track', undefined, row);
      track.setAttribute('aria-hidden', 'true');
      return { fill: span('heat-fill', undefined, track), value: span('heat-value', undefined, row) };
    });
    this.open = true;
  }

  get open(): boolean {
    return !this.body.hidden;
  }
  set open(on: boolean) {
    this.body.hidden = !on;
    this.element.classList.toggle('folded', !on);
    this.toggle.setAttribute('aria-expanded', String(on));
  }
  get chosen(): boolean {
    return this.byHand;
  }
  /** Something else was unfolded: this may make room for it again, if it stands open. */
  yield(): void {
    if (this.open) this.byHand = false;
  }

  /**
   * @param time of the simulation, s
   * @param flows heat going out by each row, W
   * @param fuel heat in the fuel, W; left out: all the rows together
   */
  update(time: number, flows: readonly number[], fuel = flows.reduce((sum, q) => sum + Math.max(0, q), 0)): void {
    if (time < this.last) {
      this.flows.fill(0);
      this.fuel = 0;
    }
    const dt = clamp(time - this.last, 0, 1);
    this.last = time;
    const k = this.fuel < this.least ? 1 : 1 - Math.exp(-dt / LAG);
    this.fuel += (fuel - this.fuel) * k;
    flows.forEach((q, i) => (this.flows[i] += (Math.max(0, q) - this.flows[i]) * k));

    const lit = this.fuel >= this.least;
    const shares = heatShares(this.rows, this.flows, this.fuel);
    this.bars.forEach(({ fill, value }, i) => {
      fill.style.width = `${((lit ? shares[i] : 0) * 100).toFixed(1)}%`;
      setText(value, lit ? `${(shares[i] * 100).toFixed(this.rows[i].kind === 'useful' ? 1 : 0)} %` : '–');
    });
  }
}

/**
 * Shares of the heat in the fuel. The useful share is taken as it is, and so
 * agrees with the engine's efficiency gauge. The other flows are each counted
 * for themselves in the simulation, and together miss the rest of the heat by
 * a few per cent; they divide the rest between them in proportion.
 */
export function heatShares(rows: readonly Pick<HeatRow, 'kind'>[], flows: readonly number[], fuel: number): number[] {
  const useful = (i: number) => rows[i].kind === 'useful';
  const share = flows.map((q, i) => (useful(i) && fuel > 0 ? Math.min(1, q / fuel) : 0));
  const rest = 1 - share.reduce((a, b) => a + b, 0);
  const others = flows.reduce((sum, q, i) => sum + (useful(i) ? 0 : q), 0);
  return share.map((s, i) => (useful(i) || others <= 0 ? s : (rest * flows[i]) / others));
}
