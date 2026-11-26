import { describe, expect, it } from 'vitest';
import { renderPluck } from '../src/audio/tone';
import { detectPitch } from '../src/dsp/yin';
import { midiToHz } from '../src/tuner/notes';

const SR = 48000;

function cents(measured: number, expected: number): number {
  return 1200 * Math.log2(measured / expected);
}

/** Skip the attack and the fade, then measure the pitch. */
function measure(hz: number, a4: number): number | null {
  const buffer = renderPluck(midiToHz(hz, a4), SR, 1.8);
  const frame = buffer.slice(12000, 12000 + 8192);
  const result = detectPitch(frame, SR, { fmin: 40, fmax: 1400 });
  return result ? result.hz : null;
}

describe('reference tone', () => {
  it('is within one cent of the requested pitch', () => {
    // Before the delay line was interpolated, these were up to 9.6 cents sharp.
    for (const a4 of [440, 442, 432]) {
      for (const midi of [40, 45, 50, 55, 59, 64]) {
        const expected = midiToHz(midi, a4);
        const measured = measure(midi, a4);
        const label = `A4=${a4} midi=${midi}`;
        expect(measured, label).not.toBeNull();
        expect(Math.abs(cents(measured!, expected)), label).toBeLessThan(1);
      }
    }
  });

  it('is exact enough for the lowest down-tuned string', () => {
    const expected = midiToHz(28); // E1, the floor of an 8-string
    const buffer = renderPluck(expected, SR, 2.5);
    const result = detectPitch(buffer.slice(20000, 20000 + 16384), SR, { fmin: 30, fmax: 1400 });
    expect(result).not.toBeNull();
    expect(Math.abs(cents(result!.hz, expected))).toBeLessThan(1);
  });

  it('renders the requested duration', () => {
    expect(renderPluck(110, SR, 1.8).length).toBe(Math.floor(1.8 * SR));
    expect(renderPluck(110, SR, 0.5).length).toBe(Math.floor(0.5 * SR));
  });

  it('normalises the peak and fades to silence', () => {
    const buffer = renderPluck(110, SR, 1.8);
    let peak = 0;
    for (const sample of buffer) peak = Math.max(peak, Math.abs(sample));
    expect(peak).toBeGreaterThan(0.8);
    expect(peak).toBeLessThanOrEqual(0.9);
    expect(Math.abs(buffer[buffer.length - 1])).toBeLessThan(1e-6);
  });

  it('decays instead of holding a constant level', () => {
    const buffer = renderPluck(110, SR, 1.8);
    const rms = (from: number, to: number) => {
      let sum = 0;
      for (let i = from; i < to; i++) sum += buffer[i] * buffer[i];
      return Math.sqrt(sum / (to - from));
    };
    const head = rms(0, 4800);
    const middle = rms(38400, 43200);
    expect(head).toBeGreaterThan(0.05);
    expect(middle).toBeLessThan(head);
    expect(middle).toBeGreaterThan(0.001);
  });

  it('stays finite at the edges of the range', () => {
    for (const hz of [27.5, 1000, 2000]) {
      const buffer = renderPluck(hz, SR, 0.3);
      expect(buffer.length).toBeGreaterThan(0);
      expect(buffer.every((sample) => Number.isFinite(sample))).toBe(true);
    }
  });
});
