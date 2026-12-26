/**
 * An engine's display stands over the top left corner of the view. With its
 * chart unfolded it can be taller than the view on a small screen: for as
 * long as that is so, the table of cylinders above the chart is put away, and
 * the meters and the chart stay. A display with more to put away can name
 * further classes: each is added only if the ones before it were not enough.
 */
export class HudFit {
  private room = -1;
  private open: boolean | null = null;
  private chart = 0;

  /**
   * @param steps classes that put something away, in the order in which they are tried
   * @param below px to keep free under the display, for the stroboscope's label at the bottom of the view
   */
  constructor(
    private element: HTMLElement,
    private steps: string[] = ['hud-tight'],
    private below = 0,
  ) {}

  /** Call often; it only measures when the chart was folded or unfolded, when another one took its place, or when the view changed its height. */
  update(open: boolean, chart = 0): void {
    const view = this.element.closest('.top-strip')?.parentElement;
    if (!view) return;
    const room = view.clientHeight - 24 - this.below;
    if (room === this.room && open === this.open && chart === this.chart) return;
    this.room = room;
    this.open = open;
    this.chart = chart;
    this.element.classList.remove(...this.steps);
    for (const step of this.steps) if (open && this.element.offsetHeight > room) this.element.classList.add(step);
  }
}
