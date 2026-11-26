/**
 * The tuner gauge.
 *
 * Geometry is taken from what makes GuitarTuna feel calm: 200 cents maps to
 * 200 px, so one cent is exactly one pixel at any viewport width. The reading
 * is drawn raw — at that scale a third of a cent of detector noise is a third
 * of a pixel, so there is nothing to smooth.
 *
 * Layout, matching the original:
 *   row 1:  [Tune down!]   ( puck )   [Tune up!]
 *   row 2:                ( note )
 * with a vertical centre line behind both rows.
 */

import type { TunerOutput } from '../tuner/engine';

/** Cents that move the puck to the end of its travel. */
const FULL_SCALE_CENTS = 200;

type GaugeState = 'idle' | 'tuning' | 'tuned';

export interface GaugeElements {
  root: HTMLElement;
  arm: HTMLElement;
  cents: HTMLElement;
  check: SVGElement;
  note: HTMLElement;
  octave: HTMLElement;
  noteCircle: HTMLElement;
  hint: HTMLElement;
}

export class Gauge {
  private state: GaugeState = 'idle';
  private label: string | null = null;

  constructor(private readonly el: GaugeElements) {}

  render(output: TunerOutput): void {
    const active = output.cents !== null;
    const state: GaugeState = !active ? 'idle' : output.inTune ? 'tuned' : 'tuning';
    const cents = output.cents;
    const rounded = cents === null ? 0 : Math.round(cents);

    this.el.arm.style.setProperty(
      '--p',
      (cents === null ? 0 : Math.max(-1, Math.min(1, cents / FULL_SCALE_CENTS))).toFixed(4),
    );

    this.el.root.classList.toggle('is-idle', state === 'idle');
    this.el.root.classList.toggle('is-tuning', state === 'tuning');
    this.el.root.classList.toggle('is-tuned', state === 'tuned');

    // Rounded cents, minus sign for flat, no plus sign for sharp — the same
    // convention as the original. The check replaces it once in tune.
    this.el.cents.textContent = state === 'idle' ? '' : String(rounded);
    this.el.check.classList.toggle('is-visible', state === 'tuned');

    // The pill shows only while a note sounds and is not yet in tune.
    if (state === 'tuning') {
      const sharp = rounded > 0;
      this.el.hint.textContent = sharp ? 'Tune down!' : 'Tune up!';
      this.el.hint.hidden = false;
      this.el.hint.classList.toggle('is-down', sharp);
      this.el.hint.classList.toggle('is-up', !sharp);
    } else {
      this.el.hint.hidden = true;
      this.el.hint.classList.remove('is-down', 'is-up');
    }

    this.setNote(active ? (output.targetLabel ?? output.measuredLabel) : null);

    if (state === 'tuned' && this.state !== 'tuned') this.pop();
    this.state = state;
  }

  private setNote(label: string | null): void {
    if (label === this.label) return;
    this.label = label;
    const match = label ? /^([A-G]#?)(-?\d+)$/.exec(label) : null;
    this.el.note.textContent = match ? match[1] : '–';
    this.el.octave.textContent = match ? match[2] : '';
  }

  private pop(): void {
    const circle = this.el.noteCircle;
    circle.classList.remove('pop');
    void circle.offsetWidth;
    circle.classList.add('pop');
  }
}
