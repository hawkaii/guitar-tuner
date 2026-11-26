/**
 * Concert pitch (A4) control.
 *
 * The chip in the readout row shows the current value. Tapping it opens a
 * small panel with a stepper and the three values players actually ask for:
 * 432 (Verdi), 440 (standard) and 442 (orchestral).
 */

import { A4_DEFAULT, A4_MAX, A4_MIN } from '../tuner/engine';
import { readSetting, writeSetting } from './storage';

export const A4_STORAGE_KEY = 'guitar-tuner:a4';
export const A4_PRESETS = [432, 440, 442] as const;

function clamp(hz: number): number {
  return Math.round(Math.min(A4_MAX, Math.max(A4_MIN, hz)));
}

export function restoreA4(): number {
  const stored = readSetting(A4_STORAGE_KEY);
  const parsed = stored === null ? Number.NaN : Number(stored);
  return Number.isFinite(parsed) ? clamp(parsed) : A4_DEFAULT;
}

export function rememberA4(hz: number): void {
  writeSetting(A4_STORAGE_KEY, String(hz));
}

export interface CalibrationOptions {
  chip: HTMLButtonElement;
  chipValue: HTMLElement;
  panel: HTMLElement;
  readout: HTMLOutputElement;
  initial: number;
  onChange: (hz: number) => void;
}

export class Calibration {
  private value: number;
  private readonly opts: CalibrationOptions;
  private readonly presetButtons: HTMLButtonElement[];
  private outside: ((event: PointerEvent) => void) | null = null;

  constructor(options: CalibrationOptions) {
    this.opts = options;
    this.value = clamp(options.initial);
    this.presetButtons = Array.from(
      options.panel.querySelectorAll<HTMLButtonElement>('button[data-hz]'),
    );

    options.chip.addEventListener('click', () => this.toggle());

    options.panel.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!button) return;
      const step = button.dataset.step;
      if (step) {
        this.setValue(this.value + Number(step));
        return;
      }
      if (button.dataset.hz) this.setValue(Number(button.dataset.hz));
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.isOpen()) this.close();
    });

    this.render();
  }

  getValue(): number {
    return this.value;
  }

  isOpen(): boolean {
    return !this.opts.panel.hidden;
  }

  open(): void {
    if (this.isOpen()) return;
    this.opts.panel.hidden = false;
    this.opts.chip.setAttribute('aria-expanded', 'true');
    this.outside = (event) => {
      const target = event.target as Node;
      if (this.opts.panel.contains(target) || this.opts.chip.contains(target)) return;
      this.close();
    };
    document.addEventListener('pointerdown', this.outside, true);
  }

  close(): void {
    if (!this.isOpen()) return;
    this.opts.panel.hidden = true;
    this.opts.chip.setAttribute('aria-expanded', 'false');
    if (this.outside) {
      document.removeEventListener('pointerdown', this.outside, true);
      this.outside = null;
    }
  }

  toggle(): void {
    if (this.isOpen()) this.close();
    else this.open();
  }

  private setValue(hz: number): void {
    const next = clamp(hz);
    if (next === this.value) return;
    this.value = next;
    this.render();
    this.opts.onChange(next);
  }

  private render(): void {
    const value = this.value;
    this.opts.chipValue.textContent = String(value);
    this.opts.readout.textContent = `${value} Hz`;
    this.opts.chip.classList.toggle('is-custom', value !== A4_DEFAULT);
    for (const button of this.presetButtons) {
      const preset = Number(button.dataset.hz);
      button.classList.toggle('is-active', preset === value);
      button.setAttribute('aria-pressed', preset === value ? 'true' : 'false');
    }
  }
}
