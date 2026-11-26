/**
 * The needle. All movement is a single CSS transform driven by `--p` in
 * [-1, 1], so the browser can composite it without layout or paint.
 */

export class Needle {
  private readonly arm: HTMLElement;

  constructor(arm: HTMLElement, private readonly fullScaleCents = 50) {
    this.arm = arm;
    this.arm.style.setProperty('--p', '0');
  }

  /** `null` parks the needle at centre and fades it out. */
  setCents(cents: number | null): void {
    if (cents === null || !Number.isFinite(cents)) {
      this.arm.style.setProperty('--p', '0');
      this.arm.classList.remove('is-live');
      return;
    }
    const position = Math.max(-1, Math.min(1, cents / this.fullScaleCents));
    this.arm.style.setProperty('--p', position.toFixed(4));
    this.arm.classList.add('is-live');
  }

  setTuned(tuned: boolean): void {
    this.arm.classList.toggle('is-tuned', tuned);
  }

  setHeard(heard: boolean): void {
    this.arm.classList.toggle('is-heard', heard);
  }
}
