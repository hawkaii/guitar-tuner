/**
 * The row of string buttons. Each button is a target note in the current
 * tuning, so the player never has to know which note a string should be.
 */

import { midiToNote } from '../tuner/notes';
import type { ResolvedTuning } from '../tuner/catalog';

export class StringRow {
  private readonly root: HTMLElement;
  private readonly buttons: HTMLButtonElement[] = [];
  /** Strings that have been in tune at least once this session. */
  private readonly tuned = new Set<number>();

  constructor(root: HTMLElement, private readonly onSelect: (index: number) => void) {
    this.root = root;
    this.root.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-string]');
      if (!button) return;
      this.onSelect(Number(button.dataset.string));
    });
  }

  render(tuning: ResolvedTuning): void {
    this.buttons.length = 0;
    this.tuned.clear();
    this.root.replaceChildren();
    this.root.dataset.count = String(tuning.midi.length);

    tuning.midi.forEach((midi, index) => {
      const note = midiToNote(midi);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'string';
      button.dataset.string = String(index);
      button.setAttribute('aria-label', `Play ${note.label} reference tone`);

      const label = document.createElement('span');
      label.className = 'string-note';
      label.textContent = note.label;

      const number = document.createElement('span');
      number.className = 'string-index';
      number.textContent = String(index + 1);

      button.append(label, number);
      this.root.append(button);
      this.buttons.push(button);
    });
  }

  setActive(indices: number[], tunedNow: boolean): void {
    if (tunedNow) for (const index of indices) this.tuned.add(index);
    this.buttons.forEach((button, index) => {
      button.classList.toggle('is-active', indices.includes(index));
      // A string that has been tuned stays marked, like the original's fork.
      button.classList.toggle('is-tuned', this.tuned.has(index));
    });
  }

  clear(): void {
    this.buttons.forEach((button) => {
      button.classList.remove('is-active', 'is-tuned');
    });
    this.tuned.clear();
  }
}
