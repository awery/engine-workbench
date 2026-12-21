/**
 * An engine's display stands over the top left corner of the view. With its
 * chart unfolded it can be taller than the view on a small screen: for as
 * long as that is so, the table of cylinders above the chart is put away, and
 * the meters and the chart stay.
 */
export class HudFit {
  private room = -1;
  private open: boolean | null = null;

  constructor(private element: HTMLElement) {}

  /** Call often; it only measures when the chart was folded or unfolded or the view changed its height. */
  update(open: boolean): void {
    const view = this.element.closest('.top-strip')?.parentElement;
    if (!view) return;
    const room = view.clientHeight - 24;
    if (room === this.room && open === this.open) return;
    this.room = room;
    this.open = open;
    this.element.classList.remove('hud-tight');
    if (open && this.element.offsetHeight > room) this.element.classList.add('hud-tight');
  }
}
