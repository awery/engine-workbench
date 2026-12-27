import type { Mystery } from '../core/Mystery';
import type { FaultSpec } from '../core/types';
import type { Workbench } from '../core/Workbench';
import { coarsePointer, h, icon, ICONS } from './dom';
import { duration } from './GaugeTrace';

/**
 * The search for a fault the bench hides: what goes on, the suspects to choose
 * from, and what it was in the end. It stands in the place of the list of faults
 * for as long as it lasts, and never lets on whether the fault has come yet.
 */
export class MysteryBox {
  readonly el = h('div', {});
  /** the last answer to a guess */
  private said = '';

  constructor(private bench: Workbench) {}

  /** Write it all anew: something has happened, or another engine is on the bench. */
  build(): void {
    const { bench } = this;
    const m = bench.mystery;
    this.el.replaceChildren();
    if (!m) {
      this.said = '';
      return;
    }
    if (m.state === 'over') this.el.append(this.verdict(m));
    else this.el.append(this.search(m), h('div', { class: 'faults' }, ...m.suspects.map((f) => this.suspect(m, f))));
  }

  /** The engine was started or stopped: only what to do about it changes. */
  get running(): boolean {
    const { definition, instance } = this.bench;
    return !!instance && !!definition?.quick?.running(instance.sim);
  }

  private search(m: Mystery): HTMLElement {
    const { bench } = this;
    const running = this.running;
    const click = coarsePointer() ? 'Tap' : 'Click';
    const quick = bench.definition?.quick;
    const start = bench.definition?.checklists?.find((c) => c.id === quick?.start);
    return h(
      'div',
      { class: 'mystery', attrs: { role: 'status' } },
      h('h4', { text: 'Which fault is it?' }),
      this.said ? h('p', { class: 'mystery-said', text: this.said }) : null,
      h('p', { text: `One of the ${m.suspects.length} below comes some time after the engine has started, without a word: the bench gives no messages while it is hidden.${running || m.setInAt >= 0 ? '' : ' The engine has to run first.'}` }),
      h('p', { text: `${click} a gauge to see how it has moved, and make the engine work: some faults show only under load.` }),
      h(
        'div',
        { class: 'button-row' },
        !running && m.setInAt < 0 && start && !bench.script.checklist
          ? h('button', { class: 'button primary', attrs: { type: 'button' }, on: { click: () => void bench.runChecklist(start) } }, icon(ICONS.play, 14), h('span', { text: 'Start the engine' }))
          : null,
        h('button', { class: 'button', text: 'Tell me', attrs: { type: 'button' }, on: { click: () => bench.giveUp() } }),
        h('button', { class: 'button', text: 'Stop looking', title: 'Back to the list of faults, with the engine mended', attrs: { type: 'button' }, on: { click: () => bench.endMystery(true) } }),
      ),
    );
  }

  private suspect(m: Mystery, f: FaultSpec): HTMLElement {
    const cleared = m.cleared.has(f.id);
    return h(
      'div',
      { class: `suspect${cleared ? ' cleared' : ''}` },
      h(
        'div',
        { class: 'suspect-head' },
        h('span', { class: 'suspect-name', text: f.label }),
        cleared ? h('span', { class: 'note', text: 'Not this one' }) : h('button', { class: 'button', text: 'This one', attrs: { type: 'button', 'aria-label': `It is this one: ${f.label}` }, on: { click: () => this.guess(f) } }),
      ),
      h('p', { class: 'note', text: f.symptoms }),
    );
  }

  private guess(f: FaultSpec): void {
    // written before the guess: the box is drawn again by it
    this.said = '';
    const verdict = this.bench.guess(f.id);
    if (verdict === 'wrong') this.said = `Not this one: ${f.label}.`;
    if (verdict === 'too soon') this.said = 'Too soon: nothing is wrong with the engine yet.';
    this.build();
    // a wrong name is crossed out where it stands; what else there is to say stands at the top
    if (verdict !== 'wrong') this.show();
  }

  /** Bring what is said about the search into sight. */
  show(): void {
    this.el.firstElementChild?.scrollIntoView?.({ block: 'nearest' });
  }

  private verdict(m: Mystery): HTMLElement {
    const f = m.answer!;
    const wrong = m.cleared.size;
    const guesses = wrong ? ` after ${wrong} wrong guess${wrong > 1 ? 'es' : ''}` : ' at the first guess';
    const came = m.setInAt >= 0;
    return h(
      'div',
      { class: 'mystery', attrs: { role: 'status' } },
      h('h4', { text: m.found ? `Found: ${f.label}` : `It ${came ? 'was' : 'would have been'}: ${f.label}` }),
      m.found ? h('p', { text: `${duration(m.took)} after it came,${guesses}.` }) : null,
      h('p', { text: f.description }),
      h('p', {}, h('b', { text: came ? 'What there was to see: ' : 'What there would have been to see: ' }), f.symptoms),
      came ? h('p', { text: 'The records of the gauges now mark the moment it came. It is still in the engine.' }) : null,
      h(
        'div',
        { class: 'button-row' },
        h('button', { class: 'button primary', text: came ? 'Mend it and hide another' : 'Hide another', attrs: { type: 'button' }, on: { click: () => this.bench.startMystery() } }),
        h('button', { class: 'button', text: 'Back to the list', attrs: { type: 'button' }, on: { click: () => this.bench.endMystery() } }),
      ),
    );
  }
}
