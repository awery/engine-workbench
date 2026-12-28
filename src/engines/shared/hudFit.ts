/** Height of the stroboscope's label with the space round it, px. */
export const STROBE_LABEL = 40;

/** A part of a display that can fold itself down to its title. */
export interface Foldable {
  open: boolean;
  /** someone has folded or unfolded it by hand: it stays that way */
  readonly chosen: boolean;
}

/**
 * An engine's display stands over the top left corner of the view. With its
 * chart unfolded it can be taller than the view on a small screen: for as
 * long as that is so, the table of cylinders above the chart is put away, and
 * the meters and the chart stay. A display with more to put away can name
 * further classes: each is added only if the ones before it were not enough.
 *
 * A panel that folds goes before the table does, chart or no chart, unless
 * it was unfolded by hand. Then the table makes way for it.
 */
export class HudFit {
  private room = -1;
  private open: boolean | null = null;
  private chart = 0;
  private folds = '';
  private fits = true;

  /**
   * @param steps classes that put something away, in the order in which they are tried
   * @param below px to keep free under the display, for the stroboscope's label at the bottom of the view
   * @param panel folds itself when there is no room for it
   */
  constructor(
    private element: HTMLElement,
    private steps: string[] = ['hud-tight'],
    private below = 0,
    private panel?: Foldable,
  ) {}

  /**
   * Call often; it only measures when something was folded or unfolded, when another chart took the place of the last, or when the view changed its height.
   * @returns whether the display now has room
   */
  update(open: boolean, chart = 0): boolean {
    const view = this.element.closest('.top-strip')?.parentElement;
    if (!view) return true;
    const room = view.clientHeight - 24 - this.below;
    const { panel } = this;
    if (room === this.room && open === this.open && chart === this.chart && this.folds === this.foldState()) return this.fits;
    this.room = room;
    this.open = open;
    this.chart = chart;
    const tall = () => this.element.offsetHeight > room;
    this.element.classList.remove(...this.steps);
    const yields = !!panel && !panel.chosen;
    if (yields) panel.open = true;
    const folded = yields && tall();
    if (folded) panel.open = false;
    let away = false;
    for (const step of this.steps) {
      if (!(open || (panel?.chosen && panel.open)) || !tall()) break;
      this.element.classList.add(step);
      away = true;
    }
    // what was put away for the chart may have left room for the panel after all
    if (folded && away) {
      panel.open = true;
      if (tall()) panel.open = false;
    }
    this.fits = !tall();
    this.folds = this.foldState();
    return this.fits;
  }

  private foldState(): string {
    return this.panel ? `${this.panel.open} ${this.panel.chosen}` : '';
  }
}
